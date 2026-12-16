import { ForbiddenException } from "@nestjs/common";
import { RegisterReturnAlcoholTestHandler } from "./register-alcohol-test.handler";
import { RegisterReturnAlcoholTestCommand } from "./register-alcohol-test.command";
import {
  AlcoholTestPhotoRequiredError,
  ReturnNotFoundError,
  ReturnStateConflictError,
  ReturnVersionConflictError,
} from "../../domain/return-errors";
import { ReturnStatus } from "../../domain/return-status";
import {
  applyUpdate,
  buildDeps,
  buildReturnRecord,
  fakeTx,
} from "../../testing/return-test-fixtures";

const ALCOHOL_PHOTO = {
  id: "ev-alc",
  organizationId: "org-1",
  operatingCompanyId: "comp-1",
  returnId: "ret-1",
  type: "PHOTO" as const,
  zone: "ALCOHOL_TEST",
  objectUrl:
    "https://storage.googleapis.com/b/companies/comp-1/returns/ret-1/alcohol.jpg",
  uploadedBy: "uid-1",
  uploadedAt: new Date("2026-10-05T11:00:00.000Z"),
};

const ALCOHOL_VIDEO = {
  ...ALCOHOL_PHOTO,
  id: "ev-alc-video",
  type: "VIDEO" as const,
};

describe("RegisterReturnAlcoholTestHandler (DEV-04 / BR-DEV-005 / DR-DEV-003)", () => {
  function build(status: ReturnStatus = "RECEPCION_PROVISIONAL") {
    const deps = buildDeps({ role: "CAMPO" });
    deps.returns.findById.mockResolvedValue(
      buildReturnRecord({ status, custodyHolder: "VELOXRENT", version: 2 }),
    );
    deps.returns.update.mockImplementation(async (input) =>
      applyUpdate(
        buildReturnRecord({
          status,
          custodyHolder: "VELOXRENT",
          version: input.expectedVersion,
        }),
        input,
      ),
    );
    deps.returns.listEvidences.mockResolvedValue([
      ALCOHOL_PHOTO,
      ALCOHOL_VIDEO,
    ]);
    const handler = new RegisterReturnAlcoholTestHandler(
      deps.access,
      deps.returns,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
    );
    return { deps, handler };
  }

  it("H-02: DESFAVORABLE notifica a Gerencia en la campana y el tablero; FAVORABLE no notifica", async () => {
    const recipients = {
      rolesWithAlertPermission: jest.fn().mockResolvedValue(["ADMINISTRACION"]),
    };
    const dashboardAlerts = {
      createDashboardItems: jest.fn().mockResolvedValue(2),
    };
    const bell = { notifyRoles: jest.fn().mockResolvedValue(1) };
    const { deps } = build();
    const handler = new RegisterReturnAlcoholTestHandler(
      deps.access,
      deps.returns,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
      recipients as never,
      dashboardAlerts as never,
      bell as never,
    );
    await handler.execute(
      new RegisterReturnAlcoholTestCommand(
        "ret-1",
        "uid-1",
        "comp-1",
        "branch-1",
        2,
        "DESFAVORABLE",
      ),
    );
    expect(bell.notifyRoles).toHaveBeenCalledWith(
      expect.objectContaining({
        notificationType: "RETURN_ALCOHOL_ESCALATED",
        roles: expect.arrayContaining(["GERENCIA", "ADMINISTRACION"]),
      }),
    );
    expect(dashboardAlerts.createDashboardItems).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ role: "GERENCIA", itemType: "ALERT" }),
      ]),
    );

    bell.notifyRoles.mockClear();
    await handler.execute(
      new RegisterReturnAlcoholTestCommand(
        "ret-1",
        "uid-1",
        "comp-1",
        "branch-1",
        2,
        "FAVORABLE",
      ),
    );
    expect(bell.notifyRoles).not.toHaveBeenCalled();
  });

  it("FAVORABLE pasa a INSPECCION y publica DevolucionAlcoholFavorable.v1", async () => {
    const { deps, handler } = build();
    const result = await handler.execute(
      new RegisterReturnAlcoholTestCommand(
        "ret-1",
        "uid-1",
        "comp-1",
        "branch-1",
        2,
        "FAVORABLE",
      ),
    );
    expect(result.status).toBe("INSPECCION");
    expect(result.alcoholTestResult).toBe("FAVORABLE");
    expect(deps.returns.update).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "INSPECCION",
        expectedVersion: 2,
        alcoholTestResult: "FAVORABLE",
      }),
      fakeTx,
    );
    expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({ action: "RETURN_ALCOHOL_TEST_PASSED" }),
      fakeTx,
    );
    expect(deps.outboxRepository.publish).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "DevolucionAlcoholFavorable.v1" }),
      fakeTx,
    );
  });

  it.each(["DESFAVORABLE", "RECHAZADO"] as const)(
    "%s mantiene RECEPCION_PROVISIONAL en custodia de VeloxRent y escala a Gerencia (DR-DEV-003, no falla)",
    async (resultValue) => {
      const { deps, handler } = build();
      const result = await handler.execute(
        new RegisterReturnAlcoholTestCommand(
          "ret-1",
          "uid-1",
          "comp-1",
          "branch-1",
          2,
          resultValue,
          "aliento etílico",
        ),
      );

      expect(result.status).toBe("RECEPCION_PROVISIONAL");
      expect(result.custodyHolder).toBe("VELOXRENT");
      expect(result.alcoholTestResult).toBe(resultValue);
      expect(deps.returns.update).toHaveBeenCalledWith(
        expect.objectContaining({
          status: undefined,
          custodyHolder: "VELOXRENT",
          alcoholTestNotes: "aliento etílico",
        }),
        fakeTx,
      );
      expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          action: "RETURN_ALCOHOL_TEST_FAILED_ESCALATED",
          changes: expect.objectContaining({ escalatedTo: "GERENCIA" }),
        }),
        fakeTx,
      );
      expect(deps.outboxRepository.publish).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: "EscaladoAGerencia.v1",
          payload: expect.objectContaining({
            escalatedTo: "GERENCIA",
            result: resultValue,
          }),
        }),
        fakeTx,
      );
    },
  );

  it("DESFAVORABLE sin foto de la prueba (zona ALCOHOL_TEST) -> 422 ALCOHOL_TEST_PHOTO_REQUIRED y no escala", async () => {
    const { deps, handler } = build();
    deps.returns.listEvidences.mockResolvedValue([ALCOHOL_VIDEO]);
    const promise = handler.execute(
      new RegisterReturnAlcoholTestCommand(
        "ret-1",
        "uid-1",
        "comp-1",
        "branch-1",
        2,
        "DESFAVORABLE",
      ),
    );
    await expect(promise).rejects.toThrow(AlcoholTestPhotoRequiredError);
    await expect(promise).rejects.toMatchObject({
      code: "ALCOHOL_TEST_PHOTO_REQUIRED",
    });
    expect(deps.returns.update).not.toHaveBeenCalled();
    expect(deps.outboxRepository.publish).not.toHaveBeenCalled();
  });

  it("sin video de la prueba (zona ALCOHOL_TEST) -> 422 ALCOHOL_TEST_VIDEO_REQUIRED con cualquier resultado", async () => {
    const { deps, handler } = build();
    deps.returns.listEvidences.mockResolvedValue([ALCOHOL_PHOTO]);
    const promise = handler.execute(
      new RegisterReturnAlcoholTestCommand("ret-1", "uid-1", "comp-1", "branch-1", 2, "FAVORABLE"),
    );
    await expect(promise).rejects.toMatchObject({ code: "ALCOHOL_TEST_VIDEO_REQUIRED" });
    expect(deps.returns.update).not.toHaveBeenCalled();
  });

  it("DESFAVORABLE ignora evidencias de otra zona", async () => {
    const { deps, handler } = build();
    deps.returns.listEvidences.mockResolvedValue([
      ALCOHOL_VIDEO,
      { ...ALCOHOL_PHOTO, zone: "CAPOT" },
    ]);
    await expect(
      handler.execute(
        new RegisterReturnAlcoholTestCommand(
          "ret-1",
          "uid-1",
          "comp-1",
          "branch-1",
          2,
          "DESFAVORABLE",
        ),
      ),
    ).rejects.toThrow(AlcoholTestPhotoRequiredError);
  });

  it("con foto pero SIN video de la prueba -> 422 ALCOHOL_TEST_VIDEO_REQUIRED", async () => {
    const { deps, handler } = build();
    deps.returns.listEvidences.mockResolvedValue([ALCOHOL_PHOTO]);
    await expect(
      handler.execute(
        new RegisterReturnAlcoholTestCommand(
          "ret-1",
          "uid-1",
          "comp-1",
          "branch-1",
          2,
          "DESFAVORABLE",
        ),
      ),
    ).rejects.toMatchObject({ code: "ALCOHOL_TEST_VIDEO_REQUIRED" });
  });

  it("DESFAVORABLE con foto registra la evidencia en auditoría y evento (sin campos de hora)", async () => {
    const { deps, handler } = build();
    await handler.execute(
      new RegisterReturnAlcoholTestCommand(
        "ret-1",
        "uid-1",
        "comp-1",
        "branch-1",
        2,
        "DESFAVORABLE",
      ),
    );
    expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: expect.objectContaining({ alcoholPhotoEvidenceId: "ev-alc" }),
      }),
      fakeTx,
    );
    expect(deps.outboxRepository.publish).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ alcoholPhotoEvidenceId: "ev-alc" }),
      }),
      fakeTx,
    );
  });

  it("RECHAZADO sin foto de la prueba -> 422 ALCOHOL_TEST_PHOTO_REQUIRED (evidencia por si acaso)", async () => {
    const { deps, handler } = build();
    deps.returns.listEvidences.mockResolvedValue([ALCOHOL_VIDEO]);
    await expect(
      handler.execute(
        new RegisterReturnAlcoholTestCommand(
          "ret-1",
          "uid-1",
          "comp-1",
          "branch-1",
          2,
          "RECHAZADO",
        ),
      ),
    ).rejects.toThrow(AlcoholTestPhotoRequiredError);
    expect(deps.returns.update).not.toHaveBeenCalled();
  });

  it("RECHAZADO con foto la vincula a la auditoría", async () => {
    const { deps, handler } = build();
    const result = await handler.execute(
      new RegisterReturnAlcoholTestCommand(
        "ret-1",
        "uid-1",
        "comp-1",
        "branch-1",
        2,
        "RECHAZADO",
      ),
    );
    expect(result.alcoholTestResult).toBe("RECHAZADO");
    expect(deps.auditRepository.recordRentalEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        changes: expect.objectContaining({ alcoholPhotoEvidenceId: "ev-alc" }),
      }),
      fakeTx,
    );
  });

  it.each(["PROGRAMADA", "INSPECCION", "CERRADA"] as const)(
    "estado %s -> ReturnStateConflictError",
    async (status) => {
      const { deps, handler } = build(status);
      await expect(
        handler.execute(
          new RegisterReturnAlcoholTestCommand(
            "ret-1",
            "uid-1",
            "comp-1",
            "branch-1",
            2,
            "FAVORABLE",
          ),
        ),
      ).rejects.toThrow(ReturnStateConflictError);
      expect(deps.returns.update).not.toHaveBeenCalled();
    },
  );

  it("devolución inexistente -> ReturnNotFoundError", async () => {
    const { deps, handler } = build();
    deps.returns.findById.mockResolvedValue(null);
    await expect(
      handler.execute(
        new RegisterReturnAlcoholTestCommand(
          "ret-1",
          "uid-1",
          "comp-1",
          "branch-1",
          2,
          "FAVORABLE",
        ),
      ),
    ).rejects.toThrow(ReturnNotFoundError);
  });

  it("propaga ReturnVersionConflictError (If-Match desactualizado) sin publicar eventos", async () => {
    const { deps, handler } = build();
    deps.returns.update.mockRejectedValue(new ReturnVersionConflictError());
    await expect(
      handler.execute(
        new RegisterReturnAlcoholTestCommand(
          "ret-1",
          "uid-1",
          "comp-1",
          "branch-1",
          1,
          "FAVORABLE",
        ),
      ),
    ).rejects.toThrow(ReturnVersionConflictError);
    expect(deps.outboxRepository.publish).not.toHaveBeenCalled();
  });

  it("rol FINANZAS no puede registrar alcolímetro", async () => {
    const deps = buildDeps({ role: "FINANZAS" });
    const handler = new RegisterReturnAlcoholTestHandler(
      deps.access,
      deps.returns,
      deps.transactionManager,
      deps.auditRepository,
      deps.outboxRepository,
    );
    await expect(
      handler.execute(
        new RegisterReturnAlcoholTestCommand(
          "ret-1",
          "uid-1",
          "comp-1",
          "branch-1",
          2,
          "FAVORABLE",
        ),
      ),
    ).rejects.toThrow(ForbiddenException);
  });
});
