-- A1 (hallazgo 21): traza de correlativos de contrato anulados previos a una reemisión.
ALTER TABLE "rental_contracts"
  ADD COLUMN IF NOT EXISTS "voided_history" JSONB;
