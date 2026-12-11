-- AlterTable
ALTER TABLE "notary_evaluations" ADD COLUMN     "reniec_exception_approved_by" TEXT,
ADD COLUMN     "reniec_exception_reason" VARCHAR(500),
ADD COLUMN     "reniec_verified" BOOLEAN,
ADD COLUMN     "reniec_verified_at" TIMESTAMP(3),
ADD COLUMN     "reniec_verified_by" TEXT;
