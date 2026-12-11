# Evidencia — RLS en tablas de `public` (2026-12-11)

**Origen:** advisor de Supabase "RLS Disabled in Public" (`public.return_reminders`).
**Fuentes:** SDD-KAIROS-TRANSVERSAL 14.4 (RLS como defensa en profundidad), BR-ORG-002.
**Hallazgo:** 85 de 85 tablas de `public` sin RLS y 0 políticas (no solo `return_reminders`).
**Cambio:** migración `20261211130000_enable_rls_public_tables` (ENABLE, sin políticas, sin FORCE),
`infra/supabase-rls-preflight.sql` y paso de verificación en el job `database` de CI.

## Verificado en PostgreSQL local (Node 22)
- Copia de datos demo, roles temporales: tras la migración, un rol sin BYPASSRLS y con GRANT ALL ve 0 filas
  (antes 249) y su INSERT es rechazado; el rol con BYPASSRLS y el dueño siguen viendo los datos.
- Base limpia migrada por un rol dueño no superusuario; `test:integration` conectado con un rol
  no dueño con BYPASSRLS: 30 suites / 169 pruebas OK.
- `prisma migrate diff`: sin drift. `kairos_dev`: migración aplicada, 85/85 con RLS.

## No verificado
- Roles y dueños reales de Supabase (ejecutar el preflight por ambiente).
- El paso nuevo de CI y `test/migrations/*.sh` (no hay `psql` en el host).

## Pendiente
- SDD 14.4 pide aislamiento multiempresa por RLS; NO está implementado (no hay políticas ni contexto de
  tenant en la sesión de BD). El aislamiento depende de la capa de aplicación. Requiere diseño aprobado.
