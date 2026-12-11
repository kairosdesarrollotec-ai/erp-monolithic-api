-- C5 Ronda 4 (11-dic-2026): columnas aditivas e idempotentes en `return_pending_charges`
-- para registrar el cobro de cargos pendientes (medio de pago, N° de operación, pagador, voucher y actor).
-- Sin backfill para devoluciones antiguas (p. ej. CASA-000009): aplica solo a cargos registrados desde ahora.

ALTER TABLE "return_pending_charges"
  ADD COLUMN IF NOT EXISTS "paid_amount" DECIMAL(12, 2),
  ADD COLUMN IF NOT EXISTS "payment_method" VARCHAR(30),
  ADD COLUMN IF NOT EXISTS "payment_operation_number" VARCHAR(100),
  ADD COLUMN IF NOT EXISTS "payer_name" VARCHAR(200),
  ADD COLUMN IF NOT EXISTS "payer_document_number" VARCHAR(40),
  ADD COLUMN IF NOT EXISTS "voucher_document_id" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "paid_at" TIMESTAMPTZ(6),
  ADD COLUMN IF NOT EXISTS "paid_by" VARCHAR(128),
  ADD COLUMN IF NOT EXISTS "paid_by_name" VARCHAR(200);

CREATE INDEX IF NOT EXISTS "return_pending_charges_company_paid_at_idx"
  ON "return_pending_charges"("operating_company_id", "status", "paid_at" DESC);
