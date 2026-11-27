import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { RentalRepositoryPort, RentalRecord } from '../ports/rental-repository.port';
import { WorkContextAuthorizationService } from '../../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../../authorization/matrix-authorization.service';
import { TransactionManagerPort } from '../../../../common/application/ports/transaction-manager.port';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { OutboxEventRepositoryPort } from '../../../outbox/application/ports/outbox-event-repository.port';
import {
  AlcoholTestPhotoRequiredError,
  AlcoholTestVideoRequiredError,
  IdentityVerificationRequiredError,
  MtcAttachmentRequiredError,
  RentalStateConflictError,
} from '../../domain/rental-errors';
import {
  alcoholTestRequiresPhoto,
  isAlcoholTestPassing,
  RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE,
} from '../../domain/alcohol-test-result';
import { RentalEvidenceRepositoryPort } from '../ports/rental-evidence-repository.port';
import { RegisterAlcoholTestCommand } from './register-alcohol-test.command';

/**
 * ALQ-04 / BR-ALQ-005 - Registro obligatorio de prueba de alcolímetro (tolerancia cero).
 * Favorable -> NOTARY_EVALUATION.
 * Desfavorable o Rechazado -> CANCELLED (cancelación irreversible con auditoría).
 * ENTREGA-02 (Respuestas 2026-10-20 #10): igual que la devolución, DESFAVORABLE/RECHAZADO = check «no cumple rango» +
 * FOTO obligatoria (evidencia PHOTO zona ALCOHOL_TEST subida antes, sin hora); sin foto -> 422 ALCOHOL_TEST_PHOTO_REQUIRED.
 */
@Injectable()
export class RegisterAlcoholTestHandler {
  constructor(
    private readonly rentals: RentalRepositoryPort,
    private readonly workContext: WorkContextAuthorizationService,
    private readonly matrixAuth: MatrixAuthorizationService,
    private readonly transactionManager: TransactionManagerPort,
    private readonly auditRepository: AuditEventRepositoryPort,
    private readonly outboxRepository: OutboxEventRepositoryPort,
    private readonly evidenceRepository: RentalEvidenceRepositoryPort,
  ) {}

  async execute(command: RegisterAlcoholTestCommand): Promise<RentalRecord> {
    const context = await this.workContext.authorize({
      firebaseUid: command.firebaseUid,
      companyId: command.companyId,
      branchId: command.branchId,
    });

    await this.matrixAuth.assertAllowed(context.organizationId, context.roleId, 'RENTAL', 'REGISTER_ALCOHOL_TEST', { companyId: context.companyId, branchId: context.branchId });

    const scope = {
      organizationId: context.organizationId,
      operatingCompanyId: command.companyId,
      branchId: command.branchId,
    };

    const existing = await this.rentals.findById(command.id, scope);
    if (!existing) {
      throw new NotFoundException('Alquiler no encontrado.');
    }
    if (existing.status !== 'VALIDATION') {
      throw new RentalStateConflictError('registrar alcolímetro en', existing.status);
    }

    const isPassing = isAlcoholTestPassing(command.result);

    // A-02 (Decisiones 29-oct #1): para continuar la entrega, RENIEC y MTC se confirman manualmente. Gerencia puede
    // exceptuar RENIEC (con motivo); MTC no admite excepcion.
    const reniecException = command.reniecExceptionReason?.trim();
    if (isPassing) {
      if (reniecException && !command.reniecVerified) {
        // V-01: se valida por la accion de la matriz (la misma que habilita la excepcion en el front), no por el nombre del rol.
        const canException = await this.matrixAuth.isAllowed(context.organizationId, context.roleId, 'RENTAL', 'APPROVE_NOTARY_EXCEPTION', {
          companyId: context.companyId,
          branchId: context.branchId,
        });
        if (!canException) {
          throw new ForbiddenException({
            code: 'RENIEC_EXCEPTION_FORBIDDEN',
            detail: 'Solo Gerencia puede exceptuar la verificacion de RENIEC.',
          });
        }
      }
      const missing: string[] = [];
      if (!command.reniecVerified && !reniecException) missing.push('RENIEC');
      if (!command.mtcVerified) missing.push('MTC');
      if (missing.length > 0) {
        throw new IdentityVerificationRequiredError(missing);
      }
    }
    const targetStatus = isPassing ? 'NOTARY_EVALUATION' : 'CANCELLED';

    return this.transactionManager.run(async (tx) => {
      const current = await this.rentals.findById(command.id, scope, tx);
      if (!current) {
        throw new NotFoundException('Alquiler no encontrado.');
      }
      if (current.status !== 'VALIDATION') {
        throw new RentalStateConflictError('registrar alcolímetro en', current.status);
      }

      const evidences = await this.evidenceRepository.list(command.id, scope);
      const hasAlcoholVideo = evidences.some(
        (e) => e.type === 'VIDEO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE,
      );
      if (!hasAlcoholVideo) {
        throw new AlcoholTestVideoRequiredError();
      }

      if (isPassing) {
        const hasMtcEvidence = evidences.some((e) => e.zone === 'MTC');
        const hasMtcDoc = hasMtcEvidence || ((await this.rentals.countRentalDocumentsByType(command.id, 'MTC_RECORD', tx)) > 0);
        if (!hasMtcDoc) {
          throw new MtcAttachmentRequiredError();
        }
      }

      let alcoholPhotoEvidenceId: string | undefined;
      if (alcoholTestRequiresPhoto(command.result)) {
        const photo = evidences.find((e) => e.type === 'PHOTO' && e.zone === RENTAL_ALCOHOL_TEST_EVIDENCE_ZONE);
        if (!photo) {
          throw new AlcoholTestPhotoRequiredError();
        }
        alcoholPhotoEvidenceId = photo.id;
      }

      const updated = await this.rentals.saveAlcoholTest(
        {
          id: command.id,
          scope,
          expectedVersion: command.expectedVersion,
          result: command.result,
          updatedBy: command.firebaseUid,
        },
        tx,
      );

      // CR-03: la cancelacion por alcolimetro tambien cancela la reserva de origen (todo el proceso).
      if (!isPassing && updated.reservationId) {
        await this.rentals.cancelOriginReservation(updated.reservationId, scope, tx);
      }

      // O-39: si el alquiler se cancela por alcolímetro, cancela tambien la consulta de origen.
      if (!isPassing && updated.inquiryId) {
        await this.rentals.cancelOriginInquiry(
          updated.inquiryId,
          `Alquiler cancelado: resultado de alcoholímetro ${command.result} en entrega`,
          scope,
          tx,
        );
      }

      await this.auditRepository.recordRentalEvent(
        {
          organizationId: context.organizationId,
          actorUserId: command.firebaseUid,
          rentalId: updated.id,
          action: isPassing ? 'ALCOHOL_TEST_PASSED' : 'ALCOHOL_TEST_FAILED_RENTAL_CANCELLED',
          changes: {
            result: command.result,
            targetStatus,
            alcoholPhotoEvidenceId,
            notes: command.notes,
            reniecVerified: command.reniecVerified,
            mtcVerified: command.mtcVerified,
            reniecExceptionReason: reniecException || undefined,
          },
        },
        tx,
      );

      await this.outboxRepository.publish(
        {
          aggregateType: 'rental',
          aggregateId: updated.id,
          eventType: isPassing ? 'AlcoholTestPassed.v1' : 'AlcoholTestFailed.v1',
          payload: {
            rentalId: updated.id,
            result: command.result,
            alcoholPhotoEvidenceId: alcoholPhotoEvidenceId ?? null,
            status: updated.status,
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            branchId: context.branchId,
          },
        },
        tx,
      );

      return updated;
    });
  }
}
