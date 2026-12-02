#!/usr/bin/env bash
set -euo pipefail

# ==============================================================================
# MOVEX Backend - Script de despliegue y actualización en VPS
# Uso (como usuario movex): bash deploy/deploy.sh
# ==============================================================================

APP_DIR="${APP_DIR:-/var/www/movex-backend}"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:3000/api/health}"
ECOSYSTEM_FILE="${ECOSYSTEM_FILE:-deploy/ecosystem.config.cjs}"
MAX_RETRIES="${MAX_RETRIES:-15}"
RETRY_DELAY="${RETRY_DELAY:-2}"

if [[ "${EUID}" -eq 0 && "${ALLOW_ROOT:-0}" != "1" ]]; then
  echo "[ERROR] No ejecutes deploy.sh como root; usa el usuario 'movex' (o ALLOW_ROOT=1 si es intencional)." >&2
  exit 1
fi

if [[ ! -d "${APP_DIR}" ]]; then
  echo "[ERROR] No existe el directorio de aplicación: ${APP_DIR}" >&2
  exit 1
fi

cd "${APP_DIR}"

if [[ ! -f ".env" ]]; then
  echo "[ERROR] Falta el archivo ${APP_DIR}/.env. Créalo a partir de .env.example antes de desplegar." >&2
  exit 1
fi

echo "==> [1/7] Actualizando repositorio (git pull --ff-only)..."
git pull --ff-only

echo "==> [2/7] Instalando dependencias exactas (npm ci --include=dev)..."
npm ci --include=dev

echo "==> [3/7] Generando cliente Prisma..."
npx prisma generate

echo "==> [4/7] Aplicando migraciones de Prisma en producción..."
npx prisma migrate deploy

echo "==> [5/7] Compilando TypeScript (npm run build)..."
npm run build

if [[ ! -f "dist/src/index.js" ]]; then
  echo "[ERROR] No se generó dist/src/index.js tras npm run build." >&2
  exit 1
fi

echo "==> [6/7] Iniciando/recargando proceso PM2..."
pm2 startOrReload "${ECOSYSTEM_FILE}" --update-env
pm2 save

echo "==> [7/7] Verificando salud en ${HEALTH_URL}..."
for attempt in $(seq 1 "${MAX_RETRIES}"); do
  if response="$(curl -fsS --max-time 5 "${HEALTH_URL}" 2>/dev/null)" && echo "${response}" | grep -Eq '"status"[[:space:]]*:[[:space:]]*"UP"'; then
    echo "[OK] Backend saludable (intento ${attempt}/${MAX_RETRIES}): ${response}"
    exit 0
  fi
  echo "    Esperando arranque de MOVEX (${attempt}/${MAX_RETRIES})..."
  sleep "${RETRY_DELAY}"
done

echo "[ERROR] El endpoint ${HEALTH_URL} no respondió UP después de ${MAX_RETRIES} intentos." >&2
pm2 status || true
pm2 logs movex-backend --lines 30 --nostream || true
exit 1
