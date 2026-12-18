import { calendarDateToString } from '../../../../common/time/lima-time';
import {
  VehicleDocumentStatus,
  VehicleDocumentTypeValue,
  computeDocumentStatus,
} from '../../domain/vehicle-document';

export interface VehicleDocumentItem {
  type: VehicleDocumentTypeValue;
  status: VehicleDocumentStatus;
  expiresAt: string | null;
  daysToExpire: number | null;
  fileUrl: string | null;
  contentType: string | null;
  fileName: string | null;
  updatedAt: string | null;
  updatedByEmail: string | null;
}

export interface VehicleDocumentRow {
  type: string;
  fileUrl: string;
  contentType: string;
  fileName: string | null;
  expiresAt: Date | null;
  updatedAt: Date;
  updatedByUid: string | null;
}

/** Arma el ítem de un tipo de documento (FALTANTE cuando no hay fila). `fileUrl` ya debe venir firmada para lectura. */
export function buildVehicleDocumentItem(
  type: VehicleDocumentTypeValue,
  row: VehicleDocumentRow | undefined,
  todayLima: string,
  extras: { signedFileUrl?: string | null; updatedByEmail?: string | null } = {},
): VehicleDocumentItem {
  const expiresAt = row?.expiresAt ? calendarDateToString(row.expiresAt) : null;
  const { status, daysToExpire } = computeDocumentStatus(Boolean(row), expiresAt, todayLima);
  return {
    type,
    status,
    expiresAt,
    daysToExpire,
    fileUrl: row ? (extras.signedFileUrl ?? row.fileUrl) : null,
    contentType: row?.contentType ?? null,
    fileName: row?.fileName ?? null,
    updatedAt: row ? row.updatedAt.toISOString() : null,
    updatedByEmail: row ? (extras.updatedByEmail ?? null) : null,
  };
}
