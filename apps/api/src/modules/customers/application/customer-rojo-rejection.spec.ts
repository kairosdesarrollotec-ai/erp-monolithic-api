import { UnprocessableEntityException } from '@nestjs/common';
import { RegisterInquiryHandler } from '../../inquiries/application/commands/register-inquiry.handler';
import { RegisterInquiryCommand } from '../../inquiries/application/commands/register-inquiry.command';
import { QuoteHandler } from '../../inquiries/application/commands/quote.handler';
import { QuoteCommand } from '../../inquiries/application/commands/quote.command';
import { ConvertToReservationHandler } from '../../inquiries/application/commands/convert-to-reservation.handler';
import { ConvertToReservationCommand } from '../../inquiries/application/commands/convert-to-reservation.command';
import { CreateRentalHandler } from '../../rentals/application/commands/create-rental.handler';
import { CreateRentalCommand } from '../../rentals/application/commands/create-rental.command';
import { ConvertToRentalHandler } from '../../inquiries/application/commands/convert-to-rental.handler';
import { ConvertToRentalCommand } from '../../inquiries/application/commands/convert-to-rental.command';
import { CreateRentalFromReservationHandler } from '../../rentals/application/commands/create-rental-from-reservation.handler';
import { CreateRentalFromReservationCommand } from '../../rentals/application/commands/create-rental-from-reservation.command';
import { RentalCreationGuard } from '../../rentals/application/services/rental-creation.guard';
import { ClockPort } from '../../../common/application/ports/clock.port';
import { WorkContextAuthorizationService } from '../../users/application/services/work-context-authorization.service';
import { MatrixAuthorizationService } from '../../authorization/matrix-authorization.service';
import { CustomerBlockedError } from '../../rentals/domain/rental-errors';
import { InquiryCustomerRedError } from '../../inquiries/domain/inquiry-errors';

/**
 * A13: Test automático en servidor verificando que un cliente en estado ROJO
 * es rechazado por el API al crear consulta, cotizar, crear reserva y crear alquiler (HTTP 422 CUSTOMER_BLOCKED).
 */
describe('A13 — Rechazo estricto de cliente en estado ROJO en el servidor', () => {
  const ORG = 'org-1';
  const COMPANY = 'comp-1';
  const BRANCH = 'branch-1';
  const UID = 'uid-operator';
  const ROJO_CUSTOMER_ID = 'cust-rojo';

  const fixedDate = new Date('2026-11-06T10:00:00Z');
  const clock: ClockPort = { now: () => fixedDate };

  const workContext = {
    authorize: jest.fn().mockResolvedValue({
      organizationId: ORG,
      companyId: COMPANY,
      branchId: BRANCH,
      roleId: 'role-front',
      roleName: 'FRONT_OFFICE',
      roleKey: 'FRONT_OFFICE',
    }),
  } as unknown as WorkContextAuthorizationService;

  const matrixAuth = {
    assertAllowed: jest.fn().mockResolvedValue(undefined),
  } as unknown as MatrixAuthorizationService;

  const fakeTx = {} as any;
  const transactionManager = {
    run: jest.fn(async (fn: any) => fn(fakeTx)),
  };

  const auditRepo = {
    recordInquiryEvent: jest.fn().mockResolvedValue(undefined),
    recordRentalEvent: jest.fn().mockResolvedValue(undefined),
  };
  const outboxRepo = {
    publish: jest.fn().mockResolvedValue(undefined),
  };

  describe('1. Consulta: POST /inquiries (RegisterInquiryHandler)', () => {
    it('rechaza con 422 CUSTOMER_BLOCKED cuando el cliente formal tiene estado ROJO', async () => {
      const inquiriesRepo = {
        findCustomerById: jest.fn().mockResolvedValue({
          id: ROJO_CUSTOMER_ID,
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          fullName: 'Cliente Bloqueado',
          status: 'ROJO',
        }),
        create: jest.fn(),
      } as any;

      const handler = new RegisterInquiryHandler(inquiriesRepo, workContext, matrixAuth);
      const command = new RegisterInquiryCommand(
        UID,
        COMPANY,
        BRANCH,
        'WHATSAPP',
        true,
        { destination: 'Cusco', estimatedDays: 3 },
        ROJO_CUSTOMER_ID,
      );

      try {
        await handler.execute(command);
        fail('Debería haber lanzado excepción');
      } catch (err: any) {
        expect(err).toBeInstanceOf(InquiryCustomerRedError);
        expect(err.httpStatus).toBe(422);
        expect(err.code).toBe('CUSTOMER_BLOCKED');
      }
      expect(inquiriesRepo.create).not.toHaveBeenCalled();
    });
  });

  describe('2. Cotización: POST /inquiries/:id/commands/quote (QuoteHandler)', () => {
    it('rechaza con 422 CUSTOMER_BLOCKED cuando el cliente de la consulta está en ROJO', async () => {
      const inquiriesRepo = {
        findById: jest.fn().mockResolvedValue({
          id: 'inq-1',
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
          status: 'REGISTRADA',
          version: 1,
          touristUse: true,
          customerId: ROJO_CUSTOMER_ID,
        }),
        findCustomerById: jest.fn().mockResolvedValue({
          id: ROJO_CUSTOMER_ID,
          status: 'ROJO',
        }),
        quote: jest.fn(),
      } as any;

      const fleetPort = {
        checkEligibility: jest.fn(),
      } as any;

      const quotingGuard = { assertReady: jest.fn() } as any;

      const handler = new QuoteHandler(
        inquiriesRepo,
        workContext,
        fleetPort,
        quotingGuard,
        clock,
        matrixAuth,
      );

      const command = new QuoteCommand('inq-1', UID, COMPANY, BRANCH, 1, 'veh-1', 'Cusco', 3, 'NORMAL');

      try {
        await handler.execute(command);
        fail('Debería haber lanzado excepción');
      } catch (err: any) {
        expect(err).toBeInstanceOf(InquiryCustomerRedError);
        expect(err.httpStatus).toBe(422);
        expect(err.code).toBe('CUSTOMER_BLOCKED');
      }
      expect(inquiriesRepo.quote).not.toHaveBeenCalled();
    });
  });

  describe('3. Reserva: POST /inquiries/:id/commands/convert-to-reservation (ConvertToReservationHandler)', () => {
    it('rechaza con 422 CUSTOMER_BLOCKED cuando el cliente de la consulta está en ROJO', async () => {
      const inquiriesRepo = {
        findById: jest.fn().mockResolvedValue({
          id: 'inq-1',
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
          status: 'COTIZADA',
          version: 2,
          touristUse: true,
          customerId: ROJO_CUSTOMER_ID,
          channel: 'WHATSAPP',
          quotations: [
            {
              id: 'q-1',
              vehicleId: 'veh-1',
              estimatedDays: 3,
              validUntil: new Date('2026-11-10T10:00:00Z'),
            },
          ],
        }),
      } as any;

      const reservationsRepo = {
        findCustomerById: jest.fn().mockResolvedValue({
          id: ROJO_CUSTOMER_ID,
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          status: 'ROJO',
        }),
        createFromInquiry: jest.fn(),
      } as any;

      const depositPolicy = {
        getCurrent: jest.fn().mockResolvedValue({ amount: 500 }),
      } as any;

      const quotingGuard = { assertReady: jest.fn() } as any;

      const handler = new ConvertToReservationHandler(
        inquiriesRepo,
        reservationsRepo,
        workContext,
        auditRepo as any,
        outboxRepo as any,
        transactionManager as any,
        quotingGuard,
        clock,
        depositPolicy,
        matrixAuth,
      );

      const command = new ConvertToReservationCommand(
        'inq-1',
        UID,
        COMPANY,
        BRANCH,
        2,
        'PRESENCIAL',
        new Date('2026-11-08T10:00:00Z'),
        true,
        'CUSCO',
      );

      try {
        await handler.execute(command);
        fail('Debería haber lanzado excepción');
      } catch (err: any) {
        expect(err).toBeInstanceOf(CustomerBlockedError);
        expect(err.httpStatus).toBe(422);
        expect(err.code).toBe('CUSTOMER_BLOCKED');
      }
    });
  });

  describe('4. Alquiler: POST /rentals (CreateRentalHandler)', () => {
    it('rechaza con 422 CUSTOMER_BLOCKED cuando el cliente indicado está en ROJO', async () => {
      const rentalsRepo = {
        findCustomerById: jest.fn().mockResolvedValue({
          id: ROJO_CUSTOMER_ID,
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          status: 'ROJO',
        }),
        findInquiryForRental: jest.fn().mockResolvedValue({
          id: 'inq-1',
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
          status: 'COTIZADA',
          customerId: ROJO_CUSTOMER_ID,
          quotations: [{ vehicleId: 'veh-1', estimatedDays: 3, validUntil: new Date('2026-11-10T10:00:00Z') }],
        }),
        findVehicleById: jest.fn().mockResolvedValue({
          id: 'veh-1',
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
        }),
        create: jest.fn(),
      } as any;

      const creationGuard = new RentalCreationGuard(rentalsRepo);

      const handler = new CreateRentalHandler(
        rentalsRepo,
        workContext,
        matrixAuth,
        transactionManager as any,
        auditRepo as any,
        outboxRepo as any,
        creationGuard,
        clock,
      );

      const command = new CreateRentalCommand(
        UID,
        COMPANY,
        BRANCH,
        ROJO_CUSTOMER_ID,
        'veh-1',
        'NORMAL',
        new Date('2026-11-06T10:00:00Z'),
        new Date('2026-11-09T10:00:00Z'),
        'inq-1',
      );

      try {
        await handler.execute(command);
        fail('Debería haber lanzado excepción');
      } catch (err: any) {
        expect(err).toBeInstanceOf(CustomerBlockedError);
        expect(err.httpStatus).toBe(422);
        expect(err.code).toBe('CUSTOMER_BLOCKED');
      }
      expect(rentalsRepo.create).not.toHaveBeenCalled();
    });
  });

  describe('5. Conversión a alquiler: POST /inquiries/:id/commands/convert-to-rental (ConvertToRentalHandler)', () => {
    it('rechaza con 422 CUSTOMER_BLOCKED cuando el cliente está en ROJO', async () => {
      const inquiriesRepo = {
        findById: jest.fn().mockResolvedValue({
          id: 'inq-1',
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
          status: 'COTIZADA',
          touristUse: true,
          version: 2,
          customerId: ROJO_CUSTOMER_ID,
          channel: 'WHATSAPP',
          quotations: [
            {
              id: 'q-1',
              vehicleId: 'veh-1',
              estimatedDays: 3,
              validUntil: new Date('2026-11-10T10:00:00Z'),
            },
          ],
        }),
      } as any;

      const rentalsRepo = {
        findCustomerById: jest.fn().mockResolvedValue({
          id: ROJO_CUSTOMER_ID,
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          status: 'ROJO',
        }),
        create: jest.fn(),
      } as any;

      const creationGuard = new RentalCreationGuard(rentalsRepo);
      const quotingGuard = { assertReady: jest.fn() } as any;

      const handler = new ConvertToRentalHandler(
        inquiriesRepo,
        rentalsRepo,
        workContext,
        auditRepo as any,
        outboxRepo as any,
        transactionManager as any,
        quotingGuard,
        clock,
        matrixAuth,
        creationGuard,
      );

      const command = new ConvertToRentalCommand('inq-1', UID, COMPANY, BRANCH, 2, 'NORMAL');

      try {
        await handler.execute(command);
        fail('Debería haber lanzado excepción');
      } catch (err: any) {
        expect(err).toBeInstanceOf(CustomerBlockedError);
        expect(err.httpStatus).toBe(422);
        expect(err.code).toBe('CUSTOMER_BLOCKED');
      }
    });
  });

  describe('6. Alquiler desde reserva: POST /reservations/:id/commands/convert-to-rental (CreateRentalFromReservationHandler)', () => {
    it('rechaza con 422 CUSTOMER_BLOCKED cuando el cliente de la reserva tiene estado ROJO', async () => {
      const rentalsRepo = {
        findCustomerById: jest.fn().mockResolvedValue({
          id: ROJO_CUSTOMER_ID,
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          status: 'ROJO',
        }),
        findReservationById: jest.fn().mockResolvedValue({
          id: 'res-1',
          organizationId: ORG,
          operatingCompanyId: COMPANY,
          branchId: BRANCH,
          status: 'CONFIRMED',
          version: 3,
          customerId: ROJO_CUSTOMER_ID,
          vehicleId: 'veh-1',
          startAt: new Date('2026-11-06T10:00:00Z'),
          endAt: new Date('2026-11-09T10:00:00Z'),
        }),
      } as any;

      const handler = new CreateRentalFromReservationHandler(
        rentalsRepo,
        workContext,
        matrixAuth,
        transactionManager as any,
        auditRepo as any,
        outboxRepo as any,
        clock,
      );

      const command = new CreateRentalFromReservationCommand('res-1', UID, COMPANY, BRANCH, 3);

      try {
        await handler.execute(command);
        fail('Debería haber lanzado excepción');
      } catch (err: any) {
        expect(err).toBeInstanceOf(CustomerBlockedError);
        expect(err.httpStatus).toBe(422);
        expect(err.code).toBe('CUSTOMER_BLOCKED');
      }
    });
  });
});
