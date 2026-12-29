import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { GetRentalFileHandler } from './get-rental-file.handler';
import { GetRentalFileQuery } from './get-rental-file.query';

describe('GetRentalFileHandler (Bloque E - Expediente consolidado)', () => {
  let handler: GetRentalFileHandler;
  let prismaMock: any;
  let workContextMock: any;
  let matrixAuthMock: any;
  let auditRepositoryMock: any;

  const mockRentalBase = {
    id: '123e4567-e89b-12d3-a456-426614174000',
    organizationId: 'org-test',
    operatingCompanyId: 'comp-velox',
    branchId: 'branch-central',
    planCode: 'LIBRE',
    status: 'COMPLETED',
    startAt: new Date('2026-10-01T10:00:00Z'),
    expectedEndAt: new Date('2026-10-04T10:00:00Z'),
    createdAt: new Date('2026-10-01T08:00:00Z'),
    companyDriverDailyRate: null,
    alcoholTestResult: 'FAVORABLE',
    reservationId: 'res-1',
    customer: {
      id: 'cust-1',
      fullName: 'Juan Pérez',
      documentType: 'DNI',
      documentNumber: '44556677',
      phone: '+51966123456',
      email: 'juan@example.com',
      address: 'Av. Primavera 123',
      nationality: 'PERUANO',
      countryEntryDate: null,
    },
    vehicle: {
      id: 'veh-1',
      plate: 'Z7A-434',
      brand: 'Chevrolet',
      model: 'Spin',
      year: 2024,
      category: 'SUV',
      status: 'AVAILABLE',
      dailyRate: 150.0,
      rateNormal: 150.0,
      ratePlus: 180.0,
      rateLibre: 150.0,
    },
    contract: {
      id: 'cont-1',
      status: 'SIGNED',
      contractVariant: 'PERSONAL',
      depositRequired: true,
      documentRef: 'https://storage.googleapis.com/contract.pdf',
      signedAt: new Date('2026-10-01T09:30:00Z'),
      fingerprintTaken: true,
    },
    deposit: {
      id: 'dep-1',
      originalAmount: 1500.0,
      reservationCreditAmount: 0,
      paymentAmount: 1500.0,
      status: 'RETURNED',
      closedAt: new Date('2026-10-04T12:00:00Z'),
      paymentMethod: 'TRANSFERENCIA',
      paymentOperationNumber: 'OP-998877',
      paymentVoucherDocumentId: 'doc-dep-voucher',
    },
    parties: [],
    notaryEvaluation: {
      id: 'notary-1',
      biometricVerified: false,
      biometricVerifiedBy: null,
      evaluatedAt: new Date('2026-10-01T09:00:00Z'),
      result: 'EXEMPT',
    },
    documents: [
      { id: 'doc-1', documentType: 'ID_DOCUMENT', objectUrl: 'https://storage.googleapis.com/dni.pdf', createdAt: new Date() },
      { id: 'doc-2', documentType: 'LICENSE', objectUrl: 'https://storage.googleapis.com/lic.pdf', createdAt: new Date() },
      { id: 'doc-3', documentType: 'PROOF_OF_ADDRESS', objectUrl: 'https://storage.googleapis.com/recibo.pdf', createdAt: new Date() },
      { id: 'doc-dep-voucher', documentType: 'PAYMENT_VOUCHER', objectUrl: 'https://storage.googleapis.com/dep-voucher.pdf', createdAt: new Date() },
      { id: 'doc-ret-act', documentType: 'DEPOSIT_RETURN_ACT', objectUrl: 'https://storage.googleapis.com/acta-devolucion.pdf', createdAt: new Date() },
      { id: 'doc-ret-voucher', documentType: 'DEPOSIT_RETURN_VOUCHER', objectUrl: 'https://storage.googleapis.com/voucher-devolucion.pdf', createdAt: new Date() },
    ],
    evidence: [
      ...Array.from({ length: 35 }, (_, i) => ({ id: `p-${i}`, type: 'PHOTO', zone: 'LATERAL', objectUrl: `https://photo-${i}.jpg`, uploadedAt: new Date() })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `v-${i}`, type: 'VIDEO', zone: 'MOTOR', objectUrl: `https://video-${i}.mp4`, uploadedAt: new Date() })),
      { id: 'alc-1', type: 'PHOTO', zone: 'ALCOHOL_TEST', objectUrl: 'https://alcohol.jpg', uploadedAt: new Date() },
    ],
    rentalReturn: {
      id: 'ret-1',
      status: 'CERRADA',
      receivedAt: new Date('2026-10-04T11:00:00Z'),
      inspectedAt: new Date('2026-10-04T11:00:00Z'),
      closedAt: new Date('2026-10-04T12:00:00Z'),
      mileageAtReturn: 45450,
      finalSettlementAmount: 1500.0,
      lateChargeAmount: 0,
      fuelPenaltyAmount: 0,
      notes: 'Devolución conforme',
      damages: [],
    },
    incidents: [],
    reservation: {
      id: 'res-1',
      startAt: new Date('2026-10-01T10:00:00Z'),
      endAt: new Date('2026-10-04T10:00:00Z'),
      paymentAmount: 150.0,
      paymentValidatedAt: new Date('2026-09-25T10:00:00Z'),
      paymentOperationNumber: 'RES-0011',
      paymentVoucherDocumentId: 'doc-res-voucher',
      paymentMethod: 'TRANSFERENCIA',
      documents: [{ id: 'doc-res-voucher', objectUrl: 'https://res-voucher.pdf' }],
    },
    extensions: [],
  };

  beforeEach(() => {
    prismaMock = {
      rental: {
        findUnique: jest.fn().mockResolvedValue({
          id: mockRentalBase.id,
          operatingCompanyId: 'comp-velox',
        }),
        findFirst: jest.fn().mockResolvedValue(mockRentalBase),
      },
      returnEvidence: {
        findMany: jest.fn().mockResolvedValue([
          ...Array.from({ length: 35 }, (_, i) => ({ id: `rp-${i}`, type: 'PHOTO', zone: 'LATERAL', objectUrl: `https://return-photo-${i}.jpg`, uploadedAt: new Date() })),
          ...Array.from({ length: 3 }, (_, i) => ({ id: `rv-${i}`, type: 'VIDEO', zone: 'MOTOR', objectUrl: `https://return-video-${i}.mp4`, uploadedAt: new Date() })),
        ]),
      },
      airportServiceRequest: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      vehicleOperationalRecord: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      depositManualDeduction: {
        aggregate: jest.fn().mockResolvedValue(null),
      },
      userCompanyAssignment: {
        findFirst: jest.fn().mockResolvedValue({ organizationId: 'org-test' }),
      },
    };

    workContextMock = {
      authorize: jest.fn().mockResolvedValue({
        userId: 'user-1',
        organizationId: 'org-test',
        roleId: 'role-gerencia',
        companyId: 'comp-velox',
        branchId: 'branch-central',
      }),
    };

    matrixAuthMock = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
    };

    auditRepositoryMock = {
      recordRentalEvent: jest.fn().mockResolvedValue(undefined),
    };

    handler = new GetRentalFileHandler(
      prismaMock,
      workContextMock,
      matrixAuthMock,
      auditRepositoryMock,
    );
  });

  it('@SC-EXP-001.01: Expediente completo ve las nueve secciones y completitud Y de Y (100%)', async () => {
    const result = await handler.execute(
      new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
    );

    expect(result.code).toBe('ALQ-123E4567');
    expect(result.fileCode).toBe('ALQ-123E4567');
    expect(result.status).toBe('COMPLETED');
    expect(result.client.name).toBe('Juan Pérez');
    expect(result.vehicle.plate).toBe('Z7A-434');
    expect(result.plan.name).toBe('Plan Libre');
    expect(result.dates.daysCount).toBe(3);
    expect(result.costs.rentalTotal).toBe(450);
    expect(result.verifications.reniec.status).toBe('NOT_APPLICABLE');
    expect(result.verifications.mtc.status).toBe('NOT_APPLICABLE');
    expect(result.contract.signatureConfirmed).toBe(true);
    expect(result.deliveryInspection.photoCount).toBe(36); // 35 fiv + 1 alc
    expect(result.deliveryInspection.videoCount).toBe(3);
    expect(result.returnInspection.performed).toBe(true);

    // Completitud
    expect(result.completeness.presentCount).toBe(result.completeness.requiredCount);
    expect(result.completeness.percentage).toBe(1.0);
    expect(result.completeness.items.every((i) => i.status !== 'MISSING')).toBe(true);
  });

  it('@SC-EXP-001.02: Elemento faltante (sin comprobante de garantía) aparece como Falta y la completitud baja', async () => {
    const rentalWithoutGuaranteeVoucher = {
      ...mockRentalBase,
      deposit: {
        ...mockRentalBase.deposit,
        paymentVoucherDocumentId: null,
      },
    };
    prismaMock.rental.findFirst.mockResolvedValue(rentalWithoutGuaranteeVoucher);

    const result = await handler.execute(
      new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
    );

    const guaranteeItem = result.completeness.items.find(
      (i) => i.key === 'DEPOSIT_PAYMENT_VOUCHER' || i.key === 'GUARANTEE_PAYMENT_VOUCHER',
    );
    expect(guaranteeItem).toBeDefined();
    expect(guaranteeItem?.status).toBe('MISSING');
    expect(result.completeness.presentCount).toBeLessThan(result.completeness.requiredCount);
    expect(result.completeness.percentage).toBeLessThan(1.0);
  });

  it('@SC-EXP-001.03: Conductor de la empresa marca la garantía como No aplica', async () => {
    const rentalWithCompanyDriver = {
      ...mockRentalBase,
      companyDriverDailyRate: 50.0,
      contract: {
        ...mockRentalBase.contract,
        depositRequired: false,
      },
      deposit: null,
    };
    prismaMock.rental.findFirst.mockResolvedValue(rentalWithCompanyDriver);

    const result = await handler.execute(
      new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
    );

    const guaranteeItem = result.completeness.items.find(
      (i) => i.key === 'DEPOSIT_PAYMENT_VOUCHER' || i.key === 'GUARANTEE_PAYMENT_VOUCHER',
    );
    expect(guaranteeItem).toBeDefined();
    expect(guaranteeItem?.status).toBe('NOT_APPLICABLE');
  });

  it('@SC-EXP-002.03: Acceso entre empresas es denegado (403) y auditado', async () => {
    // Alquiler que pertenece a 'comp-other'
    prismaMock.rental.findFirst.mockResolvedValue(null);
    prismaMock.rental.findUnique.mockResolvedValue({
      id: mockRentalBase.id,
      operatingCompanyId: 'comp-other',
    });

    await expect(
      handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      ),
    ).rejects.toThrow(ForbiddenException);

    expect(auditRepositoryMock.recordRentalEvent).toHaveBeenCalledWith({
      organizationId: 'org-test',
      actorUserId: 'firebase-uid-1',
      rentalId: mockRentalBase.id,
      action: 'CROSS_COMPANY_ACCESS_DENIED',
      changes: {
        targetRentalId: mockRentalBase.id,
        attemptedCompanyId: 'comp-velox',
        actualOperatingCompanyId: 'comp-other',
      },
    });
  });

  it('sin permiso RENTAL.VIEW_FILE responde 403 Forbidden', async () => {
    matrixAuthMock.assertAllowed.mockRejectedValue(
      new ForbiddenException('Permiso RENTAL.VIEW_FILE requerido'),
    );

    await expect(
      handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('alquiler inexistente responde 404 NotFoundException', async () => {
    prismaMock.rental.findFirst.mockResolvedValue(null);
    prismaMock.rental.findUnique.mockResolvedValue(null);

    await expect(
      handler.execute(
        new GetRentalFileQuery('non-existent-id', 'comp-velox', 'branch-central', 'firebase-uid-1'),
      ),
    ).rejects.toThrow(NotFoundException);
  });

  describe('C-1: URLs firmadas de lectura y tope de lote', () => {
    it('cuando photoStorage está presente, firma las URLs de documentos, evidencias y comprobantes', async () => {
      const photoStorageMock = {
        generateSignedReadUrl: jest.fn().mockImplementation(async (url: string) => `${url}?signed=true`),
        generateSignedUploadUrl: jest.fn(),
      };
      const signedHandler = new GetRentalFileHandler(
        prismaMock,
        workContextMock,
        matrixAuthMock,
        auditRepositoryMock,
        photoStorageMock,
      );

      const result = await signedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(photoStorageMock.generateSignedReadUrl).toHaveBeenCalled();
      expect(result.contract.documentUrl).toContain('signed=true');
      expect(result.verifications.alcoholTest.photoUrl).toContain('signed=true');
      expect(result.payments.reservation.voucherUrl).toContain('signed=true');
      expect(result.payments.deposit.voucherUrl).toContain('signed=true');
      expect(result.requirements[0].documentUrl).toContain('signed=true');
      expect(result.deliveryInspection.evidenceUrls[0]).toContain('signed=true');
      expect(result.returnInspection.evidenceUrls[0]).toContain('signed=true');
      expect(result.signedLinksLimited).toBeUndefined();
    });

    it('tope por lote (100 enlaces): enlace 101+ se devuelve sin firmar y marca signedLinksLimited', async () => {
      let callCount = 0;
      const photoStorageMock = {
        generateSignedReadUrl: jest.fn().mockImplementation(async (url: string) => {
          callCount++;
          return `${url}?signed=${callCount}`;
        }),
        generateSignedUploadUrl: jest.fn(),
      };

      // Alquiler con 60 fotos de entrega y 60 de devolución (+ 4 docs = 124 URLs)
      const rentalWithManyPhotos = {
        ...mockRentalBase,
        evidence: Array.from({ length: 60 }, (_, i) => ({
          id: `p-${i}`,
          type: 'PHOTO',
          zone: 'LATERAL',
          objectUrl: `https://storage.googleapis.com/delivery-${i}.jpg`,
          uploadedAt: new Date(),
        })),
      };
      prismaMock.rental.findFirst.mockResolvedValue(rentalWithManyPhotos);
      prismaMock.returnEvidence.findMany.mockResolvedValue(
        Array.from({ length: 60 }, (_, i) => ({
          id: `rp-${i}`,
          type: 'PHOTO',
          zone: 'LATERAL',
          objectUrl: `https://storage.googleapis.com/return-${i}.jpg`,
          uploadedAt: new Date(),
        })),
      );

      const signedHandler = new GetRentalFileHandler(
        prismaMock,
        workContextMock,
        matrixAuthMock,
        auditRepositoryMock,
        photoStorageMock,
      );

      const result = await signedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(photoStorageMock.generateSignedReadUrl).toHaveBeenCalledTimes(100);
      expect(result.signedLinksLimited).toBe(true);

      // Los primeros enlaces quedaron firmados
      expect(result.payments.reservation.voucherUrl).toContain('signed=');

      // Las evidencias de devolución que pasaron de 100 se quedaron con su objectUrl original sin firmar
      const lastEvidence = result.returnInspection.evidenceUrls[result.returnInspection.evidenceUrls.length - 1];
      expect(lastEvidence).not.toContain('signed=');
      expect(lastEvidence).toBe('https://storage.googleapis.com/return-59.jpg');
    });

    it('si photoStorage falla, devuelve la URL cruda sin fallar la petición', async () => {
      const failingStorageMock = {
        generateSignedReadUrl: jest.fn().mockRejectedValue(new Error('GCS connection reset')),
        generateSignedUploadUrl: jest.fn(),
      };
      const signedHandler = new GetRentalFileHandler(
        prismaMock,
        workContextMock,
        matrixAuthMock,
        auditRepositoryMock,
        failingStorageMock,
      );

      const result = await signedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(result).toBeDefined();
      expect(result.contract.documentUrl).toBe('https://storage.googleapis.com/contract.pdf');
    });

    it('Punto 1 / Tarea 2: devuelve estado VERIFIED o EXCEPTION en lugar de NOT_APPLICABLE cuando existe evaluacion notarial', async () => {
      const now = new Date();
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        notaryEvaluation: {
          ...mockRentalBase.notaryEvaluation,
          identityMode: 'RENIEC',
          reniecVerified: true,
          reniecVerifiedBy: 'usr-agent-1',
          reniecVerifiedAt: now,
          reniecVerifierName: 'José Pariona',
          reniecResult: 'FAVORABLE',
          backgroundCheckReviewed: false,
        },
      });

      const resVerified = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(resVerified.verifications.reniec).toMatchObject({
        status: 'VERIFIED',
        reason: 'Verificado en evaluación notarial',
        verifiedBy: 'usr-agent-1',
        verifiedAt: now.toISOString(),
        identityMode: 'RENIEC',
        verifierName: 'José Pariona',
        result: 'FAVORABLE',
        backgroundCheckReviewed: false,
      });
      expect(resVerified.reniecVerification).toMatchObject({
        status: 'VERIFIED',
        identityMode: 'RENIEC',
        verifierName: 'José Pariona',
        result: 'FAVORABLE',
        backgroundCheckReviewed: false,
      });

      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        notaryEvaluation: {
          ...mockRentalBase.notaryEvaluation,
          reniecVerified: false,
          reniecExceptionReason: 'Servicio RENIEC fuera de línea',
          reniecExceptionApprovedBy: 'mgr-gerente-1',
          reniecVerifiedAt: now,
        },
      });

      const resException = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(resException.verifications.reniec).toMatchObject({
        status: 'EXCEPTION',
        reason: 'Servicio RENIEC fuera de línea',
        verifiedBy: 'mgr-gerente-1',
        verifiedAt: now.toISOString(),
      });
    });

    it('excluye zonas no-checklist (MTC, BIOMETRIC_SHEET, RENIEC_RECORD y video ALCOHOL_TEST) de la completitud de entrega', async () => {
      // 34 fotos reales de entrega + MTC + BIOMETRIC_SHEET + RENIEC_RECORD (total 37) NO debe completar el mínimo de 35 fotos
      // 2 videos reales + 1 video ALCOHOL_TEST (total 3) NO debe completar el mínimo de 3 videos
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        evidence: [
          ...Array.from({ length: 34 }, (_, i) => ({ id: `p-${i}`, type: 'PHOTO', zone: 'FRONTAL', objectUrl: `https://photo-${i}.jpg`, uploadedAt: new Date() })),
          { id: 'mtc-1', type: 'PHOTO', zone: 'MTC', objectUrl: 'https://mtc.pdf', uploadedAt: new Date() },
          { id: 'bio-1', type: 'PHOTO', zone: 'BIOMETRIC_SHEET', objectUrl: 'https://bio.pdf', uploadedAt: new Date() },
          { id: 'ren-1', type: 'PHOTO', zone: 'RENIEC_RECORD', objectUrl: 'https://reniec.png', uploadedAt: new Date() },
          ...Array.from({ length: 2 }, (_, i) => ({ id: `v-${i}`, type: 'VIDEO', zone: 'INTERIOR', objectUrl: `https://video-${i}.mp4`, uploadedAt: new Date() })),
          { id: 'alc-v', type: 'VIDEO', zone: 'ALCOHOL_TEST', objectUrl: 'https://alc.mp4', uploadedAt: new Date() },
        ],
      });

      const res = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      const deliveryItem = res.completeness.items.find((i) => i.key === 'DELIVERY_EVIDENCE');
      expect(deliveryItem?.status).toBe('MISSING');
      expect(deliveryItem?.details).toContain('34 de 35');
      expect(deliveryItem?.details).toContain('2 de 3');
      expect(res.videoCounts.alcoholTest).toBe(1);
      expect(res.videoCounts.bodyworkAndCabin).toBe(2);
    });

    it('expone correlativo y ciclo de vida del contrato (DRAFT, ISSUED, VOIDED) en expediente', async () => {
      // DRAFT (sin correlativo)
      const draftRes = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(draftRes.contractNumber).toBeNull();
      expect(draftRes.contractStatus).toBe('DRAFT');
      expect(draftRes.contractPrintCount).toBe(0);
      expect(draftRes.contractLastPrintedAt).toBeNull();
      expect(draftRes.contract.contractStatus).toBe('DRAFT');

      // ISSUED
      const printedAt = new Date('2026-12-01T12:00:00Z');
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        contract: {
          ...mockRentalBase.contract,
          correlativeNumber: 'LIMA-000012',
          printCount: 2,
          printedAt,
          isVoided: false,
          voidReason: null,
          voidedAt: null,
        },
      });
      const issuedRes = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(issuedRes.contractNumber).toBe('LIMA-000012');
      expect(issuedRes.contractStatus).toBe('ISSUED');
      expect(issuedRes.contractPrintCount).toBe(2);
      expect(issuedRes.contractLastPrintedAt).toBe(printedAt.toISOString());
      expect(issuedRes.contract.contractNumber).toBe('LIMA-000012');
      expect(issuedRes.contract.contractStatus).toBe('ISSUED');

      // VOIDED
      const voidedAt = new Date('2026-12-01T13:30:00Z');
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        contract: {
          ...mockRentalBase.contract,
          correlativeNumber: 'LIMA-000012',
          printCount: 2,
          printedAt,
          isVoided: true,
          voidReason: 'Error de datos del cliente',
          voidedAt,
        },
      });
      const voidedRes = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(voidedRes.contractNumber).toBe('LIMA-000012');
      expect(voidedRes.contractStatus).toBe('VOIDED');
      expect(voidedRes.contractVoidedAt).toBe(voidedAt.toISOString());
      expect(voidedRes.contractVoidReason).toBe('Error de datos del cliente');
      expect(voidedRes.contract.contractStatus).toBe('VOIDED');
      expect(voidedRes.contract.contractVoidReason).toBe('Error de datos del cliente');
    });

    it('API-1 / A4: firma adjuntos gs:// de paso 2/3 (BIOMETRIC_SHEET, RENIEC_RECORD, MTC) y nunca expone gs:// si falla la firma', async () => {
      const storageOk = {
        generateSignedUploadUrl: jest.fn(),
        generateSignedReadUrl: jest.fn().mockImplementation(async (url: string) => {
          if (url.startsWith('gs://kairos-privado/')) {
            return `https://signed.example.com/${url.replace('gs://kairos-privado/', '')}?sig=ok`;
          }
          return url;
        }),
      } as any;

      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        evidence: [
          ...mockRentalBase.evidence,
          { id: 'bio-gs', type: 'PHOTO', zone: 'BIOMETRIC_SHEET', objectUrl: 'gs://kairos-privado/step3/bio.pdf', uploadedAt: new Date() },
          { id: 'ren-gs', type: 'PHOTO', zone: 'RENIEC_RECORD', objectUrl: 'gs://kairos-privado/step3/reniec.png', uploadedAt: new Date() },
          { id: 'mtc-gs', type: 'PHOTO', zone: 'MTC', objectUrl: 'gs://kairos-privado/step2/mtc.pdf', uploadedAt: new Date() },
        ],
      });

      const signedHandler = new GetRentalFileHandler(
        prismaMock,
        workContextMock,
        matrixAuthMock,
        auditRepositoryMock,
        storageOk,
      );
      const resOk = await signedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(resOk.verifications.notaryBiometric.documentUrl).toBe('https://signed.example.com/step3/bio.pdf?sig=ok');
      expect(resOk.verifications.reniec.documentUrl).toBe('https://signed.example.com/step3/reniec.png?sig=ok');
      expect(resOk.verifications.mtc.documentUrl).toBe('https://signed.example.com/step2/mtc.pdf?sig=ok');
      expect(JSON.stringify(resOk)).not.toContain('gs://');

      // Si el firmador falla o no está disponible, nunca se filtra gs://
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        evidence: [
          ...mockRentalBase.evidence,
          { id: 'bio-gs', type: 'PHOTO', zone: 'BIOMETRIC_SHEET', objectUrl: 'gs://kairos-privado/step3/bio.pdf', uploadedAt: new Date() },
        ],
      });
      const resNoSigner = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(resNoSigner.verifications.notaryBiometric.documentUrl).toBeNull();
      expect(JSON.stringify(resNoSigner)).not.toContain('gs://');
    });

    it('A2 (Hallazgo 4): firma y expone fotos RNC de devolución (FUEL_LEVEL y ODOMETER) en returnInspection.otherEvidence, fuelPhotoUrl y odometerPhotoUrl', async () => {
      const storageOk = {
        generateSignedUploadUrl: jest.fn(),
        generateSignedReadUrl: jest.fn().mockImplementation(async (url: string) => {
          if (url.startsWith('gs://kairos-qa/')) {
            return `https://signed.example.com/${url.replace('gs://kairos-qa/', '')}?sig=ok`;
          }
          return `${url}?signed=true`;
        }),
      } as any;

      prismaMock.returnEvidence.findMany.mockResolvedValueOnce([
        ...Array.from({ length: 35 }, (_, i) => ({
          id: `rp-${i}`,
          type: 'PHOTO',
          zone: 'LATERAL',
          objectUrl: `gs://kairos-qa/return-photo-${i}.jpg`,
          uploadedAt: new Date(),
        })),
        {
          id: 'rnc-fuel-qa',
          type: 'PHOTO',
          zone: 'FUEL_LEVEL',
          objectUrl: 'gs://kairos-qa/rnc-devolucion-combustible-qa.jpg',
          uploadedAt: new Date(),
        },
        {
          id: 'rnc-odo-qa',
          type: 'PHOTO',
          zone: 'ODOMETER',
          objectUrl: 'gs://kairos-qa/rnc-devolucion-odometro-qa.jpg',
          uploadedAt: new Date(),
        },
      ]);

      const signedHandler = new GetRentalFileHandler(
        prismaMock,
        workContextMock,
        matrixAuthMock,
        auditRepositoryMock,
        storageOk,
      );
      const result = await signedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(result.returnInspection.otherEvidenceCount).toEqual({ FUEL_LEVEL: 1, ODOMETER: 1 });
      expect(result.returnInspection.otherEvidenceTotal).toBe(2);
      expect(result.returnInspection.fuelPhotoUrl).toBe(
        'https://signed.example.com/rnc-devolucion-combustible-qa.jpg?sig=ok',
      );
      expect(result.returnInspection.odometerPhotoUrl).toBe(
        'https://signed.example.com/rnc-devolucion-odometro-qa.jpg?sig=ok',
      );
      expect(result.returnInspection.otherEvidence).toEqual([
        {
          zone: 'FUEL_LEVEL',
          type: 'PHOTO',
          label: 'Nivel de combustible',
          etiqueta: 'Nivel de combustible',
          url: 'https://signed.example.com/rnc-devolucion-combustible-qa.jpg?sig=ok',
        },
        {
          zone: 'ODOMETER',
          type: 'PHOTO',
          label: 'Odómetro',
          etiqueta: 'Odómetro',
          url: 'https://signed.example.com/rnc-devolucion-odometro-qa.jpg?sig=ok',
        },
      ]);
      expect(JSON.stringify(result)).not.toContain('gs://');
    });

    it('A3 (Hallazgo 5): resuelve inspector humano en entrega y devolución desde auditoría/inspectedBy/formatos sin exponer UID crudo', async () => {
      const nameResolverMock = {
        resolveNames: jest.fn().mockResolvedValue(
          new Map<string, string>([
            ['uid-inspector-entrega-qa', 'Carlos Inspector QA'],
            ['uid-inspector-devolucion-qa', 'María Inspectora QA'],
          ]),
        ),
      } as any;

      prismaMock.auditEvent = {
        findMany: jest.fn().mockResolvedValue([
          {
            action: 'DELIVERY_COMPLETED',
            actorUserId: 'uid-inspector-entrega-qa',
            createdAt: new Date('2026-10-01T10:15:00Z'),
          },
        ]),
      };
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          inspectedBy: 'uid-inspector-devolucion-qa',
        },
      });

      const resolvedHandler = new GetRentalFileHandler(
        prismaMock,
        workContextMock,
        matrixAuthMock,
        auditRepositoryMock,
        undefined,
        nameResolverMock,
      );
      const res = await resolvedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(res.deliveryInspection.inspectedBy).toBe('Carlos Inspector QA');
      expect(res.deliveryInspection.inspectedByName).toBe('Carlos Inspector QA');
      expect(res.deliveryInspection.inspectedById).toBe('uid-inspector-entrega-qa');
      expect(res.returnInspection.inspectedBy).toBe('María Inspectora QA');
      expect(res.returnInspection.inspectedByName).toBe('María Inspectora QA');
      expect(res.returnInspection.inspectedById).toBe('uid-inspector-devolucion-qa');

      // Registro previo sin inspectedBy ni auditoría: usa performedBy del formato operativo si es nombre humano y nunca UID crudo
      prismaMock.auditEvent.findMany.mockResolvedValueOnce([]);
      prismaMock.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
        {
          formatType: 'FORMATO_06_RNC',
          processType: 'RENTAL',
          odometerKm: 45000,
          fuelLevelLines: 8,
          performedAt: new Date('2026-10-01T10:00:00Z'),
          performedBy: 'Inspector Entrega Legacy QA',
        },
        {
          formatType: 'FORMATO_06_RNC',
          processType: 'RETURN',
          odometerKm: 45450,
          fuelLevelLines: 8,
          performedAt: new Date('2026-10-04T11:00:00Z'),
          performedBy: 'KnctMfEtRawFirebaseUidSinResolver1234',
        },
      ]);
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          inspectedBy: null,
        },
      });
      nameResolverMock.resolveNames.mockResolvedValueOnce(new Map<string, string>());

      const legacyRes = await resolvedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(legacyRes.deliveryInspection.inspectedBy).toBe('Inspector Entrega Legacy QA');
      // UID crudo sin resolver nunca se devuelve como nombre humano
      expect(legacyRes.returnInspection.inspectedBy).toBeNull();
    });

    it('2026-12-04 (DECIDIDO): dates.actualReturnAt usa receivedAt («Devolución real») y dates.closedAt queda aparte («Fecha de cierre»); returnInspection usa RNC y nunca mileageAtReturn de Recepción', async () => {
      const receivedDay1 = new Date('2026-12-01T21:17:00.000Z');
      const inspectedDay3 = new Date('2026-12-03T14:20:00.000Z');
      const closedDay3 = new Date('2026-12-03T14:35:00.000Z');
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        vehicle: { ...mockRentalBase.vehicle, fuelMaxLines: 12 },
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          receivedAt: receivedDay1,
          inspectedAt: inspectedDay3,
          closedAt: closedDay3,
          mileageAtReturn: 12500, // dato deprecado de Recepción: NO debe pisar al RNC
        },
      });
      prismaMock.vehicleOperationalRecord.findMany.mockResolvedValueOnce([
        {
          formatType: 'FORMATO_06_RNC',
          processType: 'RETURN',
          odometerKm: 45800,
          fuelLevelLines: 6,
          performedAt: inspectedDay3,
          performedBy: 'Inspector QA',
        },
        {
          formatType: 'FORMATO_06_RNC',
          processType: 'RENTAL',
          odometerKm: 45000,
          fuelLevelLines: 12,
          performedAt: new Date('2026-11-30T10:00:00.000Z'),
          performedBy: 'Inspector QA',
        },
      ]);

      const res = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(res.dates.actualReturnAt).toBe(receivedDay1.toISOString());
      expect(res.dates.closedAt).toBe(closedDay3.toISOString());
      expect(res.returnClosure?.closedAt).toBe(closedDay3.toISOString());
      expect(res.returnInspection.odometerKm).toBe(45800);
      expect(res.returnInspection.fuelLevelLines).toBe(6);
      expect(res.returnInspection.fuelMaxLines).toBe(12);
      expect(res.vehicle.fuelMaxLines).toBe(12);
      expect(res.fuelMaxLines).toBe(12);
    });

    it('A5 (Hallazgo 15): returnClosure.closedBy y closedByName devuelven nombre humano y nunca el UID crudo de Firebase', async () => {
      const rawUid = 'KnctMfEtRawFirebaseUidQA1234';
      const nameResolverMock = {
        resolveNames: jest.fn().mockResolvedValue(new Map<string, string>([[rawUid, 'Operador Cierre QA']])),
      } as any;

      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          status: 'CERRADA',
          closedBy: rawUid,
          updatedBy: rawUid,
        },
      });

      const resolvedHandler = new GetRentalFileHandler(
        prismaMock,
        workContextMock,
        matrixAuthMock,
        auditRepositoryMock,
        undefined,
        nameResolverMock,
      );
      const res = await resolvedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(res.returnClosure?.closedByName).toBe('Operador Cierre QA');
      expect(res.returnClosure?.closedBy).toBe('Operador Cierre QA');
      expect(res.returnClosure?.closedById).toBe(rawUid);

      // Si el UID no se puede resolver, closedById se conserva para auditoría pero closedBy/closedByName NO filtran el UID crudo
      nameResolverMock.resolveNames.mockResolvedValueOnce(new Map<string, string>());
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          status: 'CERRADA',
          closedBy: null,
          updatedBy: rawUid,
        },
      });
      const unresolvedRes = await resolvedHandler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(unresolvedRes.returnClosure?.closedById).toBe(rawUid);
      expect(unresolvedRes.returnClosure?.closedByName).toBeNull();
      expect(unresolvedRes.returnClosure?.closedBy).toBeNull();
    });

    it('A6 (Hallazgo 16): expone guaranteeAmount, retainedAmount y refundedAmount consistentes en costs, deposit y returnClosure', async () => {
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        deposit: {
          ...mockRentalBase.deposit,
          originalAmount: 800.0,
          reservationCreditAmount: 0,
          paymentAmount: 800.0,
          status: 'PARTIALLY_RETURNED',
        },
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          status: 'CERRADA',
          fuelPenaltyAmount: 70.0,
          finalSettlementAmount: 70.0,
        },
      });

      const res = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );

      expect(res.costs.guaranteeAmount).toBe(800);
      expect(res.costs.retainedAmount).toBe(70);
      expect(res.costs.refundedAmount).toBe(730);
      expect(res.costs.finalTotal).toBe(730);

      expect(res.payments.deposit.guaranteeAmount).toBe(800);
      expect(res.payments.deposit.retainedAmount).toBe(70);
      expect(res.payments.deposit.refundedAmount).toBe(730);
      expect(res.payments.deposit.returnedAmount).toBe(730);

      expect(res.returnClosure?.guaranteeAmount).toBe(800);
      expect(res.returnClosure?.retainedAmount).toBe(70);
      expect(res.returnClosure?.refundedAmount).toBe(730);
      expect(res.returnClosure?.extraToCollect).toBe(0);
      expect(res.returnClosure?.finalSettlementAmount).toBe(70);
    });

    it('R4: verifica bordes de liquidación en expediente (cobro adicional, retención previa y devolución abierta en null)', async () => {
      // Cobro adicional: depósito 800, retenido 950 -> extraToCollect = 150, refundedAmount = 0, finalTotal = 0
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        deposit: {
          ...mockRentalBase.deposit,
          originalAmount: 800,
          reservationCreditAmount: 0,
          paymentAmount: 800,
          status: 'RETAINED',
        },
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          status: 'CERRADA',
          finalSettlementAmount: 950,
        },
      });
      const extraRes = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(extraRes.returnClosure).toMatchObject({
        guaranteeAmount: 800,
        retainedAmount: 950,
        refundedAmount: 0,
        extraToCollect: 150,
      });
      expect(extraRes.costs.finalTotal).toBe(0);
      expect(extraRes.payments.deposit.returnedAmount).toBe(0);
      expect(extraRes.costs.extraToCollect).toBe(150);

      // Devolución aún sin cerrar (HELD, sin cierre financiero): null, nunca 0
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        deposit: {
          ...mockRentalBase.deposit,
          originalAmount: 800,
          reservationCreditAmount: 0,
          paymentAmount: 800,
          status: 'HELD',
          closedAt: null,
        },
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          status: 'INSPECCION',
          closedAt: null,
          finalSettlementAmount: null,
        },
      });
      const openRes = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(openRes.returnClosure?.guaranteeAmount).toBe(800);
      expect(openRes.returnClosure?.retainedAmount).toBeNull();
      expect(openRes.returnClosure?.refundedAmount).toBeNull();
      expect(openRes.returnClosure?.extraToCollect).toBeNull();
      expect(openRes.costs.finalTotal).toBeNull();
      expect(openRes.payments.deposit.returnedAmount).toBeNull();

      // Garantía retenida previamente antes de devolución (status RETAINED, finalSettlementAmount 0): refundedAmount = 0 (no 800)
      prismaMock.rental.findFirst.mockResolvedValueOnce({
        ...mockRentalBase,
        deposit: {
          ...mockRentalBase.deposit,
          originalAmount: 800,
          reservationCreditAmount: 0,
          paymentAmount: 800,
          status: 'RETAINED',
        },
        rentalReturn: {
          ...mockRentalBase.rentalReturn,
          status: 'CERRADA',
          finalSettlementAmount: 0,
        },
      });
      const preRetainedRes = await handler.execute(
        new GetRentalFileQuery(mockRentalBase.id, 'comp-velox', 'branch-central', 'firebase-uid-1'),
      );
      expect(preRetainedRes.returnClosure).toMatchObject({
        guaranteeAmount: 800,
        retainedAmount: 800,
        refundedAmount: 0,
        extraToCollect: 0,
      });
      expect(preRetainedRes.costs.finalTotal).toBe(0);
      expect(preRetainedRes.payments.deposit.returnedAmount).toBe(0);
    });
  });
});
