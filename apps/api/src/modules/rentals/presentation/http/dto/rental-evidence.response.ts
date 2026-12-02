export class RentalEvidenceResponse {
  id!: string;
  rentalId!: string;
  type!: 'PHOTO' | 'VIDEO';
  zone!: string;
  objectUrl!: string;
  videoTag?: string | null;
  durationSeconds?: number | null;
  uploadedBy!: string;
  uploadedAt!: string;
}
