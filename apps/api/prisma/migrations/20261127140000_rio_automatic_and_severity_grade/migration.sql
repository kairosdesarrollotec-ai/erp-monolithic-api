-- AlterTable
ALTER TABLE "vehicle_operational_records" ADD COLUMN     "severity_grade" VARCHAR(30),
ADD COLUMN     "source_format_type" VARCHAR(40),
ADD COLUMN     "source_record_id" VARCHAR(100),
ADD COLUMN     "source_zone" VARCHAR(60);
