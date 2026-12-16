-- Evaluar notaria con resultado THIRD_PATH_ELIGIBLE guarda la evaluacion con approved_by vacio:
-- la aprobacion de Gerencia llega despues (approve-notary-exception). La restriccion original exigia
-- approved_by en ese resultado y provocaba un error 500 al evaluar (modo RENIEC, tercera via).
-- La regla se sigue aplicando en la aplicacion: el alquiler no avanza de NOTARY_EVALUATION hasta que
-- Gerencia aprueba, y depositMultiplierFor / approveNotaryException usan approvedBy.
ALTER TABLE "notary_evaluations" DROP CONSTRAINT IF EXISTS "notary_exception_approval_check";
