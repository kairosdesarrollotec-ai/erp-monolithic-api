-- Dev: concede a Gerencia ADMIN.CHANGE_USER_ROLE y RETURN.REVIEW_DEPOSIT_RELEASE en la version vigente de la matriz (capa organizacion).
-- Idempotente: inserta las filas que faltan y pasa a permitido las que existan como denegadas. No cambia el numero de version.
BEGIN;

INSERT INTO role_permission_matrix_versions (id, organization_id, version, role_id, company_id, branch_id, action, allowed, created_by, created_at)
SELECT gen_random_uuid(), m.organization_id, m.max_version, r.id, NULL, NULL, a.action, true, 'dev:activar-permisos-ola1', NOW()
FROM (
  SELECT organization_id, MAX(version) AS max_version
  FROM role_permission_matrix_versions
  WHERE company_id IS NULL AND branch_id IS NULL
  GROUP BY organization_id
) m
JOIN roles r ON r.organization_id = m.organization_id AND r.key = 'GERENCIA'
CROSS JOIN (VALUES ('ADMIN.CHANGE_USER_ROLE'), ('RETURN.REVIEW_DEPOSIT_RELEASE')) AS a(action)
ON CONFLICT (organization_id, version, role_id, action) DO UPDATE SET allowed = true;

COMMIT;

SELECT r.key, v.version, v.action, v.allowed
FROM role_permission_matrix_versions v
JOIN roles r ON r.id = v.role_id
WHERE v.action IN ('ADMIN.CHANGE_USER_ROLE', 'RETURN.REVIEW_DEPOSIT_RELEASE')
ORDER BY r.key, v.action;
