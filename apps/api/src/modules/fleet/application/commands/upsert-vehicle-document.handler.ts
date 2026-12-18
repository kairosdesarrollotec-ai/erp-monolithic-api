import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../../common/persistence/prisma.service';
import { ClockPort } from '../../../../common/application/ports/clock.port';
import { limaTodayString } from '../../../../common/time/lima-time';
import { DomainConflictError } from '../../../../common/domain/domain-errors';
import { AuditEventRepositoryPort } from '../../../audit/application/ports/audit-event-repository.port';
import { FleetVehicleRepositoryPort } from '../ports/fleet-vehicle-repository.port';
import { FleetAccessService } from '../services/fleet-access.service';
import { sanitizeStorageUrl } from '../../domain/vehicle';
import {
  EXPIRY_REQUIRED_TYPES,
  VEHICLE_DOCUMENT_LABELS,
  isAllowedVehicleDocumentContentType,
  isValidExpiryDateString,
  isVehicleDocumentObjectUrlOwned,
  isVehicleDocumentType,
} from '../../domain/vehicle-document';
import {
  VehicleDocumentExpiryInvalidError,
  VehicleDocumentExpiryRequiredError,
  VehicleDocumentFileInvalidError,
  VehicleDocumentTypeInvalidError,
} from '../../domain/fleet-errors';
import { VehicleDocumentItem, buildVehicleDocumentItem } from '../queries/vehicle-document-item';

export class VehicleDocumentVersionConflictError extends DomainConflictError {
  readonly code = 'VEHICLE_DOCUMENT_VERSION_CONFLICT';

  constructor() {
    super('El documento fue modificado por otra persona. Recarga la ficha del vehículo e inténtalo de nuevo.');
  }
}

export interface UpsertVehicleDocumentCommand {
  firebaseUid: string;
  companyId: string;
  branchId: string;
  vehicleId: string;
  type: string;
  objectUrl: string;
  contentType: string;
  fileName?: string | null;
  /** YYYY-MM-DD */
  expiresAt?: string | null;
  /** Concurrencia optimista opcional: versión actual que vio el cliente (si se envía y no coincide -> 409). */
  expectedVersion?: number;
}

/**
 * 18-dic-2026 (#64/#8, REQ-VR-28): registra o reemplaza el documento vigente de un vehículo (uno por tipo).
 * Permiso: el mismo que la edición de datos de plantilla (FLEET.MANAGE_THIRD_PATH). Se aceptan fechas pasadas
 * (para registrar un documento ya vencido); solo se valida formato y año 2000–2100. El historial queda en la
 * auditoría del vehículo (VEHICLE_DOCUMENT_REGISTERED / VEHICLE_DOCUMENT_REPLACED).
 */
@Injectable()
export class UpsertVehicleDocumentHandler {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: FleetAccessService,
    private readonly vehicles: FleetVehicleRepositoryPort,
    private readonly audit: AuditEventRepositoryPort,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: UpsertVehicleDocumentCommand): Promise<VehicleDocumentItem> {
    const { context } = await this.access.authorize(
      { firebaseUid: command.firebaseUid, companyId: command.companyId, branchId: command.branchId },
      'MANAGE_THIRD_PATH',
    );

    if (!isVehicleDocumentType(command.type)) throw new VehicleDocumentTypeInvalidError();
    const type = command.type;
    const label = VEHICLE_DOCUMENT_LABELS[type];

    if (!isAllowedVehicleDocumentContentType(command.contentType)) throw new VehicleDocumentFileInvalidError();

    const expiresRaw = command.expiresAt?.trim() ? command.expiresAt.trim() : null;
    if (expiresRaw === null && EXPIRY_REQUIRED_TYPES.has(type)) {
      throw new VehicleDocumentExpiryRequiredError(label);
    }
    if (expiresRaw !== null && !isValidExpiryDateString(expiresRaw)) {
      throw new VehicleDocumentExpiryInvalidError();
    }

    const vehicle = await this.vehicles.findById(command.vehicleId, {
      organizationId: context.organizationId,
      operatingCompanyId: context.companyId,
    });
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        detail: `El vehículo con ID ${command.vehicleId} no fue encontrado en esta empresa.`,
      });
    }

    const fileUrl = sanitizeStorageUrl(command.objectUrl);
    if (!fileUrl || !isVehicleDocumentObjectUrlOwned(fileUrl, context.companyId, vehicle.id)) {
      throw new VehicleDocumentFileInvalidError(
        'El archivo no corresponde a una subida válida de este vehículo. Solicita una nueva sesión de subida.',
      );
    }

    const expiresAtDate = expiresRaw ? new Date(`${expiresRaw}T00:00:00.000Z`) : null;
    const fileName = command.fileName?.trim() ? command.fileName.trim().slice(0, 255) : null;

    const existing = await this.prisma.vehicleDocument.findUnique({
      where: { vehicleId_type: { vehicleId: vehicle.id, type } },
    });

    if (existing && command.expectedVersion !== undefined && command.expectedVersion !== existing.version) {
      throw new VehicleDocumentVersionConflictError();
    }

    let saved: {
      type: string;
      fileUrl: string;
      contentType: string;
      fileName: string | null;
      expiresAt: Date | null;
      version: number;
      updatedAt: Date;
      updatedByUid: string | null;
    };

    if (existing) {
      // Versión optimista: el reemplazo solo se aplica si nadie lo modificó entre la lectura y la escritura.
      const result = await this.prisma.vehicleDocument.updateMany({
        where: { id: existing.id, version: existing.version },
        data: {
          fileUrl,
          contentType: command.contentType,
          fileName,
          expiresAt: expiresAtDate,
          version: existing.version + 1,
          updatedByUid: command.firebaseUid,
        },
      });
      if (result.count !== 1) throw new VehicleDocumentVersionConflictError();
      const reloaded = await this.prisma.vehicleDocument.findUnique({ where: { id: existing.id } });
      if (!reloaded) throw new VehicleDocumentVersionConflictError();
      saved = reloaded;
    } else {
      try {
        saved = await this.prisma.vehicleDocument.create({
          data: {
            organizationId: context.organizationId,
            operatingCompanyId: context.companyId,
            vehicleId: vehicle.id,
            type,
            fileUrl,
            contentType: command.contentType,
            fileName,
            expiresAt: expiresAtDate,
            createdByUid: command.firebaseUid,
            updatedByUid: command.firebaseUid,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new VehicleDocumentVersionConflictError();
        }
        throw error;
      }
    }

    await this.audit.recordFleetEvent({
      organizationId: context.organizationId,
      actorUserId: command.firebaseUid,
      vehicleId: vehicle.id,
      action: existing ? 'VEHICLE_DOCUMENT_REPLACED' : 'VEHICLE_DOCUMENT_REGISTERED',
      changes: {
        documentType: type,
        version: { from: existing?.version ?? null, to: saved.version },
        fileUrl: { from: existing?.fileUrl ?? null, to: saved.fileUrl },
        fileName: { from: existing?.fileName ?? null, to: saved.fileName },
        expiresAt: {
          from: existing?.expiresAt ? existing.expiresAt.toISOString().slice(0, 10) : null,
          to: saved.expiresAt ? saved.expiresAt.toISOString().slice(0, 10) : null,
        },
      },
    });

    return buildVehicleDocumentItem(type, saved, limaTodayString(this.clock.now()));
  }
}
