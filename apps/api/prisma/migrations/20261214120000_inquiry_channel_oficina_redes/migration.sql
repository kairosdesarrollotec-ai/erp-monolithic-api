-- 14-dic-2026: nuevos canales de contacto de la consulta (reunion del 14-dic):
-- OFICINA (cliente que llega directo a la oficina sin llamar ni escribir antes),
-- TIKTOK, INSTAGRAM y FACEBOOK. Se conservan los valores existentes (incl. REDES) y no se toca ningun dato.
-- ROLLBACK NOTE: ALTER TYPE ... ADD VALUE es irreversible en PostgreSQL (no existe DROP VALUE).
ALTER TYPE "InquiryChannel" ADD VALUE IF NOT EXISTS 'OFICINA';
ALTER TYPE "InquiryChannel" ADD VALUE IF NOT EXISTS 'TIKTOK';
ALTER TYPE "InquiryChannel" ADD VALUE IF NOT EXISTS 'INSTAGRAM';
ALTER TYPE "InquiryChannel" ADD VALUE IF NOT EXISTS 'FACEBOOK';
