-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "dni_expires_at" TIMESTAMP(3),
ADD COLUMN     "driver_license_expires_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "rental_documents" ADD COLUMN     "expires_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "rental_evidence" ADD COLUMN     "video_tag" VARCHAR(50);

-- AlterTable
ALTER TABLE "return_evidence" ADD COLUMN     "video_tag" VARCHAR(50);

-- AlterTable
ALTER TABLE "vehicles" ADD COLUMN     "fuel_level_lines_capacity" INTEGER;
