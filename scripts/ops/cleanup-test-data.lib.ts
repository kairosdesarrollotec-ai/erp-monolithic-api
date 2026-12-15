import * as fs from 'fs';
import * as path from 'path';
import type { PrismaClient } from '@prisma/client';

export type CleanupEnvironment = 'develop' | 'main';

export interface CleanupInputIds {
  customerIds?: string[];
  inquiryIds?: string[];
  reservationIds?: string[];
  rentalIds?: string[];
}

export interface SkippedEntity {
  entityType: 'customer' | 'inquiry' | 'reservation' | 'rental';
  id: string;
  reason: string;
}

export interface FinancialSnapshot {
  reservationPaymentsTotal: number;
  rentalPaymentsTotal: number;
  rentalDepositsTotal: number;
  pendingChargesTotal: number;
}

export interface CleanupPlan {
  env: CleanupEnvironment;
  mode: 'dry-run' | 'apply';
  generatedAt: string;
  approvedCustomerIds: string[];
  approvedInquiryIds: string[];
  approvedReservationIds: string[];
  approvedRentalIds: string[];
  approvedReturnIds: string[];
  approvedIncidentIds: string[];
  approvedContractIds: string[];
  skipped: SkippedEntity[];
  storageObjectUrls: string[];
  countsByTable: Record<string, number>;
  contractSequences: Array<{ companyId: string; branchId: string; lastNumber: number }>;
  financialBefore: FinancialSnapshot;
}

export interface CleanupBackupBundle {
  env: CleanupEnvironment;
  exportedAt: string;
  plan: CleanupPlan;
  records: Record<string, unknown[]>;
}

export interface CleanupExecutionResult {
  plan: CleanupPlan;
  backupPath?: string;
  reportPath?: string;
  deletedCountsByTable?: Record<string, number>;
  storageDeletedCount?: number;
  storageOrphansRemaining?: number;
  financialAfter?: FinancialSnapshot;
  auditEventRecorded?: boolean;
}

const TEST_MARKER_RE = /\b(PRUEBA|QA)\b|PRUEBA-|QA-|\(PRUEBA\)/i;

/** Verifica si alguno de los campos de texto contiene el marcador obligatorio PRUEBA o QA. */
export function hasTestMarker(...values: Array<string | null | undefined>): boolean {
  return values.some((v) => typeof v === 'string' && TEST_MARKER_RE.test(v));
}

export function validateCleanupArgs(args: {
  env?: string;
  apply: boolean;
  idsPath?: string;
  discover: boolean;
}): { env: CleanupEnvironment; apply: boolean; idsPath?: string; discover: boolean } {
  if (args.env !== 'develop' && args.env !== 'main') {
    throw new Error('Debe especificar --env develop o --env main de forma explícita.');
  }
  if (args.apply && args.discover) {
    throw new Error('--discover solo puede ejecutarse en modo dry-run (sin --apply).');
  }
  if (!args.discover && !args.idsPath) {
    throw new Error('Debe indicar --ids <archivo.json> (o usar --discover en dry-run para develop).');
  }
  return { env: args.env, apply: args.apply, idsPath: args.idsPath, discover: args.discover };
}

export async function captureFinancialSnapshot(prisma: PrismaClient): Promise<FinancialSnapshot> {
  const [resPay, rentPay, depPay, pending] = await Promise.all([
    prisma.reservation.aggregate({ _sum: { paymentAmount: true } }),
    prisma.rentalPayment.aggregate({ _sum: { amount: true } }),
    prisma.rentalDeposit.aggregate({ _sum: { paymentAmount: true } }),
    prisma.returnPendingCharge.aggregate({ _sum: { amount: true } }),
  ]);
  return {
    reservationPaymentsTotal: Number(resPay._sum.paymentAmount ?? 0),
    rentalPaymentsTotal: Number(rentPay._sum.amount ?? 0),
    rentalDepositsTotal: Number(depPay._sum.paymentAmount ?? 0),
    pendingChargesTotal: Number(pending._sum.amount ?? 0),
  };
}

/** D3: Descubre en develop todos los registros con marcador PRUEBA/QA agrupados por cliente. */
export async function discoverTestDataIds(prisma: PrismaClient): Promise<{
  ids: CleanupInputIds;
  groupedByCustomer: Array<{
    customerId: string;
    fullName: string;
    inquiries: string[];
    reservations: string[];
    rentals: string[];
  }>;
}> {
  const [customers, inquiries, reservations, rentals] = await Promise.all([
    prisma.customer.findMany({
      select: { id: true, fullName: true, email: true, documentNumber: true },
    }),
    prisma.inquiry.findMany({
      select: { id: true, customerId: true, destination: true, contactName: true, inquiryDetails: true },
    }),
    prisma.reservation.findMany({
      select: { id: true, customerId: true, inquiryId: true, payerName: true, paymentOperationNumber: true },
    }),
    prisma.rental.findMany({
      select: {
        id: true,
        customerId: true,
        reservationId: true,
        inquiryId: true,
        payments: { select: { operationNumber: true, payerName: true } },
        deposit: { select: { paymentOperationNumber: true, payerName: true } },
      },
    }),
  ]);

  const matchedCustomerIds = new Set<string>(
    customers
      .filter((c) => hasTestMarker(c.fullName, c.email, c.documentNumber))
      .map((c) => c.id),
  );
  const matchedInquiryIds = new Set<string>(
    inquiries
      .filter(
        (i) =>
          (i.customerId && matchedCustomerIds.has(i.customerId)) ||
          hasTestMarker(i.destination, i.contactName, i.inquiryDetails),
      )
      .map((i) => i.id),
  );
  const matchedReservationIds = new Set<string>(
    reservations
      .filter(
        (r) =>
          matchedCustomerIds.has(r.customerId) ||
          (r.inquiryId && matchedInquiryIds.has(r.inquiryId)) ||
          hasTestMarker(r.payerName, r.paymentOperationNumber),
      )
      .map((r) => r.id),
  );
  const matchedRentalIds = new Set<string>(
    rentals
      .filter(
        (r) =>
          matchedCustomerIds.has(r.customerId) ||
          (r.reservationId && matchedReservationIds.has(r.reservationId)) ||
          (r.inquiryId && matchedInquiryIds.has(r.inquiryId)) ||
          hasTestMarker(r.deposit?.paymentOperationNumber, r.deposit?.payerName) ||
          r.payments.some((p) => hasTestMarker(p.operationNumber, p.payerName)),
      )
      .map((r) => r.id),
  );

  const groupedByCustomer = customers
    .filter((c) => matchedCustomerIds.has(c.id))
    .map((c) => ({
      customerId: c.id,
      fullName: c.fullName,
      inquiries: inquiries.filter((i) => i.customerId === c.id && matchedInquiryIds.has(i.id)).map((i) => i.id),
      reservations: reservations.filter((r) => r.customerId === c.id && matchedReservationIds.has(r.id)).map((r) => r.id),
      rentals: rentals.filter((r) => r.customerId === c.id && matchedRentalIds.has(r.id)).map((r) => r.id),
    }));

  return {
    ids: {
      customerIds: Array.from(matchedCustomerIds),
      inquiryIds: Array.from(matchedInquiryIds),
      reservationIds: Array.from(matchedReservationIds),
      rentalIds: Array.from(matchedRentalIds),
    },
    groupedByCustomer,
  };
}

/** Construye el plan validando DOBLE filtro (en la lista de IDs + marcador PRUEBA/QA). */
export async function buildCleanupPlan(
  prisma: PrismaClient,
  env: CleanupEnvironment,
  input: CleanupInputIds,
  mode: 'dry-run' | 'apply',
): Promise<{ plan: CleanupPlan; backupRecords: Record<string, unknown[]> }> {
  const skipped: SkippedEntity[] = [];
  const approvedCustomerIds = new Set<string>();
  const approvedInquiryIds = new Set<string>();
  const approvedReservationIds = new Set<string>();
  const approvedRentalIds = new Set<string>();

  for (const id of input.customerIds ?? []) {
    const c = await prisma.customer.findUnique({ where: { id } });
    if (!c) {
      skipped.push({ entityType: 'customer', id, reason: 'No existe en la base de datos.' });
      continue;
    }
    if (!hasTestMarker(c.fullName, c.email, c.documentNumber)) {
      skipped.push({ entityType: 'customer', id, reason: `Sin marcador PRUEBA/QA ("${c.fullName}"). Omitido por seguridad.` });
      continue;
    }
    approvedCustomerIds.add(id);
  }

  for (const id of input.inquiryIds ?? []) {
    const inq = await prisma.inquiry.findUnique({
      where: { id },
      include: { customer: { select: { id: true, fullName: true, email: true } } },
    });
    if (!inq) {
      skipped.push({ entityType: 'inquiry', id, reason: 'No existe en la base de datos.' });
      continue;
    }
    const marked =
      (inq.customerId && approvedCustomerIds.has(inq.customerId)) ||
      hasTestMarker(inq.destination, inq.contactName, inq.inquiryDetails, inq.customer?.fullName, inq.customer?.email);
    if (!marked) {
      skipped.push({ entityType: 'inquiry', id, reason: 'Sin marcador PRUEBA/QA en destino, observaciones ni cliente.' });
      continue;
    }
    approvedInquiryIds.add(id);
  }

  for (const id of input.reservationIds ?? []) {
    const res = await prisma.reservation.findUnique({
      where: { id },
      include: { customer: { select: { id: true, fullName: true, email: true } } },
    });
    if (!res) {
      skipped.push({ entityType: 'reservation', id, reason: 'No existe en la base de datos.' });
      continue;
    }
    const marked =
      approvedCustomerIds.has(res.customerId) ||
      (res.inquiryId != null && approvedInquiryIds.has(res.inquiryId)) ||
      hasTestMarker(res.payerName, res.paymentOperationNumber, res.customer.fullName, res.customer.email);
    if (!marked) {
      skipped.push({ entityType: 'reservation', id, reason: 'Sin marcador PRUEBA/QA en pagador, Nº operación ni cliente.' });
      continue;
    }
    approvedReservationIds.add(id);
  }

  for (const id of input.rentalIds ?? []) {
    const rent = await prisma.rental.findUnique({
      where: { id },
      include: {
        customer: { select: { id: true, fullName: true, email: true } },
        payments: { select: { operationNumber: true, payerName: true } },
        deposit: { select: { paymentOperationNumber: true, payerName: true } },
      },
    });
    if (!rent) {
      skipped.push({ entityType: 'rental', id, reason: 'No existe en la base de datos.' });
      continue;
    }
    const marked =
      approvedCustomerIds.has(rent.customerId) ||
      (rent.reservationId != null && approvedReservationIds.has(rent.reservationId)) ||
      (rent.inquiryId != null && approvedInquiryIds.has(rent.inquiryId)) ||
      hasTestMarker(
        rent.customer.fullName,
        rent.customer.email,
        rent.deposit?.paymentOperationNumber,
        rent.deposit?.payerName,
      ) ||
      rent.payments.some((p) => hasTestMarker(p.operationNumber, p.payerName));
    if (!marked) {
      skipped.push({ entityType: 'rental', id, reason: 'Sin marcador PRUEBA/QA en pagos, garantía ni cliente.' });
      continue;
    }
    approvedRentalIds.add(id);
  }

  const cIds = Array.from(approvedCustomerIds);
  const iIds = Array.from(approvedInquiryIds);
  const resIds = Array.from(approvedReservationIds);
  const rIds = Array.from(approvedRentalIds);

  const [
    returns,
    incidents,
    contracts,
    rentalEvidences,
    rentalDocs,
    reservationDocs,
    returnEvidences,
    rentalPayments,
    rentalDeposits,
    commitments,
    printLogs,
    operationalRecords,
    sequences,
    financialBefore,
  ] = await Promise.all([
    rIds.length ? prisma.rentalReturn.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    rIds.length ? prisma.incident.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    rIds.length ? prisma.rentalContract.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    rIds.length ? prisma.rentalEvidence.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    rIds.length ? prisma.rentalDocument.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    resIds.length ? prisma.reservationDocument.findMany({ where: { reservationId: { in: resIds } } }) : Promise.resolve([]),
    rIds.length
      ? prisma.returnEvidence.findMany({ where: { returnRecord: { rentalId: { in: rIds } } } })
      : Promise.resolve([]),
    rIds.length ? prisma.rentalPayment.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    rIds.length ? prisma.rentalDeposit.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    rIds.length || resIds.length
      ? prisma.vehicleCommitment.findMany({
          where: {
            OR: [
              ...(resIds.length ? [{ sourceType: 'RESERVATION', sourceId: { in: resIds } }] : []),
              ...(rIds.length ? [{ sourceType: 'RENTAL', sourceId: { in: rIds } }] : []),
            ],
          },
        })
      : Promise.resolve([]),
    rIds.length ? prisma.contractPrintLog.findMany({ where: { rentalId: { in: rIds } } }) : Promise.resolve([]),
    rIds.length
      ? prisma.vehicleOperationalRecord.findMany({ where: { processId: { in: rIds } } })
      : Promise.resolve([]),
    prisma.branchContractSequence.findMany({
      select: { companyId: true, branchId: true, lastNumber: true },
    }),
    captureFinancialSnapshot(prisma),
  ]);

  const retIds = returns.map((r) => r.id);
  const incIds = incidents.map((i) => i.id);
  const contractIds = contracts.map((c) => c.id);

  const storageUrls = new Set<string>();
  for (const e of rentalEvidences) if (e.objectUrl) storageUrls.add(e.objectUrl);
  for (const d of rentalDocs) if (d.objectUrl) storageUrls.add(d.objectUrl);
  for (const d of reservationDocs) if (d.objectUrl) storageUrls.add(d.objectUrl);
  for (const e of returnEvidences) if (e.objectUrl) storageUrls.add(e.objectUrl);
  for (const c of contracts) if (c.documentRef?.startsWith('http') || c.documentRef?.startsWith('gs://')) storageUrls.add(c.documentRef);

  const plan: CleanupPlan = {
    env,
    mode,
    generatedAt: new Date().toISOString(),
    approvedCustomerIds: cIds,
    approvedInquiryIds: iIds,
    approvedReservationIds: resIds,
    approvedRentalIds: rIds,
    approvedReturnIds: retIds,
    approvedIncidentIds: incIds,
    approvedContractIds: contractIds,
    skipped,
    storageObjectUrls: Array.from(storageUrls),
    countsByTable: {
      customers: cIds.length,
      inquiries: iIds.length,
      reservations: resIds.length,
      rentals: rIds.length,
      returns: retIds.length,
      incidents: incIds.length,
      rental_contracts: contractIds.length,
      rental_payments: rentalPayments.length,
      rental_deposits: rentalDeposits.length,
      rental_evidence: rentalEvidences.length,
      rental_documents: rentalDocs.length,
      reservation_documents: reservationDocs.length,
      return_evidence: returnEvidences.length,
      vehicle_commitments: commitments.length,
      contract_print_logs: printLogs.length,
      vehicle_operational_records: operationalRecords.length,
    },
    contractSequences: sequences,
    financialBefore,
  };

  return {
    plan,
    backupRecords: {
      returns,
      incidents,
      contracts,
      rentalEvidences,
      rentalDocs,
      reservationDocs,
      returnEvidences,
      rentalPayments,
      rentalDeposits,
      commitments,
      printLogs,
      operationalRecords,
    },
  };
}

export async function executeCleanupPlan(
  prisma: PrismaClient,
  plan: CleanupPlan,
  backupRecords: Record<string, unknown[]>,
  options: {
    actorUserId: string;
    organizationId?: string;
    outputDir: string;
    deleteStorageObjects?: (urls: string[]) => Promise<{ deleted: number; orphansRemaining: number }>;
  },
): Promise<CleanupExecutionResult> {
  fs.mkdirSync(options.outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const reportPath = path.join(options.outputDir, `cleanup-${plan.env}-${plan.mode}-${stamp}.report.json`);
  fs.writeFileSync(reportPath, JSON.stringify(plan, null, 2), 'utf8');

  if (plan.mode === 'dry-run') {
    return { plan, reportPath };
  }

  const backupPath = path.join(options.outputDir, `cleanup-${plan.env}-${stamp}.backup.json`);
  const backup: CleanupBackupBundle = {
    env: plan.env,
    exportedAt: new Date().toISOString(),
    plan,
    records: backupRecords,
  };
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2), 'utf8');

  const deletedCounts: Record<string, number> = {};
  const { approvedCustomerIds: cIds, approvedInquiryIds: iIds, approvedReservationIds: resIds, approvedRentalIds: rIds, approvedReturnIds: retIds, approvedIncidentIds: incIds } = plan;
  const allProcessIds = [...rIds, ...retIds];
  const allSourceIds = [...resIds, ...rIds, ...retIds, ...iIds];

  await prisma.$transaction(async (tx) => {
    const affectedRentals = rIds.length
      ? await tx.rental.findMany({ where: { id: { in: rIds } }, select: { id: true, vehicleId: true, organizationId: true } })
      : [];
    const orgId = options.organizationId ?? affectedRentals[0]?.organizationId ?? 'ops-cleanup';

    // 1. Referencias lógicas sin FK
    if (resIds.length || rIds.length) {
      const r = await tx.vehicleCommitment.deleteMany({
        where: {
          OR: [
            ...(resIds.length ? [{ sourceType: 'RESERVATION', sourceId: { in: resIds } }] : []),
            ...(rIds.length ? [{ sourceType: 'RENTAL', sourceId: { in: rIds } }] : []),
          ],
        },
      });
      deletedCounts.vehicle_commitments = r.count;
    }
    if (rIds.length) {
      deletedCounts.contract_print_logs = (await tx.contractPrintLog.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.sync_checklist_states = (await tx.syncChecklistState.deleteMany({ where: { rentalId: { in: rIds } } })).count;
    }
    if (resIds.length || rIds.length) {
      deletedCounts.airport_service_requests = (
        await tx.airportServiceRequest.deleteMany({
          where: {
            OR: [
              ...(resIds.length ? [{ targetType: 'RESERVATION', targetId: { in: resIds } }] : []),
              ...(rIds.length ? [{ targetType: 'RENTAL', targetId: { in: rIds } }] : []),
            ],
          },
        })
      ).count;
    }
    if (allProcessIds.length) {
      deletedCounts.vehicle_operational_records = (
        await tx.vehicleOperationalRecord.deleteMany({ where: { processId: { in: allProcessIds } } })
      ).count;
      deletedCounts.evidence_deletion_requests = (
        await tx.evidenceDeletionRequest.deleteMany({ where: { parentId: { in: allProcessIds } } })
      ).count;
    }
    if (allSourceIds.length) {
      deletedCounts.dashboard_items = (
        await tx.dashboardItem.deleteMany({ where: { sourceId: { in: allSourceIds } } })
      ).count;
    }

    // 2. Incidencias (incident_actions Restrict -> incidents)
    if (incIds.length) {
      deletedCounts.incident_actions = (await tx.incidentAction.deleteMany({ where: { incidentId: { in: incIds } } })).count;
      deletedCounts.incidents = (await tx.incident.deleteMany({ where: { id: { in: incIds } } })).count;
    }

    // 3. Devoluciones y sus hijos financieros/evidencias
    if (retIds.length) {
      deletedCounts.return_pending_charges = (await tx.returnPendingCharge.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.deposit_manual_deductions = (await tx.depositManualDeduction.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.deposit_reviews = (await tx.depositReview.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.immobilization_charges = (await tx.immobilizationCharge.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.return_damages = (await tx.returnDamage.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.return_zone_marks = (await tx.returnZoneMark.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.return_reminders = (await tx.returnReminder.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.return_evidence = (await tx.returnEvidence.deleteMany({ where: { returnId: { in: retIds } } })).count;
      deletedCounts.returns = (await tx.rentalReturn.deleteMany({ where: { id: { in: retIds } } })).count;
    }

    // 4. Alquileres y sus hijos (pagos/garantías -> evidencias/documentos -> contrato -> alquiler)
    if (rIds.length) {
      deletedCounts.rental_payments = (await tx.rentalPayment.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rental_charge_lines = (await tx.rentalChargeLine.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rental_deposits = (await tx.rentalDeposit.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rental_evidence = (await tx.rentalEvidence.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rental_parties = (await tx.rentalParty.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rental_documents = (await tx.rentalDocument.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rental_contracts = (await tx.rentalContract.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.notary_evaluations = (await tx.notaryEvaluation.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rental_extensions = (await tx.rentalExtension.deleteMany({ where: { rentalId: { in: rIds } } })).count;
      deletedCounts.rentals = (await tx.rental.deleteMany({ where: { id: { in: rIds } } })).count;
    }

    // 5. Reservas y sus hijos
    if (resIds.length) {
      deletedCounts.reservation_acceptances = (await tx.reservationAcceptance.deleteMany({ where: { reservationId: { in: resIds } } })).count;
      deletedCounts.reservation_resolutions = (await tx.reservationResolution.deleteMany({ where: { reservationId: { in: resIds } } })).count;
      deletedCounts.reservation_vehicle_holds = (await tx.reservationVehicleHold.deleteMany({ where: { reservationId: { in: resIds } } })).count;
      deletedCounts.reservation_reminders = (await tx.reservationReminder.deleteMany({ where: { reservationId: { in: resIds } } })).count;
      deletedCounts.reservation_documents = (await tx.reservationDocument.deleteMany({ where: { reservationId: { in: resIds } } })).count;
      deletedCounts.reservations = (await tx.reservation.deleteMany({ where: { id: { in: resIds } } })).count;
    }

    // 6. Consultas y sus hijos
    if (iIds.length) {
      deletedCounts.interactions = (await tx.interaction.deleteMany({ where: { inquiryId: { in: iIds } } })).count;
      deletedCounts.quotations = (await tx.quotation.deleteMany({ where: { inquiryId: { in: iIds } } })).count;
      deletedCounts.inquiries = (await tx.inquiry.deleteMany({ where: { id: { in: iIds } } })).count;
    }

    // 7. Clientes
    if (cIds.length) {
      deletedCounts.customers = (await tx.customer.deleteMany({ where: { id: { in: cIds } } })).count;
    }

    // 8. Restaurar vehículos que quedaron RENTED solo por los alquileres eliminados
    const affectedVehicleIds = Array.from(new Set(affectedRentals.map((r) => r.vehicleId)));
    for (const vehicleId of affectedVehicleIds) {
      const remainingActive = await tx.rental.count({
        where: { vehicleId, status: { in: ['ACTIVE', 'RETURN_IN_PROGRESS'] } },
      });
      if (remainingActive === 0) {
        await tx.vehicle.updateMany({
          where: { id: vehicleId, status: 'RENTED' },
          data: { status: 'AVAILABLE' },
        });
      }
    }

    // 9. Auditoría append-only: NUNCA borrar audit_events; registrar la propia limpieza.
    await tx.auditEvent.create({
      data: {
        organizationId: orgId,
        actorUserId: options.actorUserId,
        entityType: 'system_ops',
        entityId: `cleanup-${plan.env}-${stamp}`,
        action: 'TEST_DATA_CLEANUP_EXECUTED',
        changes: {
          env: plan.env,
          executedAt: new Date().toISOString(),
          deletedCounts,
          skippedCount: plan.skipped.length,
          backupPath,
        },
      },
    });
  });

  const storageResult = options.deleteStorageObjects
    ? await options.deleteStorageObjects(plan.storageObjectUrls)
    : { deleted: 0, orphansRemaining: plan.storageObjectUrls.length };
  const financialAfter = await captureFinancialSnapshot(prisma);

  return {
    plan,
    backupPath,
    reportPath,
    deletedCountsByTable: deletedCounts,
    storageDeletedCount: storageResult.deleted,
    storageOrphansRemaining: storageResult.orphansRemaining,
    financialAfter,
    auditEventRecorded: true,
  };
}
