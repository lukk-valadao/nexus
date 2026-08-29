#!/usr/bin/env bash
# ==============================================================================
# Nexus Multi-Tenant Platform — Automated Database Backup Script
# ==============================================================================
# Usage:
#   ./scripts/backup/backup-database.sh [OPTIONS]
#
# Options:
#   --backup-dir <dir>          Directory to store backups (default: ./backups)
#   --retention-days <days>     Number of days to keep backups (default: 7)
#   --db-container <container>  Container name (default: auto-detected nexus-db-1)
#   --help                      Show this help message
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

# Defaults
BACKUP_DIR="${PROJECT_ROOT}/backups"
RETENTION_DAYS=7
DB_CONTAINER=""
DB_USER="nexus"
DB_NAME="nexus_data"

# Parse CLI arguments
while [[ $# -gt 0 ]]; do
  case "$1" in
    --backup-dir)
      BACKUP_DIR="$2"
      shift 2
      ;;
    --retention-days)
      RETENTION_DAYS="$2"
      shift 2
      ;;
    --db-container)
      DB_CONTAINER="$2"
      shift 2
      ;;
    --help|-h)
      echo "Usage: $0 [--backup-dir <dir>] [--retention-days <days>] [--db-container <name>]"
      exit 0
      ;;
    *)
      echo "{\"status\": \"error\", \"message\": \"Unknown argument: $1\"}" >&2
      exit 1
      ;;
  esac
done

# Load environment configuration if available
if [[ -f "${PROJECT_ROOT}/.env.api" ]]; then
  DB_USER="$(grep '^DB_USER=' "${PROJECT_ROOT}/.env.api" | cut -d '=' -f2- | tr -d '\r"' || echo "${DB_USER}")"
  DB_NAME="$(grep '^DB_NAME=' "${PROJECT_ROOT}/.env.api" | cut -d '=' -f2- | tr -d '\r"' || echo "${DB_NAME}")"
elif [[ -f "${PROJECT_ROOT}/.env.db" ]]; then
  DB_USER="$(grep '^POSTGRES_USER=' "${PROJECT_ROOT}/.env.db" | cut -d '=' -f2- | tr -d '\r"' || echo "${DB_USER}")"
  DB_NAME="$(grep '^POSTGRES_DB=' "${PROJECT_ROOT}/.env.db" | cut -d '=' -f2- | tr -d '\r"' || echo "${DB_NAME}")"
fi

# Auto-detect DB container if not specified
if [[ -z "${DB_CONTAINER}" ]]; then
  DB_CONTAINER="$(docker ps --format '{{.Names}}' | grep -E '^nexus[-_]db[-_]1$|nexus.*db' | head -n 1 || true)"
fi

if [[ -z "${DB_CONTAINER}" ]]; then
  echo "{\"status\": \"error\", \"message\": \"PostgreSQL container not found or not running.\"}" >&2
  exit 1
fi

# Validate DB readiness
if ! docker exec "${DB_CONTAINER}" pg_isready -U "${DB_USER}" -d "${DB_NAME}" >/dev/null 2>&1; then
  echo "{\"status\": \"error\", \"message\": \"PostgreSQL database is not ready or connection failed.\"}" >&2
  exit 1
fi

# Ensure destination backup directory exists with restricted permissions
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP_FILENAME="nexus_backup_${DB_NAME}_${TIMESTAMP}.dump"
BACKUP_FILEPATH="${BACKUP_DIR}/${BACKUP_FILENAME}"
CHECKSUM_FILEPATH="${BACKUP_FILEPATH}.sha256"

# Execute pg_dump directly to file using custom binary format (-Fc)
if ! docker exec "${DB_CONTAINER}" pg_dump -U "${DB_USER}" -d "${DB_NAME}" -Fc > "${BACKUP_FILEPATH}"; then
  echo "{\"status\": \"error\", \"message\": \"pg_dump failed during execution.\"}" >&2
  rm -f "${BACKUP_FILEPATH}"
  exit 1
fi

# Restrict file permissions
chmod 600 "${BACKUP_FILEPATH}"

# Validate file existence and minimum reasonable size (> 1KB)
if [[ ! -s "${BACKUP_FILEPATH}" ]]; then
  echo "{\"status\": \"error\", \"message\": \"Backup file is empty or was not created.\"}" >&2
  rm -f "${BACKUP_FILEPATH}"
  exit 1
fi

FILE_SIZE="$(stat -c %s "${BACKUP_FILEPATH}" 2>/dev/null || stat -f %z "${BACKUP_FILEPATH}" 2>/dev/null || echo 0)"
if [[ "${FILE_SIZE}" -lt 1024 ]]; then
  echo "{\"status\": \"error\", \"message\": \"Backup file is smaller than minimum expected size (got ${FILE_SIZE} bytes).\"}" >&2
  rm -f "${BACKUP_FILEPATH}"
  exit 1
fi

# Verify format integrity with pg_restore list check inside container
if ! docker exec -i "${DB_CONTAINER}" pg_restore -l < "${BACKUP_FILEPATH}" >/dev/null 2>&1; then
  echo "{\"status\": \"error\", \"message\": \"Backup file format validation failed via pg_restore check.\"}" >&2
  rm -f "${BACKUP_FILEPATH}"
  exit 1
fi

# Generate SHA256 checksum
(cd "${BACKUP_DIR}" && sha256sum "${BACKUP_FILENAME}" > "${CHECKSUM_FILEPATH}")
chmod 600 "${CHECKSUM_FILEPATH}"

# Apply Retention Policy (clean up old .dump and .sha256 files)
CLEANED_COUNT=0
if [[ "${RETENTION_DAYS}" -gt 0 ]]; then
  while IFS= read -r old_file; do
    if [[ -n "${old_file}" && -f "${old_file}" ]]; then
      rm -f "${old_file}" "${old_file}.sha256"
      CLEANED_COUNT=$((CLEANED_COUNT + 1))
    fi
  done < <(find "${BACKUP_DIR}" -maxdepth 1 -name "nexus_backup_${DB_NAME}_*.dump" -type f -mtime +"${RETENTION_DAYS}")
fi

CHECKSUM="$(cut -d ' ' -f1 "${CHECKSUM_FILEPATH}")"

cat <<EOF
{
  "status": "success",
  "database": "${DB_NAME}",
  "container": "${DB_CONTAINER}",
  "backup_file": "${BACKUP_FILENAME}",
  "backup_path": "${BACKUP_FILEPATH}",
  "size_bytes": ${FILE_SIZE},
  "sha256": "${CHECKSUM}",
  "retention_days": ${RETENTION_DAYS},
  "cleaned_old_backups": ${CLEANED_COUNT},
  "timestamp": "${TIMESTAMP}"
}
EOF

exit 0
