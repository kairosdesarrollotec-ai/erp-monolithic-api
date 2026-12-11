-- C3 Ronda 4 (11-dic-2026): backfill conservador e idempotente de `customers.created_by` y `customers.created_by_name`
-- únicamente desde fuentes con evidencia directa vinculada al cliente (sin atribución por suposición de sesiones):
-- 1) Cada UPDATE exige `c."created_by" IS NULL` en el WHERE y usa `COALESCE(c."created_by_name", ...)`
--    para nunca sobrescribir un `created_by` o `created_by_name` ya existente.
-- 2) Orden de confiabilidad (solo evidencia directa):
--    (1) `audit_events` (`entity_type = 'customer'`, evento único de creación)
--    (2) Primera consulta (`inquiries`) del cliente (`created_at ASC`)
--    (3) Primera reserva (`reservations`) del cliente (`created_at ASC`)
--    (4) Primer alquiler (`rentals`) del cliente (`created_at ASC`)
-- 3) Resuelve `created_by_name` desde `employees` (`NULLIF(BTRIM(full_name), '')`) únicamente cuando existe empleado;
--    si no existe empleado, deja `created_by_name` en NULL sin inventar nombres.
-- 4) Si un cliente no tiene evidencia directa (ni auditoría, ni consulta, ni reserva, ni alquiler), queda en NULL («Sin registro»).
-- 5) Aditiva e idempotente: ejecutarla dos veces no modifica nada en la segunda ejecución.

-- Fuente 1: `audit_events` (`entity_type = 'customer'`, evento único de creación).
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

-- Fuente 2: primera consulta (`inquiries`) del cliente en la misma empresa operativa.
WITH "first_inquiry_per_customer" AS (
  SELECT DISTINCT ON (i."customer_id", i."operating_company_id", i."organization_id")
    i."customer_id",
    i."organization_id",
    i."operating_company_id",
    NULLIF(BTRIM(i."created_by"), '') AS "actor_uid"
  FROM "inquiries" i
  INNER JOIN "customers" c
    ON c."id" = i."customer_id"
    AND c."operating_company_id" = i."operating_company_id"
    AND c."organization_id" = i."organization_id"
  WHERE c."created_by" IS NULL
    AND i."customer_id" IS NOT NULL
    AND i."created_by" IS NOT NULL
    AND BTRIM(i."created_by") <> ''
    AND LOWER(BTRIM(i."created_by")) NOT IN ('system', 'sistema')
  ORDER BY i."customer_id", i."operating_company_id", i."organization_id", i."created_at" ASC, i."id" ASC
)
UPDATE "customers" c
SET
  "created_by" = fi."actor_uid",
  "created_by_name" = COALESCE(
    c."created_by_name",
    (
      SELECT NULLIF(BTRIM(e."full_name"), '')
      FROM "employees" e
      WHERE e."firebase_uid" = fi."actor_uid"
        AND e."organization_id" = fi."organization_id"
        AND NULLIF(BTRIM(e."full_name"), '') IS NOT NULL
      ORDER BY
        CASE WHEN e."operating_company_id" = fi."operating_company_id" THEN 0 ELSE 1 END ASC,
        e."updated_at" DESC
      LIMIT 1
    )
  )
FROM "first_inquiry_per_customer" fi
WHERE c."id" = fi."customer_id"
  AND c."operating_company_id" = fi."operating_company_id"
  AND c."organization_id" = fi."organization_id"
  AND c."created_by" IS NULL;

-- Fuente 3: primera reserva (`reservations`) del cliente en la misma empresa operativa.
WITH "first_reservation_per_customer" AS (
  SELECT DISTINCT ON (r."customer_id", r."operating_company_id", r."organization_id")
    r."customer_id",
    r."organization_id",
    r."operating_company_id",
    NULLIF(BTRIM(r."created_by"), '') AS "actor_uid"
  FROM "reservations" r
  INNER JOIN "customers" c
    ON c."id" = r."customer_id"
    AND c."operating_company_id" = r."operating_company_id"
    AND c."organization_id" = r."organization_id"
  WHERE c."created_by" IS NULL
    AND r."created_by" IS NOT NULL
    AND BTRIM(r."created_by") <> ''
    AND LOWER(BTRIM(r."created_by")) NOT IN ('system', 'sistema')
  ORDER BY r."customer_id", r."operating_company_id", r."organization_id", r."created_at" ASC, r."id" ASC
)
UPDATE "customers" c
SET
  "created_by" = fr."actor_uid",
  "created_by_name" = COALESCE(
    c."created_by_name",
    (
      SELECT NULLIF(BTRIM(e."full_name"), '')
      FROM "employees" e
      WHERE e."firebase_uid" = fr."actor_uid"
        AND e."organization_id" = fr."organization_id"
        AND NULLIF(BTRIM(e."full_name"), '') IS NOT NULL
      ORDER BY
        CASE WHEN e."operating_company_id" = fr."operating_company_id" THEN 0 ELSE 1 END ASC,
        e."updated_at" DESC
      LIMIT 1
    )
  )
FROM "first_reservation_per_customer" fr
WHERE c."id" = fr."customer_id"
  AND c."operating_company_id" = fr."operating_company_id"
  AND c."organization_id" = fr."organization_id"
  AND c."created_by" IS NULL;

-- Fuente 4: primer alquiler (`rentals`) del cliente en la misma empresa operativa.
WITH "first_rental_per_customer" AS (
  SELECT DISTINCT ON (rt."customer_id", rt."operating_company_id", rt."organization_id")
    rt."customer_id",
    rt."organization_id",
    rt."operating_company_id",
    NULLIF(BTRIM(rt."created_by"), '') AS "actor_uid"
  FROM "rentals" rt
  INNER JOIN "customers" c
    ON c."id" = rt."customer_id"
    AND c."operating_company_id" = rt."operating_company_id"
    AND c."organization_id" = rt."organization_id"
  WHERE c."created_by" IS NULL
    AND rt."created_by" IS NOT NULL
    AND BTRIM(rt."created_by") <> ''
    AND LOWER(BTRIM(rt."created_by")) NOT IN ('system', 'sistema')
  ORDER BY rt."customer_id", rt."operating_company_id", rt."organization_id", rt."created_at" ASC, rt."id" ASC
)
UPDATE "customers" c
SET
  "created_by" = frt."actor_uid",
  "created_by_name" = COALESCE(
    c."created_by_name",
    (
      SELECT NULLIF(BTRIM(e."full_name"), '')
      FROM "employees" e
      WHERE e."firebase_uid" = frt."actor_uid"
        AND e."organization_id" = frt."organization_id"
        AND NULLIF(BTRIM(e."full_name"), '') IS NOT NULL
      ORDER BY
        CASE WHEN e."operating_company_id" = frt."operating_company_id" THEN 0 ELSE 1 END ASC,
        e."updated_at" DESC
      LIMIT 1
    )
  )
FROM "first_rental_per_customer" frt
WHERE c."id" = frt."customer_id"
  AND c."operating_company_id" = frt."operating_company_id"
  AND c."organization_id" = frt."organization_id"
  AND c."created_by" IS NULL;
