-- Limpieza de datos de QA (solo LOCAL, base kairos_dev). Idempotente: se puede correr varias veces.
-- Alcance: devolucion de la placa DEM-102 (evidencias duplicadas, descuento de prueba LIMPIEZA y su revision).
-- No toca clientes, fichas ni vehiculos (eso lo hace: npm run cleanup:qa -- --apply).

\echo '== VISTA PREVIA =='

\echo 'Devoluciones de la placa DEM-102:'
SELECT rt.id AS return_id, v.plate
FROM returns rt
JOIN vehicles v ON v.id = rt.vehicle_id
WHERE v.plate = 'DEM-102';

\echo 'Evidencias por tipo (se conserva la mas antigua por devolucion, tipo y zona):'
SELECT e.type, count(*) AS total
FROM return_evidence e
JOIN returns rt ON rt.id = e.return_id
JOIN vehicles v ON v.id = rt.vehicle_id
WHERE v.plate = 'DEM-102'
GROUP BY e.type;

\echo 'Descuentos manuales de prueba (LIMPIEZA):'
SELECT d.id, d.type, d.amount, d.reason
FROM deposit_manual_deductions d
JOIN returns rt ON rt.id = d.return_id
JOIN vehicles v ON v.id = rt.vehicle_id
WHERE v.plate = 'DEM-102' AND d.type = 'LIMPIEZA';

BEGIN;

DELETE FROM return_evidence e
USING (
  SELECT e2.id,
         row_number() OVER (PARTITION BY e2.return_id, e2.type, e2.zone ORDER BY e2.uploaded_at, e2.id) AS rn
  FROM return_evidence e2
  JOIN returns rt ON rt.id = e2.return_id
  JOIN vehicles v ON v.id = rt.vehicle_id
  WHERE v.plate = 'DEM-102'
) dup
WHERE e.id = dup.id AND dup.rn > 1;

DELETE FROM deposit_manual_deductions d
USING returns rt, vehicles v
WHERE rt.id = d.return_id
  AND v.id = rt.vehicle_id
  AND v.plate = 'DEM-102'
  AND d.type = 'LIMPIEZA';

DELETE FROM deposit_reviews r
USING returns rt, vehicles v
WHERE rt.id = r.return_id
  AND v.id = rt.vehicle_id
  AND v.plate = 'DEM-102';

\echo '== RESULTADO =='
SELECT e.type, count(*) AS evidencias_restantes
FROM return_evidence e
JOIN returns rt ON rt.id = e.return_id
JOIN vehicles v ON v.id = rt.vehicle_id
WHERE v.plate = 'DEM-102'
GROUP BY e.type;

COMMIT;
