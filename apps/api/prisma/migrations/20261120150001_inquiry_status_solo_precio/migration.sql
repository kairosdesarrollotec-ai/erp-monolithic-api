-- AlterEnum: añade SOLO_PRECIO a InquiryStatus (Fase 2 Ítem F)
ALTER TYPE "InquiryStatus" ADD VALUE IF NOT EXISTS 'SOLO_PRECIO';
