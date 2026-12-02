#!/usr/bin/env bash
# Script de humo post-despliegue para Ola 2 (API-1).
# Lee toda la configuración desde variables de entorno (sin tokens ni URLs fijas).
#
# Variables obligatorias:
#   API_BASE_URL   URL base del API desplegado (ej. https://api-dev.ejemplo.com)
#   ID_TOKEN       Firebase ID token válido (Bearer)
#   COMPANY_ID     UUID de la empresa operativa
#   BRANCH_ID      UUID de la sede
#   RENTAL_ID      UUID del alquiler a verificar
#   VEHICLE_ID     UUID del vehículo a verificar (RIO)
#
# Uso:
#   API_BASE_URL=... ID_TOKEN=... COMPANY_ID=... BRANCH_ID=... RENTAL_ID=... VEHICLE_ID=... \
#     ./scripts/smoke/ola2-develop-smoke.sh

set -euo pipefail

REQUIRED_VARS=(API_BASE_URL ID_TOKEN COMPANY_ID BRANCH_ID RENTAL_ID VEHICLE_ID)
MISSING=()
for var in "${REQUIRED_VARS[@]}"; do
  if [[ -z "${!var:-}" ]]; then
    MISSING+=("$var")
  fi
done

if (( ${#MISSING[@]} > 0 )); then
  echo "FAIL: Faltan variables de entorno obligatorias: ${MISSING[*]}" >&2
  echo "Uso: API_BASE_URL=... ID_TOKEN=... COMPANY_ID=... BRANCH_ID=... RENTAL_ID=... VEHICLE_ID=... $0" >&2
  exit 2
fi

BASE_URL="${API_BASE_URL%/}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

FAILURES=0

pass() {
  echo "PASS: $1"
}

fail() {
  echo "FAIL: $1" >&2
  FAILURES=$((FAILURES + 1))
}

# ------------------------------------------------------------------------------
# 1) GET /rentals/{id}/file
#    - Ningún valor en el JSON empieza con gs://
#    - Todos los enlaces de documentos presentes son https firmados
#    - Incluye rentPayment, notaryBiometricStatus y los tres conteos
# ------------------------------------------------------------------------------
FILE_BODY="$TMP_DIR/file.json"
FILE_STATUS="$(
  curl -sS -o "$FILE_BODY" -w "%{http_code}" \
    -H "Authorization: Bearer ${ID_TOKEN}" \
    -H "Accept: application/json" \
    "${BASE_URL}/rentals/${RENTAL_ID}/file?companyId=${COMPANY_ID}&branchId=${BRANCH_ID}"
)"

if [[ "$FILE_STATUS" != "200" ]]; then
  fail "GET /rentals/${RENTAL_ID}/file -> HTTP ${FILE_STATUS} (se esperaba 200)"
else
  if CHECK1_OUT="$(node -e '
    const fs = require("fs");
    const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const errors = [];

    const gsPaths = [];
    const badUrls = [];
    const signedUrlPattern = /^https:\/\/.+(X-Goog-Signature=|GoogleAccessId=|Signature=|token=)/i;

    function walk(val, path) {
      if (typeof val === "string") {
        if (val.startsWith("gs://")) {
          gsPaths.push(`${path}=${val.slice(0, 32)}...`);
        }
        const key = path.split(".").pop() || "";
        if (/(^url$|Url$)/.test(key) && val.trim().length > 0) {
          if (!signedUrlPattern.test(val)) {
            badUrls.push(`${path} no es URL https firmada`);
          }
        }
        return;
      }
      if (Array.isArray(val)) {
        val.forEach((item, idx) => walk(item, `${path}[${idx}]`));
        return;
      }
      if (val && typeof val === "object") {
        for (const [k, v] of Object.entries(val)) {
          walk(v, path ? `${path}.${k}` : k);
        }
      }
    }
    walk(data, "");

    if (gsPaths.length > 0) {
      errors.push(`Se encontraron enlaces gs:// crudos: ${gsPaths.join(", ")}`);
    }
    if (badUrls.length > 0) {
      errors.push(`Enlaces de documentos no firmados: ${badUrls.join(", ")}`);
    }
    if (!("rentPayment" in data)) {
      errors.push("Falta campo rentPayment");
    }
    const validBiometric = new Set(["NOT_APPLICABLE", "PENDING", "CONFORME", "NO_CONFORME"]);
    if (!validBiometric.has(data.notaryBiometricStatus)) {
      errors.push(`notaryBiometricStatus inválido: ${String(data.notaryBiometricStatus)}`);
    }
    if (typeof data.checklistPhotoCount !== "number") {
      errors.push("Falta checklistPhotoCount numérico");
    }
    if (typeof data.checklistVideoCount !== "number") {
      errors.push("Falta checklistVideoCount numérico");
    }
    if (!data.otherEvidenceCount || typeof data.otherEvidenceCount !== "object" || Array.isArray(data.otherEvidenceCount)) {
      errors.push("Falta otherEvidenceCount objeto");
    }

    if (errors.length > 0) {
      console.error(errors.join(" | "));
      process.exit(1);
    }
    console.log(
      `HTTP 200, sin gs://, enlaces https firmados, notaryBiometricStatus=${data.notaryBiometricStatus}, ` +
      `fotos=${data.checklistPhotoCount}, videos=${data.checklistVideoCount}, otros=${JSON.stringify(data.otherEvidenceCount)}`
    );
  ' "$FILE_BODY" 2>&1)"; then
    pass "GET /rentals/${RENTAL_ID}/file -> ${CHECK1_OUT}"
  else
    fail "GET /rentals/${RENTAL_ID}/file -> ${CHECK1_OUT}"
  fi
fi

# ------------------------------------------------------------------------------
# 2) GET /rentals/{id}/contract/document
#    - 200 application/pdf (magic bytes %PDF), o
#    - 404 NO_ACTIVE_CONTRACT_TEMPLATE / 409 CONTRACT_VOIDED / 415 CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED
# ------------------------------------------------------------------------------
DOC_HEADERS="$TMP_DIR/doc.headers"
DOC_BODY="$TMP_DIR/doc.bin"
DOC_STATUS="$(
  curl -sS -D "$DOC_HEADERS" -o "$DOC_BODY" -w "%{http_code}" \
    -H "Authorization: Bearer ${ID_TOKEN}" \
    "${BASE_URL}/rentals/${RENTAL_ID}/contract/document?companyId=${COMPANY_ID}&branchId=${BRANCH_ID}"
)"

if [[ "$DOC_STATUS" == "200" ]]; then
  if CHECK2_OUT="$(node -e '
    const fs = require("fs");
    const headers = fs.readFileSync(process.argv[1], "utf8");
    const buf = fs.readFileSync(process.argv[2]);
    const ctLine = headers.split(/\r?\n/).find((l) => /^content-type:/i.test(l)) || "";
    const isPdfCt = /application\/pdf/i.test(ctLine);
    const hasPdfMagic = buf.subarray(0, 4).toString("ascii") === "%PDF";
    if (!isPdfCt || !hasPdfMagic) {
      console.error(`Content-Type="${ctLine.trim()}", bytes=${buf.length}, magic="${buf.subarray(0, 4).toString("ascii")}"`);
      process.exit(1);
    }
    console.log(`HTTP 200 application/pdf (${buf.length} bytes)`);
  ' "$DOC_HEADERS" "$DOC_BODY" 2>&1)"; then
    pass "GET /rentals/${RENTAL_ID}/contract/document -> ${CHECK2_OUT}"
  else
    fail "GET /rentals/${RENTAL_ID}/contract/document -> ${CHECK2_OUT}"
  fi
elif [[ "$DOC_STATUS" == "404" || "$DOC_STATUS" == "409" || "$DOC_STATUS" == "415" ]]; then
  if CHECK2_OUT="$(node -e '
    const fs = require("fs");
    const status = process.argv[1];
    const body = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
    const expected = {
      "404": "NO_ACTIVE_CONTRACT_TEMPLATE",
      "409": "CONTRACT_VOIDED",
      "415": "CONTRACT_TEMPLATE_FORMAT_UNSUPPORTED",
    }[status];
    if (body.code !== expected) {
      console.error(`HTTP ${status} con code=${String(body.code)} (se esperaba ${expected})`);
      process.exit(1);
    }
    console.log(`HTTP ${status} con código estable ${body.code}`);
  ' "$DOC_STATUS" "$DOC_BODY" 2>&1)"; then
    pass "GET /rentals/${RENTAL_ID}/contract/document -> ${CHECK2_OUT}"
  else
    fail "GET /rentals/${RENTAL_ID}/contract/document -> ${CHECK2_OUT}"
  fi
else
  fail "GET /rentals/${RENTAL_ID}/contract/document -> HTTP ${DOC_STATUS} inesperado"
fi

# ------------------------------------------------------------------------------
# 3) GET /fleet/vehicles/{id}/rio
#    - 200 con forma { items, hasMore, nextCursorPerformedAt, nextCursorId }
# ------------------------------------------------------------------------------
RIO_BODY="$TMP_DIR/rio.json"
RIO_STATUS="$(
  curl -sS -o "$RIO_BODY" -w "%{http_code}" \
    -H "Authorization: Bearer ${ID_TOKEN}" \
    -H "Accept: application/json" \
    "${BASE_URL}/fleet/vehicles/${VEHICLE_ID}/rio?companyId=${COMPANY_ID}&branchId=${BRANCH_ID}"
)"

if [[ "$RIO_STATUS" != "200" ]]; then
  fail "GET /fleet/vehicles/${VEHICLE_ID}/rio -> HTTP ${RIO_STATUS} (se esperaba 200)"
else
  if CHECK3_OUT="$(node -e '
    const fs = require("fs");
    const data = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const errors = [];
    if (!Array.isArray(data.items)) errors.push("items no es arreglo");
    if (typeof data.hasMore !== "boolean") errors.push("hasMore no es booleano");
    if (!("nextCursorPerformedAt" in data) || (data.nextCursorPerformedAt !== null && typeof data.nextCursorPerformedAt !== "string")) {
      errors.push("nextCursorPerformedAt ausente o tipo inválido");
    }
    if (!("nextCursorId" in data) || (data.nextCursorId !== null && typeof data.nextCursorId !== "string")) {
      errors.push("nextCursorId ausente o tipo inválido");
    }
    if (errors.length > 0) {
      console.error(errors.join(" | "));
      process.exit(1);
    }
    console.log(`HTTP 200, items=${data.items.length}, hasMore=${data.hasMore}`);
  ' "$RIO_BODY" 2>&1)"; then
    pass "GET /fleet/vehicles/${VEHICLE_ID}/rio -> ${CHECK3_OUT}"
  else
    fail "GET /fleet/vehicles/${VEHICLE_ID}/rio -> ${CHECK3_OUT}"
  fi
fi

if (( FAILURES > 0 )); then
  echo "Resumen smoke Ola 2: ${FAILURES} chequeo(s) fallido(s)." >&2
  exit 1
fi

echo "Resumen smoke Ola 2: todos los chequeos pasaron."
exit 0
