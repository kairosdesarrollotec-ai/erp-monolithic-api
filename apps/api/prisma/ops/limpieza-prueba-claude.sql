-- LIMPIEZA DE DATOS DE PRUEBA EN PRODUCCION (26/11/2026) -- marcador: PRUEBA-CLAUDE
-- Se ejecuta desde el workflow 'Ops - Limpieza de datos de prueba' (workflow_dispatch, ambiente protegido).
-- Uso manual:  psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -v finish=ROLLBACK -f limpieza-prueba-claude.sql
-- PARTE A (solo lectura): muestra que se tocaria. PARTE B: borra dentro de una transaccion que
-- termina segun la variable finish (ROLLBACK = simulacion, COMMIT = borra). Si finish no esta definida, psql falla y NO confirma nada.
-- Se conservan: audit_events (inmutable), idempotency_keys, archivos del bucket (ver nota final).

\set ON_ERROR_STOP on

-- ============ PARTE A: VISTA PREVIA (solo SELECT) ============
\echo '== A1. Cliente de prueba (debe salir 1 fila) =='
SELECT id, full_name, document_number FROM customers
WHERE document_number = '00000001' AND full_name LIKE 'PRUEBA-CLAUDE%';

\echo '== A2. Reserva, alquileres, gasto, categoria y vacante por ID =='
SELECT 'reserva' AS tipo, id::text, status::text FROM reservations WHERE id::text = '4fa285d3-5f32-4719-ae9c-2759e5d832e3'
UNION ALL SELECT 'alquiler', id::text, status::text FROM rentals WHERE id::text IN ('0b915dae-5e03-417a-bf4c-129b4acc5281','7df2c12a-e8a4-472a-9bbd-a496b7a4b160')
UNION ALL SELECT 'gasto', id::text, status::text FROM expenses WHERE id::text = '5778005f-ee69-4f0d-9404-1b8a3a36e34e'
UNION ALL SELECT 'categoria_gasto', id::text, '' FROM expense_categories WHERE id::text = 'f1a49860-7ad9-4cc4-8b82-c4059644b281'
UNION ALL SELECT 'vacante', id::text, code FROM vacancies WHERE id::text = '39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0';

\echo '== A3. TODO lo que cuelga del cliente de prueba (revisa que NO haya registros reales) =='
SELECT 'consultas' AS tabla, count(*) FROM inquiries WHERE customer_id::text IN (SELECT id::text FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%')
UNION ALL SELECT 'reservas', count(*) FROM reservations WHERE customer_id::text IN (SELECT id::text FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%')
UNION ALL SELECT 'alquileres', count(*) FROM rentals WHERE customer_id::text IN (SELECT id::text FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%')
UNION ALL SELECT 'devoluciones (debe ser 0)', count(*) FROM returns WHERE rental_id::text IN (SELECT id::text FROM rentals WHERE customer_id::text IN (SELECT id::text FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%'))
UNION ALL SELECT 'candidatos de la vacante (debe ser 0)', count(*) FROM candidates WHERE vacancy_id::text = '39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0';

-- ============ PARTE B: BORRADO (transaccion) ============
BEGIN;

-- Guardas: aborta si lo encontrado no es exactamente lo esperado.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%';
  IF n <> 1 THEN RAISE EXCEPTION 'Se esperaba 1 cliente PRUEBA-CLAUDE y hay %', n; END IF;
  SELECT count(*) INTO n FROM returns WHERE rental_id::text IN (SELECT id::text FROM rentals WHERE customer_id::text IN (SELECT id::text FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%'));
  IF n <> 0 THEN RAISE EXCEPTION 'Hay % devoluciones del cliente de prueba; revisar antes de borrar', n; END IF;
  SELECT count(*) INTO n FROM candidates WHERE vacancy_id::text = '39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0';
  IF n <> 0 THEN RAISE EXCEPTION 'La vacante de prueba tiene % candidatos', n; END IF;
END $$;

CREATE TEMP TABLE t_cust ON COMMIT DROP AS
  SELECT id::text AS id FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%';
CREATE TEMP TABLE t_inq ON COMMIT DROP AS SELECT id::text AS id FROM inquiries WHERE customer_id::text IN (SELECT id FROM t_cust);
CREATE TEMP TABLE t_res ON COMMIT DROP AS SELECT id::text AS id FROM reservations WHERE customer_id::text IN (SELECT id FROM t_cust);
CREATE TEMP TABLE t_ren ON COMMIT DROP AS SELECT id::text AS id FROM rentals WHERE customer_id::text IN (SELECT id FROM t_cust);

-- Alquileres (deposits, contrato, partes, documentos, notaria y ampliaciones se van en cascada)
DELETE FROM rental_evidence WHERE rental_id::text IN (SELECT id FROM t_ren);
DELETE FROM vehicle_commitments WHERE source_type = 'RENTAL' AND source_id::text IN (SELECT id FROM t_ren);
DELETE FROM dashboard_items WHERE source_id::text IN (SELECT id FROM t_ren);
DELETE FROM rentals WHERE id::text IN (SELECT id FROM t_ren);

-- Reservas (documentos y recordatorio en cascada)
DELETE FROM reservation_acceptances WHERE reservation_id::text IN (SELECT id FROM t_res);
DELETE FROM reservation_resolutions WHERE reservation_id::text IN (SELECT id FROM t_res);
DELETE FROM airport_service_requests WHERE target_id::text IN (SELECT id FROM t_res);
DELETE FROM vehicle_commitments WHERE source_type = 'RESERVATION' AND source_id::text IN (SELECT id FROM t_res);
DELETE FROM dashboard_items WHERE source_id::text IN (SELECT id FROM t_res);
DELETE FROM reservations WHERE id::text IN (SELECT id FROM t_res);

-- Consultas
DELETE FROM interactions WHERE inquiry_id::text IN (SELECT id FROM t_inq);
DELETE FROM quotations WHERE inquiry_id::text IN (SELECT id FROM t_inq);
DELETE FROM dashboard_items WHERE source_id::text IN (SELECT id FROM t_inq);
DELETE FROM inquiries WHERE id::text IN (SELECT id FROM t_inq);

-- Cliente
DELETE FROM customers WHERE id::text IN (SELECT id FROM t_cust);

-- Gasto, categoria y vacante
DELETE FROM expenses WHERE id::text = '5778005f-ee69-4f0d-9404-1b8a3a36e34e';
DELETE FROM expense_categories WHERE id::text = 'f1a49860-7ad9-4cc4-8b82-c4059644b281';
DELETE FROM dashboard_items WHERE source_id::text = '39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0';
DELETE FROM vacancies WHERE id::text = '39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0';

\echo '== RESULTADO: debe salir todo en 0 =='
SELECT (SELECT count(*) FROM customers WHERE document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%') AS clientes,
       (SELECT count(*) FROM reservations WHERE id::text='4fa285d3-5f32-4719-ae9c-2759e5d832e3') AS reservas,
       (SELECT count(*) FROM rentals WHERE id::text IN ('0b915dae-5e03-417a-bf4c-129b4acc5281','7df2c12a-e8a4-472a-9bbd-a496b7a4b160')) AS alquileres,
       (SELECT count(*) FROM expenses WHERE id::text='5778005f-ee69-4f0d-9404-1b8a3a36e34e') AS gastos,
       (SELECT count(*) FROM expense_categories WHERE id::text='f1a49860-7ad9-4cc4-8b82-c4059644b281') AS categorias,
       (SELECT count(*) FROM vacancies WHERE id::text='39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0') AS vacantes;

-- Cierre: ROLLBACK (simulacion) o COMMIT, segun -v finish=...
:finish;

-- NOTA: los archivos de prueba (comprobantes, contrato PDF, fotos de DNI/licencia) siguen en el bucket
-- kairos-vehicle-photos-prd (prefijos expenses/, reservations/, rentals/). Se pueden borrar a mano desde GCS.
-- Las consultas PRUEBA-CLAUDE por marcador de texto (si alguna quedo con otro cliente) no entran aqui: revisarlas con A3.
