-- =============================================================================
-- scripts/backfill-expense-user-names.sql
-- Backfill idempotente de nombres de usuario en gastos históricos (createdByName,
-- updatedByName, voidedByName) cruzando con employees (por firebase_uid en la
-- misma empresa operadora, y fallback general por firebase_uid si no coincide sede/empresa).
-- =============================================================================

-- 1. Actualizar created_by_name con colaboradores de la misma empresa
UPDATE expenses e
SET created_by_name = COALESCE(NULLIF(TRIM(emp.full_name), ''), emp.email)
FROM employees emp
WHERE e.created_by = emp.firebase_uid
  AND e.operating_company_id = emp.operating_company_id
  AND (e.created_by_name IS NULL OR TRIM(e.created_by_name) = '');

-- Fallback: colaboradores en cualquier empresa por firebase_uid
UPDATE expenses e
SET created_by_name = COALESCE(NULLIF(TRIM(emp.full_name), ''), emp.email)
FROM employees emp
WHERE e.created_by = emp.firebase_uid
  AND (e.created_by_name IS NULL OR TRIM(e.created_by_name) = '');

-- 2. Actualizar updated_by_name con colaboradores de la misma empresa
UPDATE expenses e
SET updated_by_name = COALESCE(NULLIF(TRIM(emp.full_name), ''), emp.email)
FROM employees emp
WHERE e.updated_by = emp.firebase_uid
  AND e.operating_company_id = emp.operating_company_id
  AND (e.updated_by_name IS NULL OR TRIM(e.updated_by_name) = '');

-- Fallback: colaboradores en cualquier empresa por firebase_uid
UPDATE expenses e
SET updated_by_name = COALESCE(NULLIF(TRIM(emp.full_name), ''), emp.email)
FROM employees emp
WHERE e.updated_by = emp.firebase_uid
  AND (e.updated_by_name IS NULL OR TRIM(e.updated_by_name) = '');

-- 3. Actualizar voided_by_name para gastos anulados
UPDATE expenses e
SET voided_by_name = COALESCE(NULLIF(TRIM(emp.full_name), ''), emp.email)
FROM employees emp
WHERE e.voided_by IS NOT NULL
  AND e.voided_by = emp.firebase_uid
  AND e.operating_company_id = emp.operating_company_id
  AND (e.voided_by_name IS NULL OR TRIM(e.voided_by_name) = '');

-- Fallback: colaboradores en cualquier empresa por firebase_uid
UPDATE expenses e
SET voided_by_name = COALESCE(NULLIF(TRIM(emp.full_name), ''), emp.email)
FROM employees emp
WHERE e.voided_by IS NOT NULL
  AND e.voided_by = emp.firebase_uid
  AND (e.voided_by_name IS NULL OR TRIM(e.voided_by_name) = '');
