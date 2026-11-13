import { RentalsController } from './rentals.controller';
import { ValidateDocumentsCommand } from '../../application/commands/validate-documents.command';
import type { AuthenticatedRequest } from '../../../users/infrastructure/auth/firebase-auth.guard';

/**
 * El controlador es el unico tramo que traduce el cuerpo HTTP al comando. El spec del handler (O-54) arma los
 * detalles a mano, asi que no detectaba que el controlador descartaba los campos de persona juridica.
 */
describe('RentalsController.validateDocumentsCommand (traduccion del cuerpo al comando)', () => {
  const RENTAL_ID = '2bfd5d13-0000-4000-8000-000000000001';
  const COMPANY = 'f0f9f5dd-7de7-4660-92df-d144bc4ee247';
  const BRANCH = 'e66a88ed-eacc-4f77-9f26-606aac11cdd5';
  const req = { firebaseUid: 'uid-1' } as unknown as AuthenticatedRequest;

  async function sentDetails(dto: Record<string, unknown>) {
    const execute = jest.fn().mockResolvedValue({ id: RENTAL_ID });
    const controller = Object.create(RentalsController.prototype) as RentalsController;
    (controller as unknown as { validateDocuments: { execute: jest.Mock } }).validateDocuments = { execute };
    try {
      await controller.validateDocumentsCommand(
        req,
        RENTAL_ID,
        { companyId: COMPANY, branchId: BRANCH, ...dto } as never,
        '"3"',
      );
    } catch {
      // toRentalResponse puede fallar con el stub minimo; solo interesa el comando enviado.
    }
    return (execute.mock.calls[0][0] as ValidateDocumentsCommand).documentDetails;
  }

  it('pasa los campos de persona juridica al comando (FICHA_RUC, DNI_CONDUCTOR, LICENCIA, ADENDA)', async () => {
    const details = await sentDetails({
      rucSheetValid: true,
      driverIdentityValid: true,
      driverLicenseValid: true,
      addendumValid: true,
    });
    expect(details.rucSheetValid).toBe(true);
    expect(details.driverIdentityValid).toBe(true);
    expect(details.driverLicenseValid).toBe(true);
    expect(details.addendumValid).toBe(true);
  });

  it('los campos de juridica quedan en false si el cuerpo no los trae (persona natural)', async () => {
    const details = await sentDetails({
      identityDocumentValid: true,
      driverLicenseValid: true,
      addressOrStayProofValid: true,
    });
    expect(details.rucSheetValid).toBe(false);
    expect(details.driverIdentityValid).toBe(false);
    expect(details.addendumValid).toBe(false);
    expect(details.identityDocumentValid).toBe(true);
  });
});
