-- Solo lectura. Ejecutar en el SQL Editor de Supabase de CADA ambiente ANTES de desplegar la migracion
-- 20261211130000_enable_rls_public_tables. Reemplazar API_ROLE por el usuario de DATABASE_URL
-- (en el pooler, la parte anterior al punto: `postgres.<ref>` => `postgres`).

-- 1. La API es segura si bypassa_rls = true, o si tablas_ajenas = 0.
SELECT r.rolname,
       r.rolsuper OR r.rolbypassrls AS bypassa_rls,
       count(*) FILTER (WHERE NOT pg_has_role(r.oid, c.relowner, 'USAGE')) AS tablas_ajenas
FROM pg_roles r
CROSS JOIN pg_class c
WHERE r.rolname = 'API_ROLE'
  AND c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
GROUP BY r.oid, r.rolname, r.rolsuper, r.rolbypassrls;

-- 2. El rol de DIRECT_URL (migraciones) debe poder alterar todas: cada dueno listado debe ser ese rol
--    o uno del que sea miembro con herencia. Tambien muestra tablas que no estan en la migracion.
SELECT pg_get_userbyid(relowner) AS dueno, count(*) AS tablas, array_agg(relname ORDER BY relname) AS lista
FROM pg_class
WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
GROUP BY relowner;
