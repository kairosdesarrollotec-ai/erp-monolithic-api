-- AlterEnum: añade CANCELADA a InquiryStatus para consultas de alquileres o reservas canceladas (O-39)
ALTER TYPE "InquiryStatus" ADD VALUE IF NOT EXISTS 'CANCELADA';

-- AlterTable: motivo del rechazo de la ampliación (O-45)
ALTER TABLE "rental_extensions" ADD COLUMN IF NOT EXISTS "reason" TEXT;
