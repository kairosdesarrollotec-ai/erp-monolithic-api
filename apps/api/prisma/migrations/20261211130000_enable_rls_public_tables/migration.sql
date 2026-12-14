-- Supabase advisor "RLS Disabled in Public" (rls_disabled_in_public).
-- SDD-KAIROS-TRANSVERSAL 14.4 / BR-ORG-002: RLS como control complementario.
--
-- Habilita RLS SIN politicas en todas las tablas de `public`: deniega todo a los roles que no son duenos
-- ni tienen BYPASSRLS (en Supabase: `anon` y `authenticated`, es decir, PostgREST).
-- NO usa FORCE: el dueno de las tablas sigue sin restriccion (migraciones).
-- NO implementa aislamiento multiempresa por RLS: ese sigue en la capa de aplicacion de la API.
--
-- REQUISITO ANTES DE DESPLEGAR: el rol de DATABASE_URL (API) debe tener BYPASSRLS o ser dueno de las
-- tablas; de lo contrario vera 0 filas. Comprobacion: infra/supabase-rls-preflight.sql
--
-- Toda tabla nueva en `public` debe habilitar RLS en su propia migracion (lo verifica el CI).
-- Rollback (forward-fix): ALTER TABLE "<tabla>" DISABLE ROW LEVEL SECURITY;

BEGIN;

-- ENABLE RLS toma ACCESS EXCLUSIVE: fallar rapido en vez de encolar el trafico de la API.
SET LOCAL lock_timeout = '5s';

ALTER TABLE IF EXISTS "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "airport_service_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "audit_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_contract_sequences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "candidate_interviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "candidate_negotiations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "candidates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_bank_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "company_expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "contract_print_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dashboard_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "deposit_manual_deductions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "deposit_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "document_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_expectation_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_onboardings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_task_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employee_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "employment_terminations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "evidence_deletion_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expense_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "field_trip_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hr_areas" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hr_document_reads" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hr_document_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hr_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "hr_memos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "idempotency_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "immobilization_charges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incident_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incidents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inquiries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "interactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notary_evaluations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_template_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notifications_read_model" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quotations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_charge_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_contracts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_deposit_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_deposits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_extensions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_parties" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rental_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "rentals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_acceptances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_deposit_policy_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_resolutions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservation_vehicle_holds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reservations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "return_damages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "return_evidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "return_pending_charges" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "return_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "return_zone_marks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "returns" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permission_matrix_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_checklist_states" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sync_conflicts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_attendees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_company_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_profiles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vacancies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vacation_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicle_commitments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicle_format_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicle_operational_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicles" ENABLE ROW LEVEL SECURITY;

COMMIT;
