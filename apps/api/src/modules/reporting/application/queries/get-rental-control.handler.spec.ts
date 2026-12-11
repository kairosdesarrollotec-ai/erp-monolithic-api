import { ForbiddenException } from '@nestjs/common';
import { GetRentalControlHandler } from './get-rental-control.handler';
import { GetRentalControlQuery } from './get-rental-control.query';

describe('GetRentalControlHandler (Bloque E - Controles automáticos)', () => {
  let handler: GetRentalControlHandler;
  let prismaMock: any;
  let workContextMock: any;
  let matrixAuthMock: any;

  const mockRentalItem = (i: number, startAt: Date = new Date('2026-10-05T10:00:00Z')) => ({
    id: `123e456${i}-e89b-12d3-a456-426614174000`,
    organizationId: 'org-1',
    operatingCompanyId: 'comp-1',
    branchId: 'branch-1',
    planCode: 'LIBRE',
    status: 'ACTIVE',
    startAt,
    expectedEndAt: new Date(startAt.getTime() + 3 * 24 * 3600 * 1000),
    createdAt: startAt,
    cancelNote: null,
    customer: {
      id: `cust-${i}`,
      fullName: `Cliente ${i}`,
      documentNumber: `4455667${i}`,
      phone: `+5199988877${i}`,
      email: `cliente${i}@test.com`,
    },
    vehicle: {
      id: `veh-${i}`,
      plate: `ABC-10${i}`,
      brand: 'Toyota',
      model: 'Yaris',
      dailyRate: 120.0,
      rateNormal: 120.0,
      ratePlus: 140.0,
      rateLibre: 160.0,
    },
    deposit: {
      id: `dep-${i}`,
      originalAmount: 1000.0,
      reservationCreditAmount: 0,
      paymentAmount: 1000.0,
      paymentMethod: 'TRANSFERENCIA',
      paymentVoucherDocumentId: `doc-dep-${i}`,
    },
    contract: {
      id: `cont-${i}`,
      depositRequired: true,
    },
    rentalReturn: null,
    evidence: [],
    documents: [
      { id: `doc-dep-${i}`, objectUrl: `https://storage.googleapis.com/dep-${i}.pdf` },
    ],
    reservation: null,
  });

  beforeEach(() => {
    prismaMock = {
      rental: {
        findMany: jest.fn().mockResolvedValue([
          mockRentalItem(1),
          mockRentalItem(2),
          mockRentalItem(3),
          mockRentalItem(4),
          mockRentalItem(5),
        ]),
      },
    };

    workContextMock = {
      authorize: jest.fn().mockResolvedValue({
        userId: 'user-1',
        organizationId: 'org-1',
        companyId: 'comp-1',
        branchId: 'branch-1',
        roleId: 'role-gerencia',
      }),
    };

    matrixAuthMock = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
    };

    handler = new GetRentalControlHandler(
      prismaMock,
      workContextMock,
      matrixAuthMock,
    );
  });

  it('@SC-EXP-002.01: Control interno del mes lista los alquileres con todas las columnas esperadas', async () => {
    const result = await handler.execute(
      new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
    );

    expect(result.companyId).toBe('comp-1');
    expect(result.branchId).toBe('branch-1');
    expect(result.month).toBe('2026-10');
    expect(result.totalCount).toBe(5);
    expect(result.items).toHaveLength(5);

    const first = result.items[0];
    expect(first.rentalId).toBe('123e4561-e89b-12d3-a456-426614174000');
    expect(first.code).toBe('ALQ-123E4561');
    expect(first.vehiclePlate).toBe('ABC-101');
    expect(first.vehicleModel).toBe('Toyota Yaris');
    expect(first.customerName).toBe('Cliente 1');
    expect(first.customerDocumentNumber).toBe('44556671');
    expect(first.customerContact).toBe('+51999888771');
    expect(first.daysCount).toBe(3);
    expect(first.rentalAmount).toBe(480); // 160 * 3
    expect(first.depositAmount).toBe(1000);
    expect(first.depositedAmount).toBe(1000);
    expect(first.paymentMethod).toBe('TRANSFERENCIA');
    expect(first.voucherUrls).toEqual(['https://storage.googleapis.com/dep-1.pdf']);
    expect(first.planName).toBe('Plan Libre');
  });

  it('sin permiso REPORT.READ_OPERATIONAL responde 403 Forbidden', async () => {
    matrixAuthMock.assertAllowed.mockRejectedValue(
      new ForbiddenException('Permiso REPORT.READ_OPERATIONAL requerido'),
    );

    await expect(
      handler.execute(new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10')),
    ).rejects.toThrow(ForbiddenException);
  });

  it('cálculo del mes en America/Lima: incluye un alquiler cercano a medianoche UTC perteneciente al mes local', async () => {
    // 2026-11-01T02:00:00Z en UTC es 2026-10-31 21:00 en Lima (pertenece a octubre)
    const lateOctoberLima = new Date('2026-11-01T02:00:00.000Z');
    prismaMock.rental.findMany.mockResolvedValue([mockRentalItem(1, lateOctoberLima)]);

    const result = await handler.execute(
      new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
    );

    expect(result.items).toHaveLength(1);

    // Verificar el filtro de fechas pasado a Prisma
    const queryArg = prismaMock.rental.findMany.mock.calls[0][0];
    expect(queryArg.where.startAt.gte.toISOString()).toBe('2026-10-01T05:00:00.000Z');
    expect(queryArg.where.startAt.lte.toISOString()).toBe('2026-11-01T04:59:59.999Z');
    // El instante lateOctoberLima está estrictamente dentro del rango de octubre en Lima
    expect(lateOctoberLima.getTime()).toBeLessThanOrEqual(queryArg.where.startAt.lte.getTime());
    expect(lateOctoberLima.getTime()).toBeGreaterThanOrEqual(queryArg.where.startAt.gte.getTime());
  });

  it('aislamiento multiempresa: consulta estrictamente por context.companyId', async () => {
    await handler.execute(new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'));

    const queryArg = prismaMock.rental.findMany.mock.calls[0][0];
    expect(queryArg.where.operatingCompanyId).toBe('comp-1');
  });

  describe('C-5: Cobertura exhaustiva de ramas y casos de negocio', () => {
    it('mes sin alquileres retorna items vacíos y totalCount 0', async () => {
      prismaMock.rental.findMany.mockResolvedValue([]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      expect(result.totalCount).toBe(0);
      expect(result.items).toHaveLength(0);
      expect(result.month).toBe('2026-10');
    });

    it('sin branchId en query: resuelve sede activa desde userCompanyAssignment', async () => {
      prismaMock.userCompanyAssignment = {
        findFirst: jest.fn().mockResolvedValue({ branchId: 'branch-auto-resolved' }),
      };

      await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', undefined, '2026-10'),
      );

      expect(prismaMock.userCompanyAssignment.findFirst).toHaveBeenCalledWith({
        where: { firebaseUid: 'uid-1', companyId: 'comp-1', active: true },
        select: { branchId: true },
      });
      expect(workContextMock.authorize).toHaveBeenCalledWith(
        expect.objectContaining({ branchId: 'branch-auto-resolved' }),
      );
    });

    it('alquiler sin garantía ni reserva (alquiler directo sin comprobante registrado)', async () => {
      const rentalSinGarantia = {
        ...mockRentalItem(9),
        deposit: null,
        reservation: null,
        contract: { id: 'c-9', depositRequired: true },
        rentalReturn: null,
        cancelNote: 'Cliente canceló antes de entrega',
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalSinGarantia]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      expect(result.items).toHaveLength(1);
      const item = result.items[0];
      expect(item.depositAmount).toBe(0);
      expect(item.depositedAmount).toBeNull();
      expect(item.receiptsValidated).toBeNull();
      expect(item.paymentMethod).toBe('No registrado');
      expect(item.observations).toBe('Cliente canceló antes de entrega');
    });

    it('alquiler con conductor de la empresa (depositRequired = false)', async () => {
      const rentalConductorEmpresa = {
        ...mockRentalItem(10),
        deposit: null,
        reservation: null,
        contract: { id: 'c-10', depositRequired: false },
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalConductorEmpresa]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      expect(result.items[0].depositAmount).toBe(0);
      expect(result.items[0].depositedAmount).toBeNull();
    });

    it('alquiler con depositReview registrada toma receiptsValidated y damagesResolved de la revisión', async () => {
      const rentalConRevision = {
        ...mockRentalItem(11),
        rentalReturn: {
          id: 'ret-11',
          status: 'INSPECCION',
          notes: 'Revisión preliminar ok',
          depositReview: {
            receiptsValidated: true,
            damagesResolved: false,
          },
          damages: [{ id: 'dam-1' }],
          evidences: [],
        },
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalConRevision]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      const item = result.items[0];
      expect(item.receiptsValidated).toBe(true);
      expect(item.damagesResolved).toBe(false);
      expect(item.observations).toBe('Revisión preliminar ok');
    });

    it('alquiler con devolución cerrada sin depositReview marca damagesResolved = true', async () => {
      const rentalDevolucionCerrada = {
        ...mockRentalItem(12),
        rentalReturn: {
          id: 'ret-12',
          status: 'CERRADA',
          notes: null,
          depositReview: null,
          damages: [{ id: 'dam-1' }],
          evidences: [
            ...Array.from({ length: 35 }, (_, i) => ({ id: `p-${i}`, type: 'PHOTO', zone: 'LATERAL' })),
            ...Array.from({ length: 3 }, (_, i) => ({ id: `v-${i}`, type: 'VIDEO', zone: 'MOTOR' })),
          ],
        },
        evidence: [
          ...Array.from({ length: 35 }, (_, i) => ({ id: `dp-${i}`, type: 'PHOTO', zone: 'LATERAL' })),
          ...Array.from({ length: 3 }, (_, i) => ({ id: `dv-${i}`, type: 'VIDEO', zone: 'MOTOR' })),
        ],
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalDevolucionCerrada]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      const item = result.items[0];
      expect(item.damagesResolved).toBe(true);
      expect(item.evidenceComplete).toBe(true);
    });

    it('alquiler con depósito pero sin comprobantes marca receiptsValidated = false', async () => {
      const rentalSinComprobante = {
        ...mockRentalItem(13),
        deposit: {
          id: 'dep-13',
          originalAmount: 1000,
          reservationCreditAmount: 0,
          paymentAmount: 1000,
          paymentMethod: 'EFECTIVO',
          paymentVoucherDocumentId: null, // Sin comprobante
        },
        documents: [],
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalSinComprobante]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      expect(result.items[0].receiptsValidated).toBe(false);
      expect(result.items[0].voucherUrls).toEqual([]);
    });

    it('alquiler con voucher de reserva y comprobante validado marca receiptsValidated = true', async () => {
      const rentalConReserva = {
        ...mockRentalItem(14),
        deposit: null,
        reservation: {
          id: 'res-14',
          paymentAmount: 200,
          paymentValidatedAt: new Date(),
          paymentMethod: 'TRANSFERENCIA',
          paymentVoucherDocumentId: 'doc-res-14',
          documents: [{ id: 'doc-res-14', objectUrl: 'https://storage.googleapis.com/res-14.pdf' }],
        },
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalConReserva]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      expect(result.items[0].receiptsValidated).toBe(true);
      expect(result.items[0].voucherUrls).toEqual(['https://storage.googleapis.com/res-14.pdf']);
    });

    it('cliente sin teléfono ni email muestra "No registrado"', async () => {
      const rentalSinContacto = {
        ...mockRentalItem(15),
        customer: {
          ...mockRentalItem(15).customer,
          phone: null,
          email: null,
        },
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalSinContacto]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      expect(result.items[0].customerContact).toBe('No registrado');
    });

    it('cálculo del mes en Lima: meses de 28, 30 y 31 días calculan rangos exactos', async () => {
      // Mes de 28 días (Febrero 2026)
      await handler.execute(new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-02'));
      let queryArg = prismaMock.rental.findMany.mock.calls.slice(-1)[0][0];
      expect(queryArg.where.startAt.gte.toISOString()).toBe('2026-02-01T05:00:00.000Z');
      expect(queryArg.where.startAt.lte.toISOString()).toBe('2026-03-01T04:59:59.999Z');

      // Mes de 30 días (Abril 2026)
      await handler.execute(new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-04'));
      queryArg = prismaMock.rental.findMany.mock.calls.slice(-1)[0][0];
      expect(queryArg.where.startAt.gte.toISOString()).toBe('2026-04-01T05:00:00.000Z');
      expect(queryArg.where.startAt.lte.toISOString()).toBe('2026-05-01T04:59:59.999Z');

      // Mes de 31 días (Enero 2026)
      await handler.execute(new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-01'));
      queryArg = prismaMock.rental.findMany.mock.calls.slice(-1)[0][0];
      expect(queryArg.where.startAt.gte.toISOString()).toBe('2026-01-01T05:00:00.000Z');
      expect(queryArg.where.startAt.lte.toISOString()).toBe('2026-02-01T04:59:59.999Z');
    });

    it('excluye MTC, BIOMETRIC_SHEET, RENIEC_RECORD y video ALCOHOL_TEST del indicador evidenceComplete', async () => {
      const rentalWithMtcAndStep3 = {
        ...mockRentalItem(16),
        rentalReturn: null,
        evidence: [
          ...Array.from({ length: 34 }, () => ({ type: 'PHOTO', zone: 'FRONTAL' })),
          { type: 'PHOTO', zone: 'MTC' },
          { type: 'PHOTO', zone: 'BIOMETRIC_SHEET' },
          { type: 'PHOTO', zone: 'RENIEC_RECORD' },
          ...Array.from({ length: 3 }, () => ({ type: 'VIDEO', zone: 'INTERIOR' })),
        ],
      };
      prismaMock.rental.findMany.mockResolvedValue([rentalWithMtcAndStep3]);

      const result = await handler.execute(
        new GetRentalControlQuery('uid-1', 'comp-1', 'branch-1', '2026-10'),
      );

      expect(result.items[0].evidenceComplete).toBe(false);
    });
  });
});
