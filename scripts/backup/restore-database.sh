#!/usr/bin/env bash
# ==============================================================================
# Nexus Multi-Tenant Platform — Automated Database Restore & Recovery Script
# ==============================================================================
# Usage:
#   ./scripts/backup/restore-database.sh [OPTIONS]
#
# Options:
#   --backup-file <file>        Path to .dump backup file (default: latest in ./backups)
#   --test-isolated             Run restore in an isolated ephemeral test container (DEFAULT & SAFE)
#   --force-target <container>  Restore directly to specified container (Disaster Recovery)
#   --confirm                   Required when using --force-target
#   --help                      Show this help message
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

BACKUP_DIR="${PROJECT_ROOT}/backups"
BACKUP_FILE=""
TEST_ISOLATED=true
FORCE_TARGET=""
CONFIRMED=false
DB_USER="nexus"
DB_NAME="nexus_data"

# Parse CLI arguments
while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-file)
      BACKUP_FILE="$2"
      shift 2
      ;;
    --test-isolated)
      TEST_ISOLATED=true
      shift
      ;;
    --force-target)
      TEST_ISOLATED=false
      FORCE_TARGET="$2"
      shift 2
      ;;
    --confirm)
      CONFIRMED=true
      shift
      ;;
    --help|-h)
      echo "Usage: $0 [--backup-file <file>] [--test-isolated] [--force-target <container> --confirm]"
      exit 0
      ;;
    *)
      echo "{\"status\": \"error\", \"message\": \"Unknown argument: $1\"}" >&2
      exit 1
      ;;
  esac
done

# If no backup file specified, pick the most recent .dump file
if [[ -z "${BACKUP_FILE}" ]]; then
  if [[ ! -d "${BACKUP_DIR}" ]]; then
    echo "{\"status\": \"error\", \"message\": \"Backup directory ${BACKUP_DIR} does not exist.\"}" >&2
    exit 1
  fi
  BACKUP_FILE="$(find "${BACKUP_DIR}" -maxdepth 1 -name "nexus_backup_*.dump" -type f | sort -r | head -n 1 || true)"
fi

if [[ -z "${BACKUP_FILE}" || ! -f "${BACKUP_FILE}" ]]; then
  echo "{\"status\": \"error\", \"message\": \"Backup file not found or invalid: ${BACKUP_FILE:-none}\"}" >&2
  exit 1
fi

# Validate SHA256 checksum if .sha256 file exists alongside backup
CHECKSUM_FILE="${BACKUP_FILE}.sha256"
if [[ -f "${CHECKSUM_FILE}" ]]; then
  BACKUP_DIR_OF_FILE="$(dirname "${BACKUP_FILE}")"
  BACKUP_BASE_NAME="$(basename "${BACKUP_FILE}")"
  if ! (cd "${BACKUP_DIR_OF_FILE}" && sha256sum -c "${BACKUP_BASE_NAME}.sha256" >/dev/null 2>&1); then
    echo "{\"status\": \"error\", \"message\": \"SHA256 checksum verification failed for ${BACKUP_FILE}.\"}" >&2
    exit 1
  fi
fi

# ==============================================================================
# MODE 1: TEST ISOLATED (Safe & Non-Destructive)
# ==============================================================================
if [[ "${TEST_ISOLATED}" == "true" ]]; then
  RANDOM_ID="$(date +%s)_$RANDOM"
  TEST_CONTAINER="nexus-restore-test-${RANDOM_ID}"
  TEST_VOLUME="nexus-restore-vol-${RANDOM_ID}"
  TEST_PORT="5439" # Ephemeral loopback port

  cleanup_test_container() {
    docker stop "${TEST_CONTAINER}" >/dev/null 2>&1 || true
    docker rm -v "${TEST_CONTAINER}" >/dev/null 2>&1 || true
    docker volume rm "${TEST_VOLUME}" >/dev/null 2>&1 || true
  }
  trap cleanup_test_container EXIT

  # Spawn isolated temporary container
  docker run -d \
    --name "${TEST_CONTAINER}" \
    -e POSTGRES_USER="${DB_USER}" \
    -e POSTGRES_PASSWORD="restore_test_password" \
    -e POSTGRES_DB="${DB_NAME}" \
    -v "${TEST_VOLUME}:/var/lib/postgresql/data" \
    postgres:15-alpine >/dev/null

  # Wait for isolated container to become healthy/ready
  RETRIES=30
  until docker exec "${TEST_CONTAINER}" pg_isready -U "${DB_USER}" -d "${DB_NAME}" >/dev/null 2>&1 || [[ "${RETRIES}" -eq 0 ]]; do
    sleep 0.5
    RETRIES=$((RETRIES - 1))
  done

  if [[ "${RETRIES}" -eq 0 ]]; then
    echo "{\"status\": \"error\", \"message\": \"Isolated PostgreSQL test container failed to initialize.\"}" >&2
    exit 1
  fi

  # Execute restore into isolated database
  if ! docker exec -i "${TEST_CONTAINER}" pg_restore -U "${DB_USER}" -d "${DB_NAME}" --clean --if-exists < "${BACKUP_FILE}" >/dev/null 2>&1; then
    # pg_restore might return warnings on clean/drop non-existent objects; verify data validity next
    true
  fi

  # ============================================================================
  # INTEGRITY & SCHEMA VALIDATION CHECKS
  # ============================================================================
  REQUIRED_TABLES=(
    "companies"
    "users"
    "appointments"
    "services"
    "professionals"
    "customers"
    "appointment_financial_items"
    "company_registration_requests"
    "tanto_faz_assignments"
    "tanto_faz_meta"
    "nexus_schema_migrations"
  )

  VALIDATION_ERRORS=()

  for table in "${REQUIRED_TABLES[@]}"; do
    EXISTS="$(docker exec "${TEST_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name='${table}';" || echo "0")"
    if [[ "${EXISTS}" != "1" ]]; then
      VALIDATION_ERRORS+=("Missing required table: ${table}")
    fi
  done

  # Verify migration count
  MIGRATIONS_COUNT="$(docker exec "${TEST_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT count(*) FROM nexus_schema_migrations;" 2>/dev/null || echo "0")"
  if [[ "${MIGRATIONS_COUNT}" -eq 0 ]]; then
    VALIDATION_ERRORS+=("nexus_schema_migrations is empty or unreadable.")
  fi

  # Verify appointments table integrity
  APPOINTMENTS_COUNT="$(docker exec "${TEST_CONTAINER}" psql -U "${DB_USER}" -d "${DB_NAME}" -tAc "SELECT count(*) FROM appointments;" 2>/dev/null || echo "0")"

  if [[ ${#VALIDATION_ERRORS[@]} -gt 0 ]]; then
    ERRORS_JSON="$(printf '%s\n' "${VALIDATION_ERRORS[@]}" | jq -R . | jq -s . 2>/dev/null || echo "[\"Validation error\"]")"
    echo "{\"status\": \"error\", \"message\": \"Schema integrity validation failed.\", \"errors\": ${ERRORS_JSON}}" >&2
    exit 1
  fi

  cat <<EOF
{
  "status": "success",
  "mode": "test_isolated",
  "backup_file": "$(basename "${BACKUP_FILE}")",
  "isolated_container": "${TEST_CONTAINER}",
  "schema_validated": true,
  "tables_checked": ${#REQUIRED_TABLES[@]},
  "migrations_count": ${MIGRATIONS_COUNT},
  "appointments_count": ${APPOINTMENTS_COUNT},
  "cleanup": "completed"
}
EOF
  exit 0
fi

# ==============================================================================
# MODE 2: FORCE TARGET RESTORE (Disaster Recovery Mode)
# ==============================================================================
if [[ "${CONFIRMED}" != "true" ]]; then
  echo "{\"status\": \"error\", \"message\": \"Target restore requires explicit --confirm flag to prevent accidental data overwrites.\"}" >&2
  exit 1
fi

if ! docker ps --format '{{.Names}}' | grep -q "^${FORCE_TARGET}$"; then
  echo "{\"status\": \"error\", \"message\": \"Target container ${FORCE_TARGET} is not running.\"}" >&2
  exit 1
fi

if ! docker exec -i "${FORCE_TARGET}" pg_restore -U "${DB_USER}" -d "${DB_NAME}" --clean --if-exists < "${BACKUP_FILE}"; then
  echo "{\"status\": \"error\", \"message\": \"Restore to target container ${FORCE_TARGET} failed.\"}" >&2
  exit 1
fi

cat <<EOF
{
  "status": "success",
  "mode": "disaster_recovery_target",
  "backup_file": "$(basename "${BACKUP_FILE}")",
  "target_container": "${FORCE_TARGET}",
  "database": "${DB_NAME}"
}
EOF
exit 0
