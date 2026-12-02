#!/usr/bin/env bash
set -euo pipefail

export DEBIAN_FRONTEND=noninteractive

# ==============================================================================
# MOVEX Backend - Provisionamiento inicial de VPS Ubuntu 22.04 LTS (sin Docker)
# Uso: sudo bash setup-vps.sh
# Opcional: MOVEX_DB_PASSWORD="<password_segura>" sudo -E bash setup-vps.sh
# ==============================================================================

if [[ "${EUID}" -ne 0 ]]; then
  echo "[ERROR] Este script debe ejecutarse como root (usa: sudo bash setup-vps.sh)." >&2
  exit 1
fi

if [[ ! -r /etc/os-release ]]; then
  echo "[ERROR] No se pudo leer /etc/os-release para validar el sistema operativo." >&2
  exit 1
fi

# shellcheck disable=SC1091
source /etc/os-release

if [[ "${ID:-}" != "ubuntu" ]]; then
  echo "[ERROR] Sistema no soportado: '${ID:-desconocido}'. Se requiere Ubuntu 22.04 LTS (jammy)." >&2
  exit 1
fi

if [[ "${VERSION_CODENAME:-}" != "jammy" ]]; then
  if [[ "${ALLOW_NON_JAMMY:-0}" != "1" ]]; then
    echo "[ERROR] Versión detectada: Ubuntu ${VERSION_ID:-desconocida} (${VERSION_CODENAME:-desconocido})." >&2
    echo "        Este script está diseñado para Ubuntu 22.04 (jammy)." >&2
    echo "        Si deseas continuar bajo tu responsabilidad, ejecuta con ALLOW_NON_JAMMY=1." >&2
    exit 1
  fi
  echo "[AVISO] Ejecutando en Ubuntu ${VERSION_ID:-?} (${VERSION_CODENAME:-?}) con ALLOW_NON_JAMMY=1."
fi

echo "==> [1/9] Actualizando índices APT e instalando paquetes base..."
apt-get update -y
apt-get install -y \
  ca-certificates \
  curl \
  gnupg \
  lsb-release \
  git \
  build-essential \
  ufw \
  fail2ban \
  openssl \
  sudo

echo "==> [2/9] Configurando swap de 2 GB (/swapfile) y vm.swappiness=10..."
if ! swapon --show | grep -q '/swapfile'; then
  if [[ ! -f /swapfile ]]; then
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048 status=progress
  fi
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
fi

if ! grep -qE '^/swapfile[[:space:]]' /etc/fstab; then
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

cat > /etc/sysctl.d/99-movex-swap.conf <<'EOF'
vm.swappiness=10
vm.vfs_cache_pressure=50
EOF
sysctl -p /etc/sysctl.d/99-movex-swap.conf >/dev/null

echo "==> [3/9] Creando usuario 'movex' y directorios de aplicación y uploads..."
if ! id -u movex >/dev/null 2>&1; then
  useradd -m -s /bin/bash movex
fi

mkdir -p /var/www/movex-backend /var/lib/movex/uploads /home/movex/.ssh
chown -R movex:movex /var/www/movex-backend /var/lib/movex /home/movex/.ssh
chmod 700 /home/movex/.ssh
# 755 en /var/lib/movex y /var/lib/movex/uploads permite que Nginx (www-data) lea archivos estáticos
chmod 755 /var/lib/movex /var/lib/movex/uploads

echo "==> [4/9] Configurando firewall UFW (permitir 22, 80, 443; bloquear 3000 y 5432)..."
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw deny 3000/tcp
ufw deny 5432/tcp
ufw --force enable
ufw status verbose

echo "==> [5/9] Configurando Fail2ban para protección SSH..."
cat > /etc/fail2ban/jail.d/movex-sshd.local <<'EOF'
[sshd]
enabled = true
port = ssh
logpath = %(sshd_log)s
backend = auto
maxretry = 5
findtime = 10m
bantime = 1h
EOF
systemctl enable fail2ban
systemctl restart fail2ban

echo "==> [6/9] Instalando Node.js 20 LTS..."
INSTALL_NODE=1
if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
  if [[ "${NODE_MAJOR}" == "20" ]]; then
    INSTALL_NODE=0
    echo "    Node.js $(node -v) ya instalado."
  fi
fi

if [[ "${INSTALL_NODE}" -eq 1 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi
echo "    Node: $(node -v) | npm: $(npm -v)"

echo "==> [7/9] Instalando PM2, pm2-logrotate y arranque systemd para 'movex'..."
npm install -g pm2

sudo -u movex -H bash -lc '
  set -euo pipefail
  pm2 install pm2-logrotate || true
  pm2 set pm2-logrotate:max_size 20M
  pm2 set pm2-logrotate:retain 7
  pm2 set pm2-logrotate:compress true
  pm2 set pm2-logrotate:rotateInterval "0 0 * * *"
'

env PATH="$PATH:/usr/bin:/usr/local/bin" pm2 startup systemd -u movex --hp /home/movex >/dev/null
systemctl enable pm2-movex >/dev/null 2>&1 || true

echo "==> [8/9] Instalando y afinando PostgreSQL 16 (repositorio oficial PGDG para ${VERSION_CODENAME})..."
install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /etc/apt/keyrings/postgresql.asc
echo "deb [signed-by=/etc/apt/keyrings/postgresql.asc] https://apt.postgresql.org/pub/repos/apt ${VERSION_CODENAME}-pgdg main" > /etc/apt/sources.list.d/pgdg.list
apt-get update -y
apt-get install -y postgresql-16 postgresql-client-16

install -d -m 0755 /etc/postgresql/16/main/conf.d
cat > /etc/postgresql/16/main/conf.d/99-movex-tuning.conf <<'EOF'
# Afinado MOVEX para VPS de 2 GB RAM (acceso únicamente local)
listen_addresses = 'localhost'
max_connections = 50
shared_buffers = 256MB
effective_cache_size = 768MB
maintenance_work_mem = 64MB
work_mem = 4MB
wal_buffers = 8MB
checkpoint_completion_target = 0.9
random_page_cost = 1.1
effective_io_concurrency = 200
EOF

systemctl enable postgresql
systemctl restart postgresql

run_psql() {
  (cd /tmp && sudo -u postgres psql "$@")
}

ROLE_EXISTS="$(run_psql -tAc "SELECT 1 FROM pg_roles WHERE rolname='movex'")"
DB_PASS_REPORT=""

if [[ "${ROLE_EXISTS}" != "1" ]]; then
  if [[ -n "${MOVEX_DB_PASSWORD:-}" ]]; then
    DB_PASS="${MOVEX_DB_PASSWORD}"
  else
    DB_PASS="$(openssl rand -hex 24)"
  fi
  run_psql -v ON_ERROR_STOP=1 -v db_pass="${DB_PASS}" <<'EOSQL'
CREATE ROLE movex WITH LOGIN PASSWORD :'db_pass';
EOSQL
  DB_PASS_REPORT="${DB_PASS}"
else
  echo "    El rol 'movex' ya existe en PostgreSQL."
  if [[ -n "${MOVEX_DB_PASSWORD:-}" ]]; then
    run_psql -v ON_ERROR_STOP=1 -v db_pass="${MOVEX_DB_PASSWORD}" <<'EOSQL'
ALTER ROLE movex WITH LOGIN PASSWORD :'db_pass';
EOSQL
    DB_PASS_REPORT="${MOVEX_DB_PASSWORD}"
    echo "    Contraseña del rol 'movex' actualizada desde MOVEX_DB_PASSWORD."
  else
    echo "    Se conserva la contraseña actual del rol 'movex' (puedes pasar MOVEX_DB_PASSWORD para actualizarla)."
  fi
fi

DB_EXISTS="$(run_psql -tAc "SELECT 1 FROM pg_database WHERE datname='movex'")"
if [[ "${DB_EXISTS}" != "1" ]]; then
  run_psql -v ON_ERROR_STOP=1 -c "CREATE DATABASE movex OWNER movex;"
fi
run_psql -v ON_ERROR_STOP=1 -d movex -c "GRANT ALL ON SCHEMA public TO movex;" >/dev/null

echo "==> [9/9] Instalando y habilitando Nginx (HTTP puerto 80 listo para usar por IP)..."
apt-get install -y nginx
rm -f /etc/nginx/sites-enabled/default
systemctl enable nginx
systemctl restart nginx

echo ""
echo "=============================================================================="
echo " Provisionamiento inicial de MOVEX VPS completado."
echo "=============================================================================="
echo " - Usuario del sistema : movex"
echo " - Directorio backend  : /var/www/movex-backend"
echo " - Directorio uploads  : /var/lib/movex/uploads"
echo " - Node.js             : $(node -v)"
echo " - PostgreSQL          : 16 (escuchando solo en localhost:5432)"
echo " - Nginx               : habilitado (puerto 80; sin Certbot requerido ahora)"
if [[ -n "${DB_PASS_REPORT}" ]]; then
  echo ""
  echo " IMPORTANTE — Guarda esta cadena DATABASE_URL para tu archivo .env:"
  echo " DATABASE_URL=\"postgresql://movex:${DB_PASS_REPORT}@127.0.0.1:5432/movex?schema=public\""
fi
echo "=============================================================================="
