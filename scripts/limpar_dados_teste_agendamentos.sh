#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

if [[ ! -f ".env" ]]; then
  echo "❌ Arquivo .env não encontrado em $ROOT_DIR"
  exit 1
fi

mkdir -p backups
BACKUP_PATH="backups/backup-before-clean-appointments-$(date +%Y%m%d-%H%M%S).sql"

read_env_value() {
  local key="$1"
  grep -E "^${key}=" .env | head -n 1 | cut -d= -f2-
}

DB_USER="${DB_USER:-$(read_env_value DB_USER)}"
DB_NAME="${DB_NAME:-$(read_env_value DB_NAME)}"
DB_PASSWORD="${DB_PASSWORD:-$(read_env_value DB_PASSWORD)}"

DB_CONTAINER="${DB_CONTAINER_NAME:-$(docker compose ps -q db | xargs docker inspect --format '{{.Name}}' 2>/dev/null | sed 's#^/##' || true)}"
if [[ -z "${DB_CONTAINER:-}" ]]; then
  DB_CONTAINER="nexus-db-1"
fi

if [[ -z "${DB_USER:-}" || -z "${DB_NAME:-}" || -z "${DB_PASSWORD:-}" ]]; then
  echo "❌ Variáveis DB_USER, DB_NAME e DB_PASSWORD precisam estar definidas no .env"
  exit 1
fi

run_psql() {
  local sql="$1"
  docker exec -i -e PGPASSWORD="$DB_PASSWORD" "$DB_CONTAINER" \
    psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" <<<"$sql"
}

table_exists() {
  local table_name="$1"
  docker exec -i -e PGPASSWORD="$DB_PASSWORD" "$DB_CONTAINER" \
    psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -Atqc \
    "SELECT EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = '${table_name}');"
}

count_table() {
  local table_name="$1"
  if [[ "$(table_exists "$table_name")" == "t" ]]; then
    docker exec -i -e PGPASSWORD="$DB_PASSWORD" "$DB_CONTAINER" \
      psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -Atqc "SELECT COUNT(*) FROM ${table_name};"
  else
    echo "N/A"
  fi
}

print_counts() {
  local phase="$1"
  local appointments_count financial_count notifications_count assignments_count
  appointments_count="$(count_table appointments)"
  financial_count="$(count_table appointment_financial_items)"
  notifications_count="$(count_table appointment_notifications)"
  assignments_count="$(count_table tanto_faz_assignments)"

  echo "== ${phase} =="
  echo "appointments: ${appointments_count}"
  echo "appointment_financial_items: ${financial_count}"
  echo "appointment_notifications: ${notifications_count}"
  echo "tanto_faz_assignments: ${assignments_count}"
}

echo "== Backup do banco =="
docker exec "$DB_CONTAINER" pg_dump -U "$DB_USER" "$DB_NAME" > "$BACKUP_PATH"
echo "$BACKUP_PATH"

print_counts "Contagem antes"

echo "== Limpando dados operacionais =="
run_psql "
BEGIN;

DO \$\$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'appointment_financial_items') THEN
    TRUNCATE TABLE appointment_financial_items RESTART IDENTITY CASCADE;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'appointment_notifications') THEN
    TRUNCATE TABLE appointment_notifications RESTART IDENTITY CASCADE;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'appointments') THEN
    TRUNCATE TABLE appointments RESTART IDENTITY CASCADE;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'tanto_faz_assignments') THEN
    TRUNCATE TABLE tanto_faz_assignments RESTART IDENTITY CASCADE;
  END IF;

  IF EXISTS (SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'tanto_faz_meta') THEN
    UPDATE tanto_faz_meta SET current_round = 1 WHERE id = 1;
  END IF;
END
\$\$;

COMMIT;
"

print_counts "Contagem depois"

echo "== docker compose ps =="
docker compose ps

echo "== API health =="
curl --fail --silent --show-error http://127.0.0.1:8001/health
echo
