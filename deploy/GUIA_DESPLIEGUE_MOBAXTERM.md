# Guía de Despliegue en VPS Ubuntu 22.04 con MobaXterm — MOVEX Backend

Esta guía cubre paso a paso el despliegue de **MOVEX Backend** en un VPS limpio con **Ubuntu 22.04 LTS** usando **MobaXterm** desde Windows, exponiendo la API inicialmente por **HTTP en el puerto `80` usando la IP del VPS** (sin requerir dominio ni Certbot al inicio) y manteniendo el servicio de Node.js en el puerto interno **`3000`** (`127.0.0.1:3000`).

---

## Arquitectura en el VPS

- **Sistema operativo:** Ubuntu 22.04 LTS (instalación nativa, sin Docker)
- **Proxy inverso:** Nginx escuchando en puerto `80` (por IP del VPS inicialmente; HTTPS/Certbot documentado como paso opcional futuro)
- **Backend API:** Node.js 20 LTS + Express 5 + Prisma 6 ejecutado con PM2 (`1` instancia `fork`) en `127.0.0.1:3000`
- **Base de datos:** PostgreSQL 16 escuchando únicamente en `127.0.0.1:5432` (puerto `5432` cerrado en firewall)
- **Archivos subidos:** `/var/lib/movex/uploads` (servidos directamente por Nginx en `/uploads/` con cabecera `Cross-Origin-Resource-Policy: cross-origin`)
- **Respaldos:** Ejecución diaria desde Windows hacia una carpeta local mediante llave SSH (`deploy/backup-movex-vps.ps1`)

---

## Paso 1 — Subir cambios locales desde Windows a GitHub

Antes de conectarte al VPS, asegúrate de tener tus cambios locales de `D:\projects\MOVEX\backend` confirmados y subidos a tu repositorio Git (por ejemplo `https://github.com/JaRodriguez97/movex-backend`).

En una terminal local en `D:\projects\MOVEX\backend`:

```powershell
git status
```

Verifica que `.gitignore` excluya correctamente `.env`, `node_modules/`, `dist/` y los archivos dentro de `uploads/` (excepto `uploads/.gitkeep`). Además, asegúrate de que los scripts `deploy/*.sh` se confirmen en Git con saltos de línea UNIX (`LF`, por ejemplo configurando `*.sh text eol=lf` en `.gitattributes` desde Windows). Luego realiza el commit y push hacia tu rama principal.

---

## Paso 2 — Conectar al VPS en MobaXterm y ejecutar `setup-vps.sh`

1. Abre **MobaXterm** -> **Session** -> **SSH**.
2. Configura:
   - **Remote host:** `<IP_DEL_VPS>`
   - **Specify username:** `root`
   - **Port:** `22`
3. Inicia sesión. En el panel izquierdo de MobaXterm verás el explorador **SFTP** integrado.
4. Sube el archivo `deploy/setup-vps.sh` al directorio `/root/` del VPS (arrastrándolo al panel SFTP, o copiando su contenido con `nano /root/setup-vps.sh`).
5. Si subiste o pegaste el script desde Windows, asegúrate de que tenga saltos de línea UNIX (`LF`) y ejecútalo una sola vez como `root`:

```bash
cd /root
sed -i 's/\r$//' setup-vps.sh
chmod +x setup-vps.sh
bash setup-vps.sh
```

> **Nota:** Si deseas fijar manualmente la contraseña de PostgreSQL en lugar de generarla automáticamente, ejecuta:
> `MOVEX_DB_PASSWORD="tu_clave_segura_sin_simbolos_de_url" bash setup-vps.sh`

6. Al terminar, el script imprimirá la cadena `DATABASE_URL` generada. **Guárdala inmediatamente** en un lugar seguro (la usarás en el Paso 4).

---

## Paso 3 — Configurar usuario `movex`, llave SSH de GitHub y clonar el repositorio

Todavía como `root` en MobaXterm, cambia al usuario `movex`:

```bash
su - movex
```

### 3.1. Si tu repositorio GitHub es privado (Deploy Key)

Genera una llave SSH para el usuario `movex` en el VPS:

```bash
ssh-keygen -t ed25519 -C "movex-vps-deploy" -f ~/.ssh/github_deploy -N ""
cat ~/.ssh/github_deploy.pub
```

Configura `~/.ssh/config` para que `git` use esa llave con GitHub:

```bash
cat >> ~/.ssh/config <<'EOF'
Host github.com
  HostName github.com
  User git
  IdentityFile ~/.ssh/github_deploy
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config
```

Copia la salida de `cat ~/.ssh/github_deploy.pub` y agrégala en GitHub:
**Repositorio -> Settings -> Deploy keys -> Add deploy key** (solo lectura es suficiente).

Prueba la conexión:

```bash
ssh -T git@github.com
```

### 3.2. Clonar el proyecto en `/var/www/movex-backend`

Si usas SSH (repositorio privado):

```bash
git clone git@github.com:JaRodriguez97/movex-backend.git /var/www/movex-backend
```

Si tu repositorio es público, también puedes usar HTTPS:

```bash
git clone https://github.com/JaRodriguez97/movex-backend.git /var/www/movex-backend
```

---

## Paso 4 — Crear el archivo `.env` de producción

Como usuario `movex`:

```bash
cd /var/www/movex-backend
cp .env.example .env
chmod 600 .env
```

Genera un `JWT_SECRET` criptográficamente fuerte:

```bash
openssl rand -hex 48
```

Edita `.env` con `nano .env` y asegúrate de definir estas variables:

```dotenv
NODE_ENV=production
PORT=3000
HOST=127.0.0.1

DATABASE_URL="postgresql://movex:PEGAR_AQUI_TU_PASSWORD_DE_SETUP@127.0.0.1:5432/movex?schema=public"

JWT_SECRET="PEGAR_AQUI_EL_RESULTADO_DE_OPENSSL_RAND_HEX_48"
JWT_EXPIRES_IN=1h

UPLOADS_DIR=/var/lib/movex/uploads

# Dejar vacío al inicio para aceptar cualquier origen HTTP/móvil mientras operas por IP;
# cuando tengas dominio propio, puedes restringir: https://app.tudominio.com,https://admin.tudominio.com
# (Los orígenes móviles capacitor://localhost, http://localhost y https://localhost se permiten automáticamente)
CORS_ORIGINS=

ALLOW_DEMO_RESET_TOKEN=false
RATE_LIMIT_GLOBAL=2000
RATE_LIMIT_AUTH=50
```

> **Importante:** Verifica que `PORT=3000`, `HOST=127.0.0.1`, `UPLOADS_DIR=/var/lib/movex/uploads` y `ALLOW_DEMO_RESET_TOKEN=false` estén presentes exactamente así.
>
> **Nota sobre el usuario de PostgreSQL en `DATABASE_URL`:** `.env.example` utiliza `movex_user` como marcador de posición genérico, mientras que `setup-vps.sh` crea el rol de PostgreSQL llamado **`movex`**. Al copiar `.env.example` a `.env`, asegúrate de reemplazar `movex_user` por `movex` para que `DATABASE_URL` quede como `postgresql://movex:<PASSWORD>@127.0.0.1:5432/movex?schema=public`.

---

## Paso 5 — Primer despliegue (`deploy.sh`) y semilla inicial (`seed:prod`)

Como usuario `movex` dentro de `/var/www/movex-backend`:

```bash
cd /var/www/movex-backend
bash deploy/deploy.sh
```

> **Nota sobre Git y saltos de línea:** Los scripts `.sh` deben confirmarse en Git desde Windows con saltos de línea `LF` (no `CRLF`). Evita ejecutar `sed -i` o `chmod +x` sobre `deploy/deploy.sh` dentro del repositorio clonado en el VPS para no ensuciar el árbol de trabajo y romper futuros `git pull --ff-only`; ejecútalo directamente con `bash deploy/deploy.sh`.

Este script ejecuta en orden: `git pull --ff-only`, `npm ci --include=dev`, `npx prisma generate`, `npx prisma migrate deploy`, `npm run build`, `pm2 startOrReload deploy/ecosystem.config.cjs --update-env`, `pm2 save` y valida `http://127.0.0.1:3000/api/health`.

Luego ejecuta **una sola vez** la semilla de producción para crear los catálogos iniciales (5 tipos de vehículo + 2 tipos de servicio), cuentas iniciales y métodos de pago de ejemplo:

```bash
( set -a; source .env; set +a; npm run seed:prod )
```

*(Internamente ejecuta `node dist/prisma/seed.js` de forma idempotente; el subshell carga `.env` temporalmente para exponer `DATABASE_URL`.)*

---

## Paso 6 — Configurar Nginx en puerto `80` (HTTP por IP del VPS)

Para editar archivos en `/etc/nginx/`, vuelve temporalmente a tu sesión `root` (o usa un usuario con `sudo`):

```bash
cp /var/www/movex-backend/deploy/nginx-movex-api.conf /etc/nginx/sites-available/movex-api
ln -sf /etc/nginx/sites-available/movex-api /etc/nginx/sites-enabled/movex-api
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx
```

Con esto tu API y tus archivos `/uploads/` ya responden públicamente en `http://<IP_DEL_VPS>/api/...` y `http://<IP_DEL_VPS>/uploads/...`.

> **Nota sobre límites de subida:** Nginx está configurado con `client_max_body_size 55M;` (cubre comprobantes de recarga de hasta 50 MB). Si un conductor sube simultáneamente múltiples documentos de registro (hasta 7 campos de hasta 10 MB cada uno), ten en cuenta que el tamaño total combinado del formulario no debe superar 55 MB en una sola petición.

---

## Paso 7 (Opcional Futuro) — Dominio propio + HTTPS con Certbot

Cuando dispongas de un dominio/subdominio propio (por ejemplo `api.tudominio.com`):

1. Crea un registro DNS tipo **A** apuntando `api.tudominio.com` a `<IP_DEL_VPS>`.
2. Edita `/etc/nginx/sites-available/movex-api` y cambia `server_name _;` por:
   ```nginx
   server_name api.tudominio.com;
   ```
3. Valida y recarga Nginx:
   ```bash
   sudo nginx -t && sudo systemctl reload nginx
   ```
4. Instala Certbot y solicita el certificado SSL gratuito de Let's Encrypt:
   ```bash
   sudo apt-get update && sudo apt-get install -y certbot python3-certbot-nginx
   sudo certbot --nginx -d api.tudominio.com
   ```
5. Verifica renovación automática:
   ```bash
   sudo certbot renew --dry-run
   ```
6. Opcionalmente, restringe `CORS_ORIGINS` en `/var/www/movex-backend/.env` con tus orígenes web HTTPS y recarga PM2 (`pm2 reload movex-backend --update-env`).

---

## Paso 8 — Seguridad Crítica: Rotar contraseñas del seed y revisar datos de ejemplo

`npm run seed:prod` crea las siguientes cuentas y registros iniciales:
- Admin: `admin@gmail.com` / `Admin2024!`
- Cliente demo: `cliente@gmail.com` / `Cliente2024!`
- Conductor demo: `conductor@gmail.com` / `Conductor2024!`
- 2 métodos de pago de ejemplo: `Nequi Movex (Ejemplo)` y `Bancolombia Movex (Ejemplo)`

Como el backend no expone un endpoint autenticado para cambiar contraseña (`PATCH /api/users/me` solo edita perfil básico) y en producción `ALLOW_DEMO_RESET_TOKEN=false` impide devolver el token de reseteo por HTTP, **debes rotar la contraseña del administrador directamente en el VPS** apenas valides el despliegue.

Ejecuta como `movex` en `/var/www/movex-backend`:

```bash
cd /var/www/movex-backend
(
  set -a
  source .env
  set +a
  node -e '
const bcrypt = require("bcryptjs");
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
(async () => {
  const newPass = process.argv[1];
  if (!newPass || newPass.length < 12) {
    console.error("Uso: pasa una contraseña nueva de al menos 12 caracteres.");
    process.exit(1);
  }
  const passwordHash = bcrypt.hashSync(newPass, 10);
  await prisma.user.update({
    where: { email: "admin@gmail.com" },
    data: { passwordHash },
  });
  console.log("Contraseña de admin@gmail.com actualizada correctamente.");
})().finally(() => prisma.$disconnect());
' 'TU_NUEVA_CLAVE_ADMIN_SEGURA'
)
```

> **Nota sobre comillas en Bash:** Mantén las comillas simples (`'...'`) alrededor de la nueva contraseña si contiene caracteres como `!` o `$`, para evitar expansión de historial o variables en Bash interactivo; si la contraseña contiene comilla simple (`'`), evítala o escápala (por ejemplo cerrando y abriendo comillas con `'\''`).

Además, desde el panel admin o vía PostgreSQL, recuerda:
1. Cambiar o desactivar (`status = SUSPENDED` o `BLOCKED`) las cuentas demo `cliente@gmail.com` y `conductor@gmail.com` si no las necesitas en producción.
2. Revisar, editar o desactivar los registros `payment_methods` de ejemplo (`Nequi Movex (Ejemplo)` y `Bancolombia Movex (Ejemplo)`) para colocar tus cuentas reales de recaudo.

---

## Paso 9 — Túnel SSH en MobaXterm para administrar PostgreSQL

El puerto `5432` permanece cerrado en UFW y PostgreSQL escucha solo en `127.0.0.1:5432`. Para conectarte desde DBeaver o pgAdmin en tu PC Windows sin abrir `5432` al exterior:

1. En MobaXterm ve al menú superior **Tunneling** -> **New SSH tunnel**.
2. Selecciona **Local port forwarding**.
3. Completa los campos:
   - **Forwarded port (Local):** `5433` *(evita conflicto si ya tienes PostgreSQL local en `5432`)*
   - **Remote server:** `127.0.0.1`
   - **Remote port:** `5432`
   - **SSH server:** `<IP_DEL_VPS>`, **SSH login:** `movex` (o `root`), **SSH port:** `22`
4. Guarda e inicia el túnel (ícono Play).
5. En DBeaver/pgAdmin conéctate a:
   - **Host:** `127.0.0.1`
   - **Port:** `5433`
   - **Database:** `movex`
   - **User:** `movex`
   - **Password:** la contraseña configurada en `DATABASE_URL`.

---

## Paso 10 — Backups diarios automáticos hacia Windows (`backup-movex-vps.ps1`)

El script `deploy/backup-movex-vps.ps1` descarga por SSH en streaming binario directo (sin dejar archivos temporales en el VPS) el respaldo comprimido de PostgreSQL (`movex-db-yyyy-MM-dd_HHmm.dump`) y de uploads (`movex-uploads-yyyy-MM-dd_HHmm.tar.gz`), manteniendo **7 días** de historial local.

### 10.1. Preparar llave SSH en Windows para el usuario `movex`

Si aún no tienes una llave SSH en Windows (`%USERPROFILE%\.ssh\id_ed25519`), créala en PowerShell:

```powershell
ssh-keygen -t ed25519 -C "movex-windows-backup"
type $env:USERPROFILE\.ssh\id_ed25519.pub
```

Copia esa clave pública y agrégala en el VPS dentro de `/home/movex/.ssh/authorized_keys` (como usuario `movex`):

```bash
echo "PEGA_AQUI_TU_LLAVE_PUBLICA_ED25519" >> /home/movex/.ssh/authorized_keys
chmod 600 /home/movex/.ssh/authorized_keys
```

### 10.2. Prueba manual desde Windows

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "D:\projects\MOVEX\backend\deploy\backup-movex-vps.ps1" -VpsHost "<IP_DEL_VPS>" -LocalBackupDir "D:\backups\MOVEX"
```

### 10.3. Registrar tarea diaria en el Programador de tareas de Windows (03:00 AM)

Ejecuta en PowerShell (como Administrador o con tu usuario Windows):

```powershell
$action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument '-NoProfile -ExecutionPolicy Bypass -File "D:\projects\MOVEX\backend\deploy\backup-movex-vps.ps1" -VpsHost "<IP_DEL_VPS>" -LocalBackupDir "D:\backups\MOVEX"'
$trigger = New-ScheduledTaskTrigger -Daily -At 3:00am
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName "MOVEX-VPS-Backup-Diario" -Action $action -Trigger $trigger -Settings $settings -Description "Respaldo diario PostgreSQL y uploads del VPS MOVEX" -Force
```

### 10.4. Cómo restaurar un respaldo en caso de emergencia

Sube el `.dump` y el `.tar.gz` al VPS por SFTP (por ejemplo a `/tmp/`) y ejecuta:

```bash
# Restaurar base de datos PostgreSQL (como root o postgres)
sudo -u postgres pg_restore -d movex --clean --if-exists /tmp/movex-db-YYYY-MM-DD_HHmm.dump

# Restaurar archivos uploads (como root o movex)
tar -xzf /tmp/movex-uploads-YYYY-MM-DD_HHmm.tar.gz -C /var/lib/movex
chown -R movex:movex /var/lib/movex/uploads
chmod 755 /var/lib/movex/uploads
```

---

## Paso 11 — Actualizar URLs de producción en los frontends

Actualiza la propiedad `apiUrl` en ambos proyectos frontend antes de compilar sus builds de producción:

1. **App móvil (`movex-app`):**
   - Archivo: `d:\projects\MOVEX\movex-app\src\environments\environment.prod.ts`
   - Valor inicial (HTTP por IP):
     ```ts
     export const environment = {
       production: true,
       apiUrl: 'http://<IP_DEL_VPS>/api'
     };
     ```
2. **Panel web (`movex-web`):**
   - Archivo: `d:\projects\MOVEX\movex-web\src\environments\environment.prod.ts`
   - Valor inicial (HTTP por IP):
     ```ts
     export const environment = {
       production: true,
       apiUrl: 'http://<IP_DEL_VPS>/api',
       mapStyleUrl: '/assets/map-styles/osm-streets-poi.style.json',
     };
     ```

> **Nota para pruebas móviles Android (HTTP antes de activar HTTPS):** Android 9+ bloquea tráfico `http://` en cleartext por defecto. Si vas a compilar/probar la app Android apuntando a `http://<IP_DEL_VPS>/api` antes de habilitar HTTPS con Certbot, asegúrate de permitir temporalmente `cleartext` en la configuración de Capacitor/Android (`android:usesCleartextTraffic="true"` o `network_security_config.xml`) y desactívalo en cuanto migres `apiUrl` a `https://api.tudominio.com/api`.

---

## Paso 12 — Checklist de Verificación Final

Ejecuta y valida todos los puntos siguientes después del despliegue:

- [ ] **Salud interna en VPS:**
  ```bash
  curl -s http://127.0.0.1:3000/api/health
  ```
  Debe responder HTTP `200` con `"status":"UP"`.
- [ ] **Salud pública vía Nginx (puerto 80):**
  ```bash
  curl -s http://<IP_DEL_VPS>/api/health
  ```
- [ ] **Login admin y catálogos en PostgreSQL:**
  - Inicia sesión con `POST http://<IP_DEL_VPS>/api/auth/login` usando `admin@gmail.com` y verifica `GET /api/vehicle-types` (5 tipos de vehículo) y `GET /api/service-types` (2 tipos de servicio).
- [ ] **Lectura estática de `/uploads/` y cabecera CORP:**
  ```bash
  curl -I http://<IP_DEL_VPS>/uploads/<archivo_subido>
  ```
  Confirma HTTP `200` y la cabecera `Cross-Origin-Resource-Policy: cross-origin`.
- [ ] **Persistencia con PM2:**
  ```bash
  pm2 restart movex-backend
  pm2 status
  pm2 logs movex-backend --lines 30
  ```
  Verifica que reinicia limpio y que tras reiniciar los cambios en `/api/vehicle-types` siguen guardados en PostgreSQL.
- [ ] **Puertos y firewall:**
  ```bash
  sudo ufw status verbose
  ss -tulpn | grep -E ':(22|80|443|3000|5432)\b'
  ```
  Confirma que `22`, `80` y `443` están permitidos en UFW, `3000` y `5432` están denegados al exterior y escuchan únicamente en `127.0.0.1`.
- [ ] **Seguridad:** Contraseña de `admin@gmail.com` rotada, cuentas demo y `payment_methods` de ejemplo revisados, y primer respaldo manual en Windows ejecutado con éxito.

---

## Actualizaciones futuras del backend

Cada vez que subas nuevos cambios a GitHub, conéctate como usuario `movex` y ejecuta:

```bash
cd /var/www/movex-backend
bash deploy/deploy.sh
```
