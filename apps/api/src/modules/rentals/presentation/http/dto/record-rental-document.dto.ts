import { IsIn, IsString, IsUUID } from 'class-validator';
import { RENTAL_DOCUMENT_TYPES, RentalDocumentType } from '../../../application/ports/rental-document-storage.port';

const DOCUMENT_TYPES: RentalDocumentType[] = [...RENTAL_DOCUMENT_TYPES];

export class RecordRentalDocumentDto {
  @IsUUID() companyId!: string;
  @IsUUID() branchId!: string;

  @IsIn(DOCUMENT_TYPES)
  documentType!: RentalDocumentType;

  @IsString()
  objectUrl!: string;
}
