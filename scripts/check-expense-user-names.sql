-- =============================================================================
-- scripts/check-expense-user-names.sql
-- Consulta de solo lectura que reporta la cantidad de gastos sin nombre resuelto
-- en created_by_name, updated_by_name y voided_by_name.
-- =============================================================================

SELECT
  COUNT(*) AS total_expenses,
  COUNT(*) FILTER (WHERE created_by_name IS NOT NULL AND TRIM(created_by_name) <> '') AS with_created_by_name,
  COUNT(*) FILTER (WHERE created_by_name IS NULL OR TRIM(created_by_name) = '') AS pending_created_by_name,
  COUNT(*) FILTER (WHERE updated_by_name IS NOT NULL AND TRIM(updated_by_name) <> '') AS with_updated_by_name,
  COUNT(*) FILTER (WHERE updated_by_name IS NULL OR TRIM(updated_by_name) = '') AS pending_updated_by_name,
  COUNT(*) FILTER (WHERE voided_by IS NOT NULL) AS total_voided_expenses,
  COUNT(*) FILTER (WHERE voided_by IS NOT NULL AND (voided_by_name IS NULL OR TRIM(voided_by_name) = '')) AS pending_voided_by_name
FROM expenses;
