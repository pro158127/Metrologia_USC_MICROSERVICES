#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP_HOST="metrologia.usc.edu.co"
ENV_FILE="$ROOT_DIR/.env.server"
SMTP_FILE="$ROOT_DIR/.env.smtp"
CREDENTIALS_FILE="$ROOT_DIR/.deployment-credentials"
COMPOSE_FILE="$ROOT_DIR/docker-compose.server.yml"

compose() {
  local files=(-f "$COMPOSE_FILE")
  if grep -qE '^TLS_CERT_PATH=.+$' "$ENV_FILE" || grep -qE '^TLS_KEY_PATH=.+$' "$ENV_FILE"; then
    grep -qE '^TLS_CERT_PATH=.+$' "$ENV_FILE" && grep -qE '^TLS_KEY_PATH=.+$' "$ENV_FILE" || {
      echo 'Configure TLS_CERT_PATH y TLS_KEY_PATH juntos en .env.server.' >&2; return 1;
    }
    if ! grep -qE '^AUTH_URL=https://' "$ENV_FILE" || ! grep -qE '^FRONTEND_URL=https://' "$ENV_FILE" ||
       ! grep -qE '^CORS_ORIGINS=https://' "$ENV_FILE" || ! grep -qE '^OBJECT_STORAGE_PUBLIC_ENDPOINT=https://' "$ENV_FILE"; then
      echo 'Con TLS, configure las URL de acceso, CORS y almacenamiento con HTTPS en .env.server.' >&2; return 1
    fi
    python3 - "$ENV_FILE" <<'PY' || return 1
from pathlib import Path
import sys

values = {}
for line in Path(sys.argv[1]).read_text().splitlines():
    if '=' in line and not line.lstrip().startswith('#'):
        key, value = line.split('=', 1)
        values[key.strip()] = value.strip().strip('"\'')
for key in ('TLS_CERT_PATH', 'TLS_KEY_PATH'):
    path = Path(values.get(key, ''))
    if not path.is_absolute() or not path.is_file():
        print(f'{key} debe señalar un archivo existente mediante una ruta absoluta.', file=sys.stderr)
        sys.exit(1)
PY
    files+=(-f "$ROOT_DIR/docker-compose.server.tls.yml")
  fi
  docker compose --project-directory "$ROOT_DIR" --env-file "$ENV_FILE" "${files[@]}" "$@"
}

prepare_frontend_mountpoints() {
  # Los destinos de montajes secundarios deben existir en el bind de solo lectura.
  mkdir -p "$ROOT_DIR/Frontend/.next" "$ROOT_DIR/Frontend/.cache" "$ROOT_DIR/Frontend/public/generated"
  if [[ ! -f "$ROOT_DIR/Frontend/next-env.d.ts" ]]; then
    printf '%s\n' '/// <reference types="next" />' '/// <reference types="next/image-types/global" />' > "$ROOT_DIR/Frontend/next-env.d.ts"
  fi
}

ensure_smtp_config() {
  if [[ ! -e "$SMTP_FILE" ]]; then
    umask 077
    cat > "$SMTP_FILE" <<'EOF'
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
EOF
    echo "Se creó .env.smtp como plantilla privada. Complételo con la cuenta Gmail antes de iniciar." >&2
  fi
  chmod 600 "$SMTP_FILE"
}

validate_smtp_config() {
  python3 - "$SMTP_FILE" <<'PY'
import sys
from pathlib import Path

values = {}
for line in Path(sys.argv[1]).read_text().splitlines():
    line = line.strip()
    if not line or line.startswith('#') or '=' not in line:
        continue
    key, value = line.split('=', 1)
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        value = value[1:-1]
    values[key.strip()] = value

if not values.get('SMTP_USER') or not values.get('SMTP_PASSWORD'):
    print('Falta SMTP_USER o SMTP_PASSWORD en .env.smtp. Configure una contraseña de aplicación de Gmail antes de iniciar.', file=sys.stderr)
    sys.exit(1)
if values.get('SMTP_HOST', 'smtp.gmail.com') != 'smtp.gmail.com' or values.get('SMTP_PORT', '587') != '587':
    print('La configuración de Gmail debe usar smtp.gmail.com en el puerto 587.', file=sys.stderr)
    sys.exit(1)
PY
}

upgrade_storage_config() {
  python3 - "$ENV_FILE" "$APP_HOST" <<'PY'
import os
import secrets
import sys
import tempfile
from pathlib import Path

path = Path(sys.argv[1])
host = sys.argv[2]
lines = path.read_text().splitlines()
values = {}
for line in lines:
    stripped = line.strip()
    if stripped and not stripped.startswith('#') and '=' in stripped:
        key, value = stripped.split('=', 1)
        values[key.strip()] = value.strip().strip('"\'')

if not values.get('OBJECT_STORAGE_ACCESS_KEY'):
    values['OBJECT_STORAGE_ACCESS_KEY'] = f"metrologia-app-{secrets.token_hex(8)}"
if not values.get('OBJECT_STORAGE_SECRET_KEY'):
    values['OBJECT_STORAGE_SECRET_KEY'] = secrets.token_hex(32)
if not values.get('OBJECT_STORAGE_BACKUP_ACCESS_KEY'):
    values['OBJECT_STORAGE_BACKUP_ACCESS_KEY'] = f"metrologia-backup-{secrets.token_hex(8)}"
if not values.get('OBJECT_STORAGE_BACKUP_SECRET_KEY'):
    values['OBJECT_STORAGE_BACKUP_SECRET_KEY'] = secrets.token_hex(32)
if not values.get('OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY'):
    values['OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY'] = f"metrologia-bootstrap-{secrets.token_hex(8)}"
if not values.get('OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY'):
    values['OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY'] = secrets.token_hex(32)
values.setdefault('OBJECT_STORAGE_BUCKET_NAME', 'documentos-metrologia')
values.setdefault('OBJECT_STORAGE_BUCKET_BACKUP_DB', 'backups-postgres')
values.setdefault('OBJECT_STORAGE_BUCKET_BACKUP_FILES', 'backups-archivos')
values['OBJECT_STORAGE_PUBLIC_ENDPOINT'] = values.get('OBJECT_STORAGE_PUBLIC_ENDPOINT') or f'http://{host}'
managed = {
    'OBJECT_STORAGE_ACCESS_KEY', 'OBJECT_STORAGE_SECRET_KEY',
    'OBJECT_STORAGE_BACKUP_ACCESS_KEY', 'OBJECT_STORAGE_BACKUP_SECRET_KEY',
    'OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY', 'OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY',
    'OBJECT_STORAGE_BUCKET_NAME', 'OBJECT_STORAGE_BUCKET_BACKUP_DB',
    'OBJECT_STORAGE_BUCKET_BACKUP_FILES', 'OBJECT_STORAGE_PUBLIC_ENDPOINT',
}
rendered, written = [], set()
for line in lines:
    stripped = line.strip()
    if stripped and not stripped.startswith('#') and '=' in stripped:
        key = stripped.split('=', 1)[0].strip()
        if key.startswith('MINIO_'):
            continue
        if key in managed:
            if key not in written:
                rendered.append(f'{key}={values[key]}')
                written.add(key)
            continue
    rendered.append(line)
for key in sorted(managed - written):
    rendered.append(f'{key}={values[key]}')

fd, tmp_name = tempfile.mkstemp(prefix='.env.server.', dir=path.parent, text=True)
try:
    with os.fdopen(fd, 'w') as output:
        output.write('\n'.join(rendered).rstrip() + '\n')
    os.chmod(tmp_name, 0o600)
    os.replace(tmp_name, path)
finally:
    if os.path.exists(tmp_name):
        os.unlink(tmp_name)
PY
  chmod 600 "$ENV_FILE"
}

generate_config() {
  if [[ -e "$ENV_FILE" ]]; then
    chmod 600 "$ENV_FILE"
    upgrade_storage_config
    return
  fi

  command -v openssl >/dev/null || { echo "Falta openssl en la VM." >&2; exit 1; }
  local pg_password auth_secret internal_secret storage_access_key storage_secret_key backup_access_key backup_secret_key bootstrap_access_key bootstrap_secret_key director_password
  pg_password="$(openssl rand -hex 24)"
  auth_secret="$(openssl rand -hex 32)"
  internal_secret="$(openssl rand -hex 32)"
  storage_access_key="metrologia-app-$(openssl rand -hex 8)"
  storage_secret_key="$(openssl rand -hex 32)"
  backup_access_key="metrologia-backup-$(openssl rand -hex 8)"
  backup_secret_key="$(openssl rand -hex 32)"
  bootstrap_access_key="metrologia-bootstrap-$(openssl rand -hex 8)"
  bootstrap_secret_key="$(openssl rand -hex 32)"
  director_password="$(openssl rand -hex 24)"

  umask 077
  cat > "$ENV_FILE" <<EOF
POSTGRES_USER=metrologia_app
POSTGRES_PASSWORD=$pg_password
DATABASE_URL_LOCAL=postgresql://metrologia_app:$pg_password@postgres_db:5432/metrologia_db?schema=public
AUTH_SECRET=$auth_secret
INTERNAL_API_SECRET=$internal_secret
DIRECTOR_DEFAULT_PASSWORD=$director_password
OBJECT_STORAGE_ACCESS_KEY=$storage_access_key
OBJECT_STORAGE_SECRET_KEY=$storage_secret_key
OBJECT_STORAGE_BACKUP_ACCESS_KEY=$backup_access_key
OBJECT_STORAGE_BACKUP_SECRET_KEY=$backup_secret_key
OBJECT_STORAGE_BOOTSTRAP_ACCESS_KEY=$bootstrap_access_key
OBJECT_STORAGE_BOOTSTRAP_SECRET_KEY=$bootstrap_secret_key
OBJECT_STORAGE_BUCKET_NAME=documentos-metrologia
OBJECT_STORAGE_BUCKET_BACKUP_DB=backups-postgres
OBJECT_STORAGE_BUCKET_BACKUP_FILES=backups-archivos
AUTH_URL=http://$APP_HOST
FRONTEND_URL=http://$APP_HOST
CORS_ORIGINS=http://$APP_HOST
OBJECT_STORAGE_PUBLIC_ENDPOINT=http://$APP_HOST
EOF
  chmod 600 "$ENV_FILE"

  cat > "$CREDENTIALS_FILE" <<EOF
Plataforma interna de prueba USC
URL: http://$APP_HOST
Usuario inicial Director: director@usc.edu.co
Contraseña inicial: $director_password

Cambie la contraseña después del primer ingreso. Este archivo y .env.server
son secretos locales y no deben copiarse al repositorio.
EOF
  chmod 600 "$CREDENTIALS_FILE"
  echo "Se generó .env.server con secretos aleatorios y credenciales iniciales de Director."
}

case "${1:-start}" in
  validate)
    generate_config
    ensure_smtp_config
    command -v docker >/dev/null || { echo "Falta Docker Engine." >&2; exit 1; }
    docker compose version >/dev/null || { echo "Falta el plugin Docker Compose v2." >&2; exit 1; }
    compose config --quiet
    echo "Configuración Compose válida. No se inició ningún contenedor."
    ;;
  credentials)
    [[ -f "$CREDENTIALS_FILE" ]] || { echo "Primero ejecute ./deploy-server.sh start" >&2; exit 1; }
    cat "$CREDENTIALS_FILE"
    ;;
  status)
    [[ -f "$ENV_FILE" ]] || { echo "Primero ejecute ./deploy-server.sh start" >&2; exit 1; }
    compose ps
    ;;
  logs)
    [[ -f "$ENV_FILE" ]] || { echo "Primero ejecute ./deploy-server.sh start" >&2; exit 1; }
    compose logs -f --tail=100
    ;;
  start)
    command -v docker >/dev/null || { echo "Instale Docker Engine y el plugin Docker Compose v2." >&2; exit 1; }
    docker compose version >/dev/null || { echo "Instale el plugin Docker Compose v2." >&2; exit 1; }
    generate_config
    prepare_frontend_mountpoints
    ensure_smtp_config
    validate_smtp_config
    if ! getent ahostsv4 "$APP_HOST" | awk '{print $1}' | grep -Eq '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)'; then
      echo "El DNS $APP_HOST aún no resuelve desde esta VM. Verifique el registro interno antes de iniciar." >&2
      exit 1
    fi
    echo "DNS interno detectado para $APP_HOST."
    compose config --quiet
    compose up -d --build
    if grep -qE '^TLS_CERT_PATH=.+$' "$ENV_FILE"; then
      echo "Servicio iniciado en https://$APP_HOST (acceso según el firewall de la red USC)."
    else
      echo "Servicio iniciado en http://$APP_HOST (acceso según el firewall de la red USC)."
    fi
    echo "El envío de correo usa la cuenta Gmail configurada en .env.smtp y puede llegar a destinatarios reales."
    echo "Credenciales iniciales: ./deploy-server.sh credentials"
    ;;
  *)
    echo "Uso: $0 {start|validate|status|logs|credentials}" >&2
    exit 2
    ;;
esac
