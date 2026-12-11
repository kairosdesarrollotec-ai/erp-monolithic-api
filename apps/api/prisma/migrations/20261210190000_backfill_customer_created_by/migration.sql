-- C3 (10-dic-2026): backfill conservador e idempotente de `customers.created_by` y `customers.created_by_name`
-- para clientes históricos creados antes del despliegue de #149.
-- Reglas de seguridad para producción:
-- 1) Cada UPDATE exige `c."created_by" IS NULL` en el WHERE y nunca sobrescribe `created_by` ni `created_by_name`.
-- 2) Desde `inquiries`: ventana conservadora de ±30 s con coincidencia única 1-a-1
--    (una sola consulta candidata para el cliente y un solo cliente para esa consulta).
-- 3) Desde `audit_events` (`entity_type = 'customer'`): solo si `created_by IS NULL` y existe un único evento
--    de creación para ese cliente.
-- 4) Resuelve `created_by_name` desde `employees` únicamente cuando `created_by` queda definido y existe empleado;
--    si no existe empleado o no tiene nombre, deja `created_by_name` en NULL sin inventarlo.
-- 5) Aditiva e idempotente: ejecutarla dos veces no cambia nada en la segunda ejecución.

-- Paso 1: clientes con `created_by IS NULL` y coincidencia única (1-a-1) en `inquiries` dentro de ±30 s.
WITH "window_pairs" AS (
  SELECT
    c."id" AS "customer_id",
    c."organization_id",
    c."operating_company_id",
    i."id" AS "inquiry_id",
    NULLIF(BTRIM(i."created_by"), '') AS "actor_uid",
    i."created_at" AS "inquiry_created_at"
  FROM "customers" c
  INNER JOIN "inquiries" i
    ON i."customer_id" = c."id"
    AND i."operating_company_id" = c."operating_company_id"
    AND i."organization_id" = c."organization_id"
  WHERE c."created_by" IS NULL
    AND i."customer_id" IS NOT NULL
    AND ABS(EXTRACT(EPOCH FROM (i."created_at" - c."created_at"))) <= 30
),
"counted_pairs" AS (
  SELECT
    wp."customer_id",
    wp."organization_id",
    wp."operating_company_id",
    wp."inquiry_id",
    wp."actor_uid",
    wp."inquiry_created_at",
    COUNT(*) OVER (PARTITION BY wp."customer_id", wp."operating_company_id") AS "inquiries_per_customer",
    COUNT(*) OVER (PARTITION BY wp."inquiry_id") AS "customers_per_inquiry"
  FROM "window_pairs" wp
),
"unique_matches" AS (
  SELECT
    cp."customer_id",
    cp."organization_id",
    cp."operating_company_id",
    cp."actor_uid"
  FROM "counted_pairs" cp
  WHERE cp."inquiries_per_customer" = 1
    AND cp."customers_per_inquiry" = 1
    AND cp."actor_uid" IS NOT NULL
    AND LOWER(cp."actor_uid") NOT IN ('system', 'sistema')
)
UPDATE "customers" c
SET
  "created_by" = um."actor_uid",
  "created_by_name" = COALESCE(
    c."created_by_name",
    (
      SELECT NULLIF(BTRIM(e."full_name"), '')
      FROM "employees" e
      WHERE e."firebase_uid" = um."actor_uid"
        AND e."organization_id" = um."organization_id"
        AND NULLIF(BTRIM(e."full_name"), '') IS NOT NULL
      ORDER BY
        CASE WHEN e."operating_company_id" = um."operating_company_id" THEN 0 ELSE 1 END ASC,
        e."updated_at" DESC
      LIMIT 1
    )
  )
FROM "unique_matches" um
WHERE c."id" = um."customer_id"
  AND c."operating_company_id" = um."operating_company_id"
  AND c."organization_id" = um."organization_id"
  AND c."created_by" IS NULL;

-- Paso 2: clientes que siguen con `created_by IS NULL` y tienen un único evento de creación en `audit_events`.
WITH "customer_creation_events" AS (
  SELECT
    ae."organization_id",
    ae."entity_id" AS "customer_id",
    NULLIF(BTRIM(ae."actor_user_id"), '') AS "actor_uid",
    COUNT(*) OVER (PARTITION BY ae."organization_id", ae."entity_id") AS "creation_event_count"
  FROM "audit_events" ae
  INNER JOIN "customers" c
    ON c."id" = ae."entity_id"
    AND c."organization_id" = ae."organization_id"
  WHERE c."created_by" IS NULL
    AND ae."entity_type" = 'customer'
    AND UPPER(BTRIM(ae."action")) IN (
      'CUSTOMER_CREATED',
      'CREATED',
      'CREATE',
      'CUSTOMER_REGISTERED',
      'REGISTERED'
    )
),
"unique_audit_matches" AS (
  SELECT
    cce."organization_id",
    cce."customer_id",
    cce."actor_uid"
  FROM "customer_creation_events" cce
  WHERE cce."creation_event_count" = 1
    AND cce."actor_uid" IS NOT NULL
    AND LOWER(cce."actor_uid") NOT IN ('system', 'sistema')
)
UPDATE "customers" c
SET
  "created_by" = uam."actor_uid",
  "created_by_name" = COALESCE(
    c."created_by_name",
    (
      SELECT NULLIF(BTRIM(e."full_name"), '')
      FROM "employees" e
      WHERE e."firebase_uid" = uam."actor_uid"
        AND e."organization_id" = uam."organization_id"
        AND NULLIF(BTRIM(e."full_name"), '') IS NOT NULL
      ORDER BY
        CASE WHEN e."operating_company_id" = c."operating_company_id" THEN 0 ELSE 1 END ASC,
        e."updated_at" DESC
      LIMIT 1
    )
  )
FROM "unique_audit_matches" uam
WHERE c."id" = uam."customer_id"
  AND c."organization_id" = uam."organization_id"
  AND c."created_by" IS NULL;
