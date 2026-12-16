import { NotFoundException } from "@nestjs/common";
import { EvaluateNotaryHandler } from "./evaluate-notary.handler";
import { EvaluateNotaryCommand } from "./evaluate-notary.command";
import {
  RentalRepositoryPort,
  RentalRecord,
} from "../ports/rental-repository.port";
import { RentalEvidenceRepositoryPort } from "../ports/rental-evidence-repository.port";
import { WorkContextAuthorizationService } from "../../../users/application/services/work-context-authorization.service";
import { MatrixAuthorizationService } from "../../../authorization/matrix-authorization.service";
import { TransactionManagerPort } from "../../../../common/application/ports/transaction-manager.port";
import { AuditEventRepositoryPort } from "../../../audit/application/ports/audit-event-repository.port";
import { OutboxEventRepositoryPort } from "../../../outbox/application/ports/outbox-event-repository.port";
import { Prisma } from "@prisma/client";
import {
  RentalStateConflictError,
  NotaryEvaluationPersistenceError,
} from "../../domain/rental-errors";
import { testRole } from "../../../users/testing/role-fixtures";

describe("EvaluateNotaryHandler", () => {
  const fakeRental: RentalRecord = {
    id: "rent-300",
    organizationId: "org-1",
    operatingCompanyId: "comp-1",
    branchId: "branch-1",
    inquiryId: null,
    reservationId: null,
    customerId: "cust-1",
    customerName: "Pedro Torres",
    customerDocNumber: "55443322",
    vehicleId: "veh-1",
    vehiclePlate: "DEF-002",
    vehicleBrand: "Nissan",
    vehicleModel: "Versa",
    vehicleDepositMinimum: null,
    planCode: "NORMAL",
    status: "NOTARY_EVALUATION",
    startAt: new Date(),
    expectedEndAt: new Date(Date.now() + 86400000),
    alcoholTestResult: "FAVORABLE",
    createdAt: new Date(),
    createdBy: "uid-user",
    updatedAt: new Date(),
    updatedBy: "uid-user",
    version: 3,
  };

  const fakeTx = {} as any;

  const mkEvidence = (zone: string) => ({
    id: `ev-${zone.toLowerCase()}`,
    rentalId: "rent-300",
    type: "PHOTO" as const,
    zone,
    objectUrl: `https://storage.googleapis.com/bucket/${zone.toLowerCase()}.pdf`,
    uploadedBy: "uid-1",
    uploadedAt: new Date(),
  });

  function buildDeps(overrides?: {
    previousRentalsCount?: number;
    biometricVerified?: boolean;
    vehicleModel?: string;
    thirdPathEligible?: boolean;
    depositMinimum?: string | null;
    evidences?: ReturnType<typeof mkEvidence>[];
    rental?: Partial<RentalRecord>;
  }) {
    const opts = {
      previousRentalsCount: 0,
      biometricVerified: false,
      vehicleModel: "Versa",
      thirdPathEligible: false,
      depositMinimum: null,
      evidences: [] as ReturnType<typeof mkEvidence>[],
      ...overrides,
    };

    const rentalRecord: RentalRecord = { ...fakeRental, ...opts.rental };

    const rentals = {
      findById: jest.fn().mockResolvedValue(rentalRecord),
      findVehicleById: jest.fn().mockResolvedValue({
        id: "veh-1",
        organizationId: "org-1",
        operatingCompanyId: "comp-1",
        plate: "DEF-002",
        brand: "Nissan",
        model: opts.vehicleModel,
        status: "RENTED",
        thirdPathEligible: opts.thirdPathEligible,
        depositMinimum: opts.depositMinimum,
      }),
      findCustomerById: jest.fn().mockResolvedValue({
        id: "cust-1",
        organizationId: "org-1",
        operatingCompanyId: "comp-1",
        fullName: "Pedro Torres",
        documentNumber: "55443322",
        isBiometricVerified: opts.biometricVerified,
      }),
      countPreviousRentalsByCustomer: jest
        .fn()
        .mockResolvedValue(opts.previousRentalsCount),
      saveNotaryEvaluation: jest.fn().mockResolvedValue(undefined),
      transitionStatus: jest
        .fn()
        .mockResolvedValue({
          ...rentalRecord,
          status: "CONTRACTING",
          version: 4,
        }),
    } as unknown as jest.Mocked<RentalRepositoryPort>;

    const evidenceRepository = {
      list: jest.fn().mockResolvedValue(opts.evidences),
      record: jest.fn(),
      findByObjectUrl: jest.fn(),
      countByType: jest.fn(),
      delete: jest.fn(),
    } as unknown as jest.Mocked<RentalEvidenceRepositoryPort>;

    const workContext = {
      authorize: jest.fn().mockResolvedValue({
        organizationId: "org-1",
        companyId: "comp-1",
        branchId: "branch-1",
        ...testRole("FRONT_OFFICE"),
      }),
    } as unknown as jest.Mocked<WorkContextAuthorizationService>;

    const matrixAuth = {
      assertAllowed: jest.fn().mockResolvedValue(undefined),
      isAllowed: jest.fn().mockResolvedValue(false),
    } as unknown as jest.Mocked<MatrixAuthorizationService>;

    const transactionManager: jest.Mocked<TransactionManagerPort> = {
      run: jest.fn((work: any) => work(fakeTx)),
    };

    const auditRepository: jest.Mocked<AuditEventRepositoryPort> = {
      recordLoginAttempt: jest.fn(),
      recordWorkContextSelection: jest.fn(),
      recordReservationEvent: jest.fn(),
      recordInquiryEvent: jest.fn(),
      recordAdminEvent: jest.fn(),
      recordRentalEvent: jest.fn().mockResolvedValue(undefined),
      recordIncidentEvent: jest.fn(),
      recordRecruitmentEvent: jest.fn(),
      recordHrAdministrationEvent: jest.fn(),
    };

    const outboxRepository: jest.Mocked<OutboxEventRepositoryPort> = {
      publish: jest.fn().mockResolvedValue(undefined),
    };

    return {
      rentals,
      evidenceRepository,
      workContext,
      matrixAuth,
      transactionManager,
      auditRepository,
      outboxRepository,
    };
  }

  function buildHandler(deps: ReturnType<typeof buildDeps>) {
    return new EvaluateNotaryHandler(
      deps.rentals,
      deps.workContext,
      deps.matrixAuth,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
      deps.evidenceRepository,
    );
  }

  describe("Modalidad NOTARY (con notaría)", () => {
    it("con biometricVerified y evidencia BIOMETRIC_SHEET (sin exigir RENIEC): persiste y transiciona a CONTRACTING", async () => {
      const deps = buildDeps({
        previousRentalsCount: 0,
        depositMinimum: "500.00",
        evidences: [mkEvidence("BIOMETRIC_SHEET")],
      });
      deps.rentals.findById
        .mockResolvedValueOnce(fakeRental)
        .mockResolvedValueOnce({
          ...fakeRental,
          status: "CONTRACTING",
          version: 4,
        });
      const handler = buildHandler(deps);

      const result = await handler.execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-1",
          "comp-1",
          "branch-1",
          3,
          true,
          false,
          undefined,
          "NOTARY",
          undefined,
          undefined,
          undefined,
          new Date("2026-12-14T15:00:00.000Z"), // Lunes 10:00 Lima (dentro del horario de notaría)
        ),
      );

      expect(result.rental.status).toBe("CONTRACTING");
      expect(result.evaluation).toMatchObject({
        result: "NOTARY_STANDARD",
        identityMode: "NOTARY",
        biometricVerified: true,
        requiresApproval: false,
        depositMultiplier: 1,
        requiredGuarantee: {
          baseAmount: "500.00",
          multiplier: 1,
          amount: "500.00",
        },
      });
      expect(deps.rentals.saveNotaryEvaluation).toHaveBeenCalledWith(
        expect.objectContaining({
          rentalId: "rent-300",
          result: "NOTARY_STANDARD",
          identityMode: "NOTARY",
          biometricVerified: true,
          biometricVerifiedBy: "uid-1",
          reniecVerified: null,
        }),
        fakeTx,
      );
      expect(deps.rentals.transitionStatus).toHaveBeenCalledWith(
        "rent-300",
        expect.objectContaining({ organizationId: "org-1" }),
        "CONTRACTING",
        3,
        "uid-1",
        fakeTx,
      );
    });

    it("sin hoja BIOMETRIC_SHEET -> rechaza con 422 BIOMETRIC_SHEET_REQUIRED y no guarda", async () => {
      const deps = buildDeps({ previousRentalsCount: 0, evidences: [] });
      const handler = buildHandler(deps);

      await expect(
        handler.execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            true,
            false,
            undefined,
            "NOTARY",
          ),
        ),
      ).rejects.toMatchObject({
        code: "BIOMETRIC_SHEET_REQUIRED",
        httpStatus: 422,
      });
      expect(deps.rentals.saveNotaryEvaluation).not.toHaveBeenCalled();
      expect(deps.rentals.transitionStatus).not.toHaveBeenCalled();
    });

    it("sin biometricVerified marcado -> rechaza con 422 BIOMETRIC_VERIFICATION_REQUIRED y no guarda", async () => {
      const deps = buildDeps({
        previousRentalsCount: 5,
        thirdPathEligible: true,
        evidences: [mkEvidence("BIOMETRIC_SHEET")],
      });
      const handler = buildHandler(deps);

      await expect(
        handler.execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            false,
            false,
            undefined,
            "NOTARY",
          ),
        ),
      ).rejects.toMatchObject({
        code: "BIOMETRIC_VERIFICATION_REQUIRED",
        httpStatus: 422,
      });
      expect(deps.rentals.saveNotaryEvaluation).not.toHaveBeenCalled();
    });

    it("en vehículo prohibido (Hilux) con NOTARY + BIOMETRIC_SHEET -> evalúa MANDATORY y avanza a CONTRACTING", async () => {
      const deps = buildDeps({
        vehicleModel: "Hilux",
        evidences: [mkEvidence("BIOMETRIC_SHEET")],
      });
      deps.rentals.findById
        .mockResolvedValueOnce(fakeRental)
        .mockResolvedValueOnce({
          ...fakeRental,
          status: "CONTRACTING",
          version: 4,
        });
      const handler = buildHandler(deps);

      const result = await handler.execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-1",
          "comp-1",
          "branch-1",
          3,
          true,
          false,
          undefined,
          "NOTARY",
        ),
      );
      expect(result.evaluation.result).toBe("MANDATORY");
      expect(result.rental.status).toBe("CONTRACTING");
    });

    it("inferencia transitoria sin identityMode: biometricVerified=true infiere NOTARY y exige BIOMETRIC_SHEET", async () => {
      const depsNoSheet = buildDeps({ evidences: [] });
      await expect(
        buildHandler(depsNoSheet).execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            true,
            true,
          ),
        ),
      ).rejects.toMatchObject({ code: "BIOMETRIC_SHEET_REQUIRED" });

      const depsWithSheet = buildDeps({
        evidences: [mkEvidence("BIOMETRIC_SHEET")],
      });
      const res = await buildHandler(depsWithSheet).execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-1",
          "comp-1",
          "branch-1",
          3,
          true,
          true,
        ),
      );
      expect(res.evaluation.identityMode).toBe("NOTARY");
    });
  });

  describe("Modalidad RENIEC (sin notaría)", () => {
    it("con reniecVerified y evidencia RENIEC_RECORD -> evalúa, guarda campos de registro y en cliente antiguo + elegible da THIRD_PATH_ELIGIBLE", async () => {
      const deps = buildDeps({
        previousRentalsCount: 3,
        thirdPathEligible: true,
        depositMinimum: "500.00",
        evidences: [mkEvidence("RENIEC_RECORD")],
      });
      const handler = buildHandler(deps);

      const result = await handler.execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-1",
          "comp-1",
          "branch-1",
          3,
          false,
          true,
          undefined,
          "RENIEC",
          "José Pariona",
          "FAVORABLE",
          false,
        ),
      );

      expect(result.rental.status).toBe("NOTARY_EVALUATION");
      expect(result.evaluation).toMatchObject({
        result: "THIRD_PATH_ELIGIBLE",
        identityMode: "RENIEC",
        biometricVerified: false,
        requiresApproval: true,
        depositMultiplier: 1,
      });
      expect(deps.rentals.saveNotaryEvaluation).toHaveBeenCalledWith(
        expect.objectContaining({
          result: "THIRD_PATH_ELIGIBLE",
          identityMode: "RENIEC",
          biometricVerified: false,
          reniecVerified: true,
          reniecVerifiedBy: "uid-1",
          reniecVerifierName: "José Pariona",
          reniecResult: "FAVORABLE",
          backgroundCheckReviewed: false,
        }),
        fakeTx,
      );
      expect(deps.rentals.transitionStatus).not.toHaveBeenCalled();
    });

    it("error de BD al guardar la evaluación -> NotaryEvaluationPersistenceError (no 500 genérico)", async () => {
      const deps = buildDeps({
        previousRentalsCount: 3,
        thirdPathEligible: true,
        depositMinimum: "500.00",
        evidences: [mkEvidence("RENIEC_RECORD")],
      });
      deps.rentals.saveNotaryEvaluation.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("check constraint", {
          code: "P2004",
          clientVersion: "test",
        }),
      );
      const handler = buildHandler(deps);

      await expect(
        handler.execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            false,
            true,
            undefined,
            "RENIEC",
            "José Pariona",
            "FAVORABLE",
            false,
          ),
        ),
      ).rejects.toBeInstanceOf(NotaryEvaluationPersistenceError);
    });

    it("con reniecVerified pero SIN constancia RENIEC_RECORD -> rechaza con 422 RENIEC_RECORD_REQUIRED", async () => {
      const deps = buildDeps({ previousRentalsCount: 0, evidences: [] });
      const handler = buildHandler(deps);

      await expect(
        handler.execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            false,
            true,
            undefined,
            "RENIEC",
          ),
        ),
      ).rejects.toMatchObject({
        code: "RENIEC_RECORD_REQUIRED",
        httpStatus: 422,
      });
      expect(deps.rentals.saveNotaryEvaluation).not.toHaveBeenCalled();
    });

    it("excepción de Gerencia con constancia RENIEC_RECORD en cliente antiguo + elegible -> NO habilita tercera vía, va a MANUAL_REVIEW", async () => {
      const deps = buildDeps({
        previousRentalsCount: 4,
        thirdPathEligible: true,
        evidences: [mkEvidence("RENIEC_RECORD")],
      });
      (deps.matrixAuth.isAllowed as jest.Mock).mockResolvedValue(true);
      const handler = buildHandler(deps);

      const result = await handler.execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-gerente",
          "comp-1",
          "branch-1",
          3,
          false,
          false,
          "App RENIEC caída; antecedentes revisados OK",
          "RENIEC",
          "José Pariona",
          "APP_FALLO_CON_ANTECEDENTES",
          true,
        ),
      );

      expect(result.evaluation).toMatchObject({
        result: "MANUAL_REVIEW",
        identityMode: "RENIEC",
        requiresApproval: true,
      });
      expect(deps.rentals.saveNotaryEvaluation).toHaveBeenCalledWith(
        expect.objectContaining({
          result: "MANUAL_REVIEW",
          identityMode: "RENIEC",
          reniecVerified: false,
          reniecExceptionReason: "App RENIEC caída; antecedentes revisados OK",
          reniecExceptionApprovedBy: "uid-gerente",
          reniecVerifierName: "José Pariona",
          reniecResult: "APP_FALLO_CON_ANTECEDENTES",
          backgroundCheckReviewed: true,
        }),
        fakeTx,
      );
      expect(deps.rentals.transitionStatus).not.toHaveBeenCalled();
    });

    it("excepción de Gerencia con constancia RENIEC_RECORD en cliente nuevo -> DOUBLE_DEPOSIT y transiciona a CONTRACTING", async () => {
      const deps = buildDeps({
        previousRentalsCount: 0,
        depositMinimum: "500.00",
        evidences: [mkEvidence("RENIEC_RECORD")],
      });
      (deps.matrixAuth.isAllowed as jest.Mock).mockResolvedValue(true);
      deps.rentals.findById
        .mockResolvedValueOnce(fakeRental)
        .mockResolvedValueOnce({
          ...fakeRental,
          status: "CONTRACTING",
          version: 4,
        });
      const handler = buildHandler(deps);

      const result = await handler.execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-gerente",
          "comp-1",
          "branch-1",
          3,
          false,
          false,
          "RENIEC no disponible por mantenimiento",
          "RENIEC",
        ),
      );

      expect(result.rental.status).toBe("CONTRACTING");
      expect(deps.rentals.saveNotaryEvaluation).toHaveBeenCalledWith(
        expect.objectContaining({
          identityMode: "RENIEC",
          reniecVerified: false,
          reniecExceptionReason: "RENIEC no disponible por mantenimiento",
          reniecExceptionApprovedBy: "uid-gerente",
        }),
        fakeTx,
      );
    });

    it("excepción de Gerencia SIN constancia RENIEC_RECORD -> rechaza con 422 RENIEC_RECORD_REQUIRED", async () => {
      const deps = buildDeps({ previousRentalsCount: 0, evidences: [] });
      (deps.matrixAuth.isAllowed as jest.Mock).mockResolvedValue(true);
      const handler = buildHandler(deps);

      await expect(
        handler.execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-gerente",
            "comp-1",
            "branch-1",
            3,
            false,
            false,
            "App caída",
            "RENIEC",
          ),
        ),
      ).rejects.toMatchObject({
        code: "RENIEC_RECORD_REQUIRED",
        httpStatus: 422,
      });
      expect(deps.rentals.saveNotaryEvaluation).not.toHaveBeenCalled();
    });

    it("excepción sin permiso RENTAL.APPROVE_NOTARY_EXCEPTION -> rechaza con 403 RENIEC_EXCEPTION_FORBIDDEN", async () => {
      const deps = buildDeps({
        previousRentalsCount: 0,
        evidences: [mkEvidence("RENIEC_RECORD")],
      });
      (deps.matrixAuth.isAllowed as jest.Mock).mockResolvedValue(false);
      const handler = buildHandler(deps);

      await expect(
        handler.execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            false,
            false,
            "DNI no legible en RENIEC",
            "RENIEC",
          ),
        ),
      ).rejects.toMatchObject({
        response: { code: "RENIEC_EXCEPTION_FORBIDDEN" },
      });
      expect(deps.rentals.saveNotaryEvaluation).not.toHaveBeenCalled();
    });

    it("sin reniecVerified ni reniecExceptionReason -> rechaza con 422 IDENTITY_VERIFICATION_REQUIRED", async () => {
      const deps = buildDeps({
        previousRentalsCount: 0,
        evidences: [mkEvidence("RENIEC_RECORD")],
      });
      const handler = buildHandler(deps);

      await expect(
        handler.execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            false,
            false,
            undefined,
            "RENIEC",
          ),
        ),
      ).rejects.toMatchObject({
        code: "IDENTITY_VERIFICATION_REQUIRED",
        httpStatus: 422,
      });
      expect(deps.rentals.saveNotaryEvaluation).not.toHaveBeenCalled();
    });

    it("en los 4 modelos prohibidos (Hilux, Colorado, Verna, Yaris) -> rechaza modalidad RENIEC con 422 PROHIBITED_VEHICLE_NOTARY_EXEMPTION", async () => {
      for (const model of ["Hilux", "Colorado", "Verna", "Yaris"]) {
        const deps = buildDeps({
          vehicleModel: model,
          evidences: [mkEvidence("RENIEC_RECORD")],
        });
        const handler = buildHandler(deps);

        await expect(
          handler.execute(
            new EvaluateNotaryCommand(
              "rent-300",
              "uid-1",
              "comp-1",
              "branch-1",
              3,
              false,
              true,
              undefined,
              "RENIEC",
            ),
          ),
        ).rejects.toMatchObject({
          code: "PROHIBITED_VEHICLE_NOTARY_EXEMPTION",
          httpStatus: 422,
        });
        expect(deps.rentals.saveNotaryEvaluation).not.toHaveBeenCalled();
      }
    });

    it("inferencia transitoria sin identityMode: solo reniecVerified=true infiere RENIEC", async () => {
      const deps = buildDeps({ evidences: [mkEvidence("RENIEC_RECORD")] });
      const res = await buildHandler(deps).execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-1",
          "comp-1",
          "branch-1",
          3,
          false,
          true,
        ),
      );
      expect(res.evaluation.identityMode).toBe("RENIEC");
    });
  });

  describe("Re-evaluación (T9) y estados", () => {
    it("alquiler antiguo en CONTRACTING con evaluación ya guardada: re-evaluar exige respaldo siempre; si tiene respaldo previo pasa", async () => {
      const existingEvaluation = {
        id: "eval-old",
        rentalId: "rent-300",
        policyVersion: 2,
        result: "DOUBLE_DEPOSIT" as const,
        reason: "Evaluación previa",
        evaluatedAt: new Date("2026-11-28T10:00:00Z"),
        approvedBy: null,
        justification: null,
        biometricVerified: true,
        biometricVerifiedBy: "uid-old",
      };

      const depsWithout = buildDeps({
        rental: { status: "CONTRACTING", notaryEvaluation: existingEvaluation },
        evidences: [],
      });
      await expect(
        buildHandler(depsWithout).execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
            true,
            false,
            undefined,
            "NOTARY",
          ),
        ),
      ).rejects.toMatchObject({
        code: "BIOMETRIC_SHEET_REQUIRED",
        httpStatus: 422,
      });

      const depsWith = buildDeps({
        rental: { status: "CONTRACTING", notaryEvaluation: existingEvaluation },
        evidences: [mkEvidence("BIOMETRIC_SHEET")],
      });
      const res = await buildHandler(depsWith).execute(
        new EvaluateNotaryCommand(
          "rent-300",
          "uid-1",
          "comp-1",
          "branch-1",
          3,
          true,
          false,
          undefined,
          "NOTARY",
        ),
      );
      expect(res.evaluation.identityMode).toBe("NOTARY");
      expect(depsWith.rentals.transitionStatus).not.toHaveBeenCalled();
    });

    it("estado distinto de NOTARY_EVALUATION/CONTRACTING lanza RentalStateConflictError", async () => {
      const deps = buildDeps({ rental: { status: "DRAFT" } });
      await expect(
        buildHandler(deps).execute(
          new EvaluateNotaryCommand(
            "rent-300",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
          ),
        ),
      ).rejects.toThrow(RentalStateConflictError);
    });

    it("alquiler no encontrado lanza NotFoundException", async () => {
      const deps = buildDeps();
      deps.rentals.findById.mockResolvedValue(null);
      await expect(
        buildHandler(deps).execute(
          new EvaluateNotaryCommand(
            "rent-inexistente",
            "uid-1",
            "comp-1",
            "branch-1",
            3,
          ),
        ),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
