-- Backfill de nombres de usuario en gastos historicos (idempotente y solo de datos).
-- Rellena created_by_name, updated_by_name y voided_by_name cruzando por firebase_uid con
-- employees. Si el mismo uid existe en varias empresas, se prefiere la misma empresa del
-- gasto; el desempate por id mantiene el resultado determinista. Solo toca filas con el
-- nombre vacio, asi que volver a ejecutarla no cambia nada.

UPDATE "expenses" e
SET "created_by_name" = (
  SELECT COALESCE(NULLIF(TRIM(emp."full_name"), ''), emp."email")
  FROM "employees" emp
  WHERE emp."firebase_uid" = e."created_by"
  ORDER BY (emp."operating_company_id" = e."operating_company_id") DESC, emp."id"
  LIMIT 1
)
WHERE (e."created_by_name" IS NULL OR TRIM(e."created_by_name") = '')
  AND EXISTS (SELECT 1 FROM "employees" emp WHERE emp."firebase_uid" = e."created_by");

UPDATE "expenses" e
SET "updated_by_name" = (
  SELECT COALESCE(NULLIF(TRIM(emp."full_name"), ''), emp."email")
  FROM "employees" emp
  WHERE emp."firebase_uid" = e."updated_by"
  ORDER BY (emp."operating_company_id" = e."operating_company_id") DESC, emp."id"
  LIMIT 1
)
WHERE (e."updated_by_name" IS NULL OR TRIM(e."updated_by_name") = '')
  AND EXISTS (SELECT 1 FROM "employees" emp WHERE emp."firebase_uid" = e."updated_by");

UPDATE "expenses" e
SET "voided_by_name" = (
  SELECT COALESCE(NULLIF(TRIM(emp."full_name"), ''), emp."email")
  FROM "employees" emp
  WHERE emp."firebase_uid" = e."voided_by"
  ORDER BY (emp."operating_company_id" = e."operating_company_id") DESC, emp."id"
  LIMIT 1
)
WHERE e."voided_by" IS NOT NULL
  AND (e."voided_by_name" IS NULL OR TRIM(e."voided_by_name") = '')
  AND EXISTS (SELECT 1 FROM "employees" emp WHERE emp."firebase_uid" = e."voided_by");
