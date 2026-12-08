import { Injectable, NotFoundException } from '@nestjs/common';
import { ReservationRepositoryPort, ReservationRecord } from '../ports/reservation-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { ReservationDocumentRepositoryPort } from '../ports/reservation-document-repository.port';
import { DocumentsNotUploadedError, ReservationStateConflictError } from '../../domain/reservation-errors';
import { missingReservationDocuments } from '../../domain/reservation-required-documents';
import { RegisterDocumentsCommand } from './register-documents.command';

/**
 * RES-P10 - solo marca documents_completed_at (exige los documentos obligatorios del cliente segun su nacionalidad, 422 DOCUMENTS_NOT_UPLOADED con la lista de faltantes). Nunca crea un
 * vehicle_commitment por si solo (BR-RES-009, DR-RES-002).
 *
 * Ver RegisterPaymentHandler para el detalle de los hallazgos de PR#6
 * corregidos aqui (scope completo + guarda de estado DRAFT).
 */
@Injectable()
export class RegisterDocumentsHandler {
  constructor(
    private readonly reservations: ReservationRepositoryPort,
    private readonly documents: ReservationDocumentRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
  ) {}

  async execute(command: RegisterDocumentsCommand): Promise<ReservationRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RESERVATION', 'REGISTER_DOCUMENTS', { companyId: context.companyId, branchId: context.branchId });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.reservations.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException('Reserva no encontrada.');
    }
    if (existing.status !== 'DRAFT') {
      throw new ReservationStateConflictError('registrar los documentos de', existing.status);
    }

    // Russbel 22-oct-2026 (P2) + F6 (07-dic): marcar documentos completos exige los documentos obligatorios del
    // tipo de cliente REALMENTE subidos (distintos del comprobante de pago); con uno solo no alcanza.
    const [customer, uploaded] = await Promise.all([
      this.reservations.findCustomerById(existing.customerId),
      this.documents.list(command.id, context.organizationId),
    ]);
    const missing = missingReservationDocuments(customer?.nationality, uploaded.map((d) => d.documentType), customer?.documentType);
    if (missing.length > 0) {
      throw new DocumentsNotUploadedError(missing);
    }

    // F6: queda en el historial de la reserva (antes solo aparecia el pago). Mutacion + auditoria en una transaccion.
    return this.transactionManager.run(async (tx) => {
      const updated = await this.reservations.registerDocuments(command.id, scope, command.expectedVersion, tx);
      await this.auditRepository.recordReservationEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          reservationId: updated.id,
          action: 'RESERVATION_DOCUMENTS_REGISTERED',
          changes: { documentTypes: uploaded.map((d) => d.documentType).filter((t) => t !== 'PAYMENT_VOUCHER') },
        },
        tx,
      );
      return updated;
    });
  }
}
