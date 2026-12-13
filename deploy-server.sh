#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
APP_HOST="metrologia.usc.edu.co"
ENV_FILE="$ROOT_DIR/.env.server"
SMTP_FILE="$ROOT_DIR/.env.smtp"
CREDENTIALS_FILE="$ROOT_DIR/.deployment-credentials"
COMPOSE_FILE="$ROOT_DIR/docker-compose.server.yml"

compose() {
  docker compose --project-directory "$ROOT_DIR" --env-file "$ENV_FILE" -f "$COMPOSE_FILE" "$@"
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

generate_config() {
  if [[ -e "$ENV_FILE" ]]; then
    chmod 600 "$ENV_FILE"
    return
  fi

  command -v openssl >/dev/null || { echo "Falta openssl en la VM." >&2; exit 1; }
  local pg_password auth_secret internal_secret minio_user minio_password minio_app_user minio_app_password director_password
  pg_password="$(openssl rand -hex 24)"
  auth_secret="$(openssl rand -hex 32)"
  internal_secret="$(openssl rand -hex 32)"
  minio_user="metrologia-root-$(openssl rand -hex 4)"
  minio_password="$(openssl rand -hex 24)"
  minio_app_user="metrologia-app-$(openssl rand -hex 4)"
  minio_app_password="$(openssl rand -hex 24)"
  director_password="$(openssl rand -hex 24)"

  umask 077
  cat > "$ENV_FILE" <<EOF
POSTGRES_USER=metrologia_app
POSTGRES_PASSWORD=$pg_password
DATABASE_URL_LOCAL=postgresql://metrologia_app:$pg_password@postgres_db:5432/metrologia_db?schema=public
AUTH_SECRET=$auth_secret
INTERNAL_API_SECRET=$internal_secret
DIRECTOR_DEFAULT_PASSWORD=$director_password
MINIO_ROOT_USER=$minio_user
MINIO_ROOT_PASSWORD=$minio_password
MINIO_ACCESS_KEY=$minio_app_user
MINIO_SECRET_KEY=$minio_app_password
AUTH_URL=http://$APP_HOST
FRONTEND_URL=http://$APP_HOST
CORS_ORIGINS=http://$APP_HOST
MINIO_PUBLIC_ENDPOINT=http://$APP_HOST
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
    ensure_smtp_config
    validate_smtp_config
    if ! getent ahostsv4 "$APP_HOST" | awk '{print $1}' | grep -Eq '^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.)'; then
      echo "El DNS $APP_HOST aún no resuelve desde esta VM. Verifique el registro interno antes de iniciar." >&2
      exit 1
    fi
    echo "DNS interno detectado para $APP_HOST."
    compose config --quiet
    compose up -d --build
    echo "Servicio iniciado en http://$APP_HOST (acceso solo según el firewall de la red USC)."
    echo "El envío de correo usa la cuenta Gmail configurada en .env.smtp y puede llegar a destinatarios reales."
    echo "Credenciales iniciales: ./deploy-server.sh credentials"
    ;;
  *)
    echo "Uso: $0 {start|validate|status|logs|credentials}" >&2
    exit 2
    ;;
esac
