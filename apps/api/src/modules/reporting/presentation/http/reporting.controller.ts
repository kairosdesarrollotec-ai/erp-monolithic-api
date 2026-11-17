import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { FirebaseAuthGuard, AuthenticatedRequest } from '../../../users/infrastructure/auth/firebase-auth.guard';
import { GetOperationalKpisHandler } from '../../application/queries/get-operational-kpis.handler';
import { GetOperationalKpisQuery } from '../../application/queries/get-operational-kpis.query';
import { GetFinancialKpisHandler } from '../../application/queries/get-financial-kpis.handler';
import { GetFinancialKpisQuery } from '../../application/queries/get-financial-kpis.query';
import { ExportReportHandler } from '../../application/queries/export-report.handler';
import { ExportReportQuery } from '../../application/queries/export-report.query';
import { GetRentalControlHandler } from '../../application/queries/get-rental-control.handler';
import { GetRentalControlQuery } from '../../application/queries/get-rental-control.query';
import { GetVehicleMonthlyHandler } from '../../application/queries/get-vehicle-monthly.handler';
import { GetVehicleMonthlyQuery } from '../../application/queries/get-vehicle-monthly.query';
import { GetRoleIndicatorsHandler } from '../../application/queries/get-role-indicators.handler';
import { GetRoleIndicatorsQuery } from '../../application/queries/get-role-indicators.query';
import { OperationalKpisQueryDto, FinancialKpisQueryDto, ExportQueryDto } from './dto/reporting-query.dto';
import { RoleIndicatorsQueryDto } from './dto/role-indicators-query.dto';
import type { RoleIndicatorsResponse } from './dto/role-indicators.response';
import { RentalControlQueryDto } from './dto/rental-control-query.dto';
import type { RentalControlResponse } from './dto/rental-control.response';
import { VehicleMonthlyQueryDto } from './dto/vehicle-monthly-query.dto';
import type { VehicleMonthlySummaryResponse } from './dto/vehicle-monthly.response';
import type { OperationalKpisResult } from './dto/operational-kpis.response';
import type { FinancialKpisResult } from './dto/financial-kpis.response';
import { resolveReportPeriod } from '../../application/queries/reporting.utils';

/**
 * Reportes (REP-01, EXP-02) — módulo de solo lectura.
 * Contrato: packages/contracts/openapi/reporting.yaml.
 *
 * Todos los endpoints requieren autenticación Firebase (guard global registrado en AppModule).
 * La autorización por permiso (REPORT.READ_OPERATIONAL / READ_FINANCIAL / EXPORT) se evalúa
 * en cada handler vía MatrixAuthorizationService (ADM-02, deny-by-default).
 *
 * BR-REP-004: aislamiento multiempresa — companyId del parámetro de query es obligatorio
 * y se valida contra el contexto de trabajo del actor autenticado.
 */
@Controller('reporting')
@UseGuards(FirebaseAuthGuard)
export class ReportingController {
  constructor(
    private readonly getOperationalKpis: GetOperationalKpisHandler,
    private readonly getFinancialKpis: GetFinancialKpisHandler,
    private readonly exportReport: ExportReportHandler,
    private readonly getRentalControl: GetRentalControlHandler,
    private readonly getVehicleMonthly: GetVehicleMonthlyHandler,
    private readonly getRoleIndicators: GetRoleIndicatorsHandler,
  ) {}

  /**
   * GET /reporting/operational
   * BR-REP-001: requiere REPORT.READ_OPERATIONAL.
   */
  @Get('operational')
  async operational(
    @Req() req: AuthenticatedRequest,
    @Query() query: OperationalKpisQueryDto,
  ): Promise<OperationalKpisResult> {
    // DEC-TZ-LIMA-001: dateFrom = 00:00 Lima; dateTo date-only = fin del día Lima (inclusivo).
    const { dateFrom, dateTo } = resolveReportPeriod(query);

    return this.getOperationalKpis.execute(
      new GetOperationalKpisQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        dateFrom,
        dateTo,
      ),
    );
  }

  /**
   * GET /reporting/financial
   * BR-REP-002: requiere REPORT.READ_FINANCIAL.
   * BR-REP-005: dateFrom y dateTo son obligatorios; rango máximo 90 días.
   */
  @Get('financial')
  async financial(
    @Req() req: AuthenticatedRequest,
    @Query() query: FinancialKpisQueryDto,
  ): Promise<FinancialKpisResult> {
    const { dateFrom, dateTo } = resolveReportPeriod(query);
    return this.getFinancialKpis.execute(
      new GetFinancialKpisQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        dateFrom,
        dateTo,
      ),
    );
  }

  /**
   * GET /reporting/rental-control
   * EXP-02 / BR-EXP-006 / SC-EXP-002.01: requiere REPORT.READ_OPERATIONAL.
   */
  @Get('rental-control')
  async rentalControl(
    @Req() req: AuthenticatedRequest,
    @Query() query: RentalControlQueryDto,
  ): Promise<RentalControlResponse> {
    return this.getRentalControl.execute(
      new GetRentalControlQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        query.month,
      ),
    );
  }

  /**
   * GET /reporting/vehicle-monthly
   * EXP-02 / BR-EXP-007 / SC-EXP-002.02: requiere REPORT.READ_OPERATIONAL.
   */
  @Get('vehicle-monthly')
  async vehicleMonthly(
    @Req() req: AuthenticatedRequest,
    @Query() query: VehicleMonthlyQueryDto,
  ): Promise<VehicleMonthlySummaryResponse> {
    return this.getVehicleMonthly.execute(
      new GetVehicleMonthlyQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        query.month,
      ),
    );
  }

  /**
   * GET /reporting/role-indicators
   * Fase 2 Ítem D: requiere REPORT.READ_OWN_INDICATORS o REPORT.READ_TEAM_INDICATORS.
   * BR-REP-005: rango máximo 90 días.
   */
  @Get('role-indicators')
  async roleIndicators(
    @Req() req: AuthenticatedRequest,
    @Query() query: RoleIndicatorsQueryDto,
  ): Promise<RoleIndicatorsResponse> {
    const { dateFrom, dateTo } = resolveReportPeriod(query);
    return this.getRoleIndicators.execute(
      new GetRoleIndicatorsQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        dateFrom,
        dateTo,
        query.role,
        query.targetUserId,
      ),
    );
  }

  /**
   * GET /reporting/export
   * BR-REP-003: requiere REPORT.EXPORT.
   * BR-REP-005: rango máximo 90 días.
   * Responde con Content-Type: text/csv y cabecera Content-Disposition.
   */
  @Get('export')
  async export(
    @Req() req: AuthenticatedRequest,
    @Query() query: ExportQueryDto,
    @Res() res: Response,
  ): Promise<void> {
    const exportType = query.type ?? 'combined';

    const { dateFrom, dateTo } = resolveReportPeriod(query);
    const result = await this.exportReport.execute(
      new ExportReportQuery(
        req.firebaseUid!,
        query.companyId,
        query.branchId,
        dateFrom,
        dateTo,
        exportType,
        query.month,
      ),
    );

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.send(result.csv);
  }
}
