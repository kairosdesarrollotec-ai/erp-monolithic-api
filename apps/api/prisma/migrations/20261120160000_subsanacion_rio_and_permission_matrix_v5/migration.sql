-- Migration: 20261120160000_subsanacion_rio_and_permission_matrix_v5
-- 1. Nuevas columnas en vehicle_operational_records para subsanación de observaciones de Formato 05 (RIO)
ALTER TABLE "vehicle_operational_records"
  ADD COLUMN IF NOT EXISTS "observation_status" VARCHAR(20) NULL,
  ADD COLUMN IF NOT EXISTS "subsanacion_action" TEXT NULL,
  ADD COLUMN IF NOT EXISTS "subsanated_by" TEXT NULL,
  ADD COLUMN IF NOT EXISTS "subsanated_by_name" TEXT NULL,
  ADD COLUMN IF NOT EXISTS "subsanated_at" TIMESTAMP(3) NULL;

-- 2. Nueva versión de la matriz de permisos (versión 5 = max_version + 1)
-- Copia la versión vigente (max_version) de cada organización.
INSERT INTO "role_permission_matrix_versions" (
  "id", "organization_id", "version", "role_id", "company_id", "branch_id", "action", "allowed", "created_at", "created_by"
)
SELECT
  gen_random_uuid(),
  v."organization_id",
  m.max_version + 1,
  v."role_id",
  v."company_id",
  v."branch_id",
  v."action",
  v."allowed",
  NOW(),
  'system_migration_20261120160000'
FROM role_permission_matrix_versions v
JOIN (
  SELECT organization_id, MAX(version) AS max_version
  FROM role_permission_matrix_versions
  GROUP BY organization_id
) m ON v.organization_id = m.organization_id AND v.version = m.max_version;

-- Otorga FLEET.SUBSANATE_OPERATIONAL_OBSERVATION solo a GERENCIA y PLATFORM_ADMIN en la nueva versión
INSERT INTO "role_permission_matrix_versions" (
  "id", "organization_id", "version", "role_id", "company_id", "branch_id", "action", "allowed", "created_at", "created_by"
)
SELECT
  gen_random_uuid(),
  m.organization_id,
  m.new_version,
  r.id,
  NULL,
  NULL,
  'FLEET.SUBSANATE_OPERATIONAL_OBSERVATION',
  CASE WHEN r.key IN ('GERENCIA', 'PLATFORM_ADMIN') THEN true ELSE false END,
  NOW(),
  'system_migration_20261120160000'
FROM (
  SELECT organization_id, MAX(version) AS new_version
  FROM role_permission_matrix_versions
  WHERE created_by = 'system_migration_20261120160000'
  GROUP BY organization_id
) m
JOIN roles r ON r.organization_id = m.organization_id AND r.key IS NOT NULL
WHERE NOT EXISTS (
  SELECT 1 FROM role_permission_matrix_versions v
  WHERE v.organization_id = m.organization_id
    AND v.version = m.new_version
    AND v.role_id = r.id
    AND v.action IN ('FLEET.SUBSANATE_OPERATIONAL_OBSERVATION', 'SUBSANATE_OPERATIONAL_OBSERVATION')
    AND v.company_id IS NULL
    AND v.branch_id IS NULL
);

-- Rollback:
-- DELETE FROM "role_permission_matrix_versions" WHERE created_by = 'system_migration_20261120160000';
-- ALTER TABLE "vehicle_operational_records"
--   DROP COLUMN IF EXISTS "subsanated_at",
--   DROP COLUMN IF EXISTS "subsanated_by_name",
--   DROP COLUMN IF EXISTS "subsanated_by",
--   DROP COLUMN IF EXISTS "subsanacion_action",
--   DROP COLUMN IF EXISTS "observation_status";
