-- Limpieza de datos de prueba (11-dic-2026). La ejecuta el workflow "Ops - Limpieza de datos de prueba".
-- psql la corre con -v finish=ROLLBACK (simulacion, por defecto) o -v finish=COMMIT (borra).
-- Se conservan: audit_events, idempotency_keys y los archivos del bucket.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  v_vacante constant text := '39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0';
  v_gasto constant text := '5778005f-ee69-4f0d-9404-1b8a3a36e34e';
  v_categoria constant text := 'f1a49860-7ad9-4cc4-8b82-c4059644b281';
  cli text[]; inq text[]; res text[]; ren text[];
  n int; n_cli int; n_inq int; n_res int; n_ren int; n_gas int; n_cat int; n_vac int;
  resumen text;
BEGIN
  SELECT count(*) INTO n FROM customers WHERE document_number = '00000001' AND full_name LIKE 'PRUEBA-CLAUDE%';
  IF n > 1 THEN RAISE EXCEPTION 'Hay % clientes PRUEBA-CLAUDE; se esperaba 1', n; END IF;
  SELECT count(*) INTO n FROM customers WHERE document_number = '99999999' AND full_name = 'Prueba 01';
  IF n > 1 THEN RAISE EXCEPTION 'Hay % clientes Prueba 01; se esperaba 1', n; END IF;

  SELECT coalesce(array_agg(id::text), '{}') INTO cli FROM customers
   WHERE (document_number = '00000001' AND full_name LIKE 'PRUEBA-CLAUDE%')
      OR (document_number = '99999999' AND full_name = 'Prueba 01');
  SELECT coalesce(array_agg(id::text), '{}') INTO inq FROM inquiries WHERE customer_id::text = ANY(cli);
  SELECT coalesce(array_agg(id::text), '{}') INTO res FROM reservations WHERE customer_id::text = ANY(cli);
  SELECT coalesce(array_agg(id::text), '{}') INTO ren FROM rentals WHERE customer_id::text = ANY(cli);

  SELECT count(*) INTO n FROM returns WHERE rental_id::text = ANY(ren) OR customer_id::text = ANY(cli);
  IF n > 0 THEN RAISE EXCEPTION 'Hay % devoluciones de clientes de prueba; revisar antes', n; END IF;
  SELECT count(*) INTO n FROM incidents WHERE rental_id::text = ANY(ren);
  IF n > 0 THEN RAISE EXCEPTION 'Hay % incidencias de alquileres de prueba; revisar antes', n; END IF;
  SELECT count(*) INTO n FROM rental_parties WHERE customer_id::text = ANY(cli) AND NOT (rental_id::text = ANY(ren));
  IF n > 0 THEN RAISE EXCEPTION 'Un cliente de prueba figura en % alquileres de otro cliente; revisar antes', n; END IF;
  SELECT count(*) INTO n FROM candidates WHERE vacancy_id::text = v_vacante;
  IF n > 0 THEN RAISE EXCEPTION 'La vacante de prueba tiene % candidatos; revisar antes', n; END IF;

  DELETE FROM rental_evidence WHERE rental_id::text = ANY(ren);
  DELETE FROM vehicle_commitments WHERE source_type::text = 'RENTAL' AND source_id::text = ANY(ren);
  DELETE FROM dashboard_items WHERE source_id::text = ANY(ren || res || inq || ARRAY[v_vacante]);
  DELETE FROM rentals WHERE id::text = ANY(ren);
  GET DIAGNOSTICS n_ren = ROW_COUNT;

  DELETE FROM reservation_acceptances WHERE reservation_id::text = ANY(res);
  DELETE FROM reservation_resolutions WHERE reservation_id::text = ANY(res);
  DELETE FROM airport_service_requests WHERE target_id::text = ANY(res || ren);
  DELETE FROM vehicle_commitments WHERE source_type::text = 'RESERVATION' AND source_id::text = ANY(res);
  DELETE FROM reservations WHERE id::text = ANY(res);
  GET DIAGNOSTICS n_res = ROW_COUNT;

  DELETE FROM interactions WHERE inquiry_id::text = ANY(inq);
  DELETE FROM quotations WHERE inquiry_id::text = ANY(inq);
  DELETE FROM inquiries WHERE id::text = ANY(inq);
  GET DIAGNOSTICS n_inq = ROW_COUNT;

  DELETE FROM customers WHERE id::text = ANY(cli);
  GET DIAGNOSTICS n_cli = ROW_COUNT;

  DELETE FROM expenses WHERE id::text = v_gasto;
  GET DIAGNOSTICS n_gas = ROW_COUNT;
  DELETE FROM expense_categories WHERE id::text = v_categoria;
  GET DIAGNOSTICS n_cat = ROW_COUNT;
  DELETE FROM vacancies WHERE id::text = v_vacante;
  GET DIAGNOSTICS n_vac = ROW_COUNT;

  resumen := format('clientes=%s consultas=%s reservas=%s alquileres=%s gastos=%s categorias=%s vacantes=%s',
                    n_cli, n_inq, n_res, n_ren, n_gas, n_cat, n_vac);
  RAISE NOTICE 'Filas afectadas: %', resumen;
END $$;

\echo Cierre de la transaccion: :finish
:finish;

\echo == Quedan en la base (tras COMMIT todo debe salir en 0) ==
SELECT (SELECT count(*) FROM customers WHERE (document_number='00000001' AND full_name LIKE 'PRUEBA-CLAUDE%') OR (document_number='99999999' AND full_name='Prueba 01')) AS clientes_prueba,
       (SELECT count(*) FROM expenses WHERE id::text='5778005f-ee69-4f0d-9404-1b8a3a36e34e') AS gastos,
       (SELECT count(*) FROM expense_categories WHERE id::text='f1a49860-7ad9-4cc4-8b82-c4059644b281') AS categorias,
       (SELECT count(*) FROM vacancies WHERE id::text='39d093c5-4c8d-41af-91d6-a6fc6ac8e9f0') AS vacantes;
