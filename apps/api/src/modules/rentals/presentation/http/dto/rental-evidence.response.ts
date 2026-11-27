export class RentalEvidenceResponse {
  id!: string;
  rentalId!: string;
  type!: 'PHOTO' | 'VIDEO';
  zone!: string;
  objectUrl!: string;
  videoTag?: string | null;
  uploadedBy!: string;
  uploadedAt!: string;
}
