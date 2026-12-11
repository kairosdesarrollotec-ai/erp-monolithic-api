-- C3 (10-dic-2026): backfill idempotente de `customers.created_by` y `customers.created_by_name`
-- para clientes históricos creados antes del despliegue de #149:
-- 1) Desde la primera consulta (`inquiries`) del mismo cliente creada en la misma ventana (±120 s).
-- 2) Desde `audit_events` (`entity_type = 'customer'`) si existe evento previo.
-- 3) Resuelve `created_by_name` desde `employees` cuando ya existe `created_by`.

UPDATE "customers" c
SET
  "created_by" = inq."created_by",
  "created_by_name" = COALESCE(c."created_by_name", inq."created_by_name")
FROM (
  SELECT DISTINCT ON (i."customer_id", i."operating_company_id")
    i."customer_id",
    i."operating_company_id",
    i."created_by",
    i."created_by_name",
    i."created_at"
  FROM "inquiries" i
  WHERE i."customer_id" IS NOT NULL
    AND i."created_by" IS NOT NULL
    AND BTRIM(i."created_by") <> ''
    AND LOWER(BTRIM(i."created_by")) NOT IN ('system', 'sistema')
  ORDER BY i."customer_id", i."operating_company_id", i."created_at" ASC
) inq
WHERE c."id" = inq."customer_id"
  AND c."operating_company_id" = inq."operating_company_id"
  AND c."created_by" IS NULL
  AND ABS(EXTRACT(EPOCH FROM (inq."created_at" - c."created_at"))) <= 120;

UPDATE "customers" c
SET "created_by" = ae."actor_user_id"
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "actor_user_id"
  FROM "audit_events"
  WHERE "entity_type" = 'customer'
    AND "actor_user_id" IS NOT NULL
    AND BTRIM("actor_user_id") <> ''
  ORDER BY "entity_id", "created_at" ASC
) ae
WHERE c."id" = ae."entity_id"
  AND c."created_by" IS NULL;

UPDATE "customers" c
SET "created_by_name" = emp."resolved_name"
FROM (
  SELECT DISTINCT ON (e."firebase_uid", e."operating_company_id")
    e."firebase_uid",
    e."operating_company_id",
    COALESCE(NULLIF(BTRIM(e."full_name"), ''), NULLIF(BTRIM(e."email"), '')) AS "resolved_name"
  FROM "employees" e
  WHERE e."firebase_uid" IS NOT NULL
    AND (NULLIF(BTRIM(e."full_name"), '') IS NOT NULL OR NULLIF(BTRIM(e."email"), '') IS NOT NULL)
  ORDER BY e."firebase_uid", e."operating_company_id", e."updated_at" DESC
) emp
WHERE c."created_by" = emp."firebase_uid"
  AND c."operating_company_id" = emp."operating_company_id"
  AND c."created_by_name" IS NULL
  AND emp."resolved_name" IS NOT NULL;
