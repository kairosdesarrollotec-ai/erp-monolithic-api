-- AlterTable
ALTER TABLE "notary_evaluations"
ADD COLUMN "identity_mode" VARCHAR(20),
ADD COLUMN "reniec_verifier_name" VARCHAR(150),
ADD COLUMN "reniec_result" VARCHAR(30),
ADD COLUMN "background_check_reviewed" BOOLEAN;
