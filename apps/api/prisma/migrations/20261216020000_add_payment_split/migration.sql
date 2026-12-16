-- Pago dividido (reunion 15-dic-2026): un mismo pago puede registrarse con dos medios de pago.
-- El monto total sigue en payment_amount / amount; la segunda parte se guarda en payment_split.
ALTER TABLE "reservations" ADD COLUMN IF NOT EXISTS "payment_split" JSONB;
ALTER TABLE "rental_deposits" ADD COLUMN IF NOT EXISTS "payment_split" JSONB;
ALTER TABLE "rental_payments" ADD COLUMN IF NOT EXISTS "payment_split" JSONB;
