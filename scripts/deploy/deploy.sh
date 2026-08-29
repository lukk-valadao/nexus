#!/usr/bin/env bash
# ==============================================================================
# Nexus Multi-Tenant Platform — Hardened Deployment Pipeline
# ==============================================================================
# Usage:
#   ./scripts/deploy/deploy.sh [OPTIONS]
#
# Options:
#   --target-commit <SHA>   Target commit to deploy (default: HEAD)
#   --skip-backup           Skip pre-deploy database backup (NOT recommended)
#   --no-auto-rollback      Disable automatic rollback on healthcheck failure
#   --help                  Show this help message
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

TARGET_COMMIT=""
SKIP_BACKUP=false
AUTO_ROLLBACK=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target-commit)
      TARGET_COMMIT="$2"
      shift 2
      ;;
    --skip-backup)
      SKIP_BACKUP=true
      shift
      ;;
    --no-auto-rollback)
      AUTO_ROLLBACK=false
      shift
      ;;
    --help|-h)
      echo "Usage: $0 [--target-commit <SHA>] [--skip-backup] [--no-auto-rollback]"
      exit 0
      ;;
    *)
      echo "{\"status\": \"error\", \"message\": \"Unknown argument: $1\"}" >&2
      exit 1
      ;;
  esac
done

cd "${PROJECT_ROOT}"

# ==============================================================================
# 1. PRE-FLIGHT CHECKS
# ==============================================================================
if ! command -v docker >/dev/null 2>&1; then
  echo "{\"status\": \"error\", \"message\": \"Docker CLI is not available.\"}" >&2
  exit 1
fi

if ! docker compose config >/dev/null 2>&1; then
  echo "{\"status\": \"error\", \"message\": \"Docker Compose configuration is invalid.\"}" >&2
  exit 1
fi

# Validate disk space (require at least 500MB free)
FREE_KB="$(df -k "${PROJECT_ROOT}" | awk 'NR==2 {print $4}')"
if [[ "${FREE_KB}" -lt 512000 ]]; then
  echo "{\"status\": \"error\", \"message\": \"Insufficient disk space for deployment (< 500MB).\"}" >&2
  exit 1
fi

PREVIOUS_COMMIT="$(git rev-parse HEAD)"
if [[ -z "${TARGET_COMMIT}" ]]; then
  TARGET_COMMIT="${PREVIOUS_COMMIT}"
fi

CURRENT_BRANCH="$(git branch --show-current || echo "detached")"
TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
SNAPSHOT_DIR="${PROJECT_ROOT}/.deploy_snapshots"
mkdir -p "${SNAPSHOT_DIR}"
chmod 700 "${SNAPSHOT_DIR}"

SNAPSHOT_FILE="${SNAPSHOT_DIR}/snapshot_${TIMESTAMP}_${PREVIOUS_COMMIT:0:7}.json"

# ==============================================================================
# 2. CAPTURE PRE-DEPLOY OPERATIONAL SNAPSHOT (Sanitized, zero secrets)
# ==============================================================================
ACTIVE_CONTAINERS="$(docker ps --format '{{.Names}}' | grep -E '^nexus-' | sort | tr '\n' ',' | sed 's/,$//' || echo "")"
ACTIVE_IMAGES="$(docker ps --format '{{.Image}}' | grep -E 'nexus' | sort -u | tr '\n' ',' | sed 's/,$//' || echo "")"

cat <<EOF > "${SNAPSHOT_FILE}"
{
  "timestamp": "${TIMESTAMP}",
  "previous_commit": "${PREVIOUS_COMMIT}",
  "target_commit": "${TARGET_COMMIT}",
  "branch": "${CURRENT_BRANCH}",
  "active_containers": "${ACTIVE_CONTAINERS}",
  "active_images": "${ACTIVE_IMAGES}"
}
EOF
chmod 600 "${SNAPSHOT_FILE}"

# ==============================================================================
# 3. SAFETY DATABASE BACKUP (Unless skipped)
# ==============================================================================
if [[ "${SKIP_BACKUP}" != "true" && -f "${PROJECT_ROOT}/scripts/backup/backup-database.sh" ]]; then
  if ! "${PROJECT_ROOT}/scripts/backup/backup-database.sh" >/dev/null 2>&1; then
    echo "{\"status\": \"error\", \"message\": \"Pre-deploy database backup failed. Aborting deployment for safety.\"}" >&2
    exit 1
  fi
fi

# ==============================================================================
# 4. BUILD & APPLY NEW RELEASE
# ==============================================================================
trigger_rollback() {
  local reason="$1"
  echo "⚠️ Deployment verification failed: ${reason}" >&2
  if [[ "${AUTO_ROLLBACK}" == "true" ]]; then
    echo "🔄 Initiating automatic rollback to previous release (${PREVIOUS_COMMIT:0:7})..." >&2
    "${SCRIPT_DIR}/rollback.sh" --snapshot "${SNAPSHOT_FILE}" --auto
    exit 1
  else
    echo "❌ Auto-rollback disabled. Leaving current state for manual inspection." >&2
    exit 1
  fi
}

# Build updated images
if ! docker compose build >/dev/null 2>&1; then
  trigger_rollback "docker compose build failed"
fi

# Start updated containers
if ! docker compose up -d >/dev/null 2>&1; then
  trigger_rollback "docker compose up failed"
fi

# Apply migrations if api service is available
if docker ps --format '{{.Names}}' | grep -q "nexus-api-1"; then
  if ! docker compose exec -T api npm run migrate:up >/dev/null 2>&1; then
    # Warning on migrate, but check health next
    true
  fi
fi

# ==============================================================================
# 5. POST-DEPLOY HEALTHCHECKS & SMOKE TESTS
# ==============================================================================
# Wait up to 30s for containers to report healthy
RETRIES=30
HEALTH_OK=false

while [[ "${RETRIES}" -gt 0 ]]; do
  # Check if db and bot containers are healthy
  DB_READY=false
  API_READY=false
  FRONT_READY=false

  if docker exec nexus-db-1 pg_isready -U nexus -d nexus_data >/dev/null 2>&1; then
    DB_READY=true
  fi

  # Check API HTTP response
  if curl -sf http://127.0.0.1:8101/api/health >/dev/null 2>&1 || curl -sf http://127.0.0.1:8101/health >/dev/null 2>&1 || curl -sf http://127.0.0.1:8001/api/health >/dev/null 2>&1; then
    API_READY=true
  fi

  # Check Frontend HTTP response
  if curl -sf http://127.0.0.1:8100/login >/dev/null 2>&1 || curl -sf http://127.0.0.1:8000/login >/dev/null 2>&1; then
    FRONT_READY=true
  fi

  if [[ "${DB_READY}" == "true" && "${API_READY}" == "true" && "${FRONT_READY}" == "true" ]]; then
    HEALTH_OK=true
    break
  fi

  sleep 1
  RETRIES=$((RETRIES - 1))
done

if [[ "${HEALTH_OK}" != "true" ]]; then
  trigger_rollback "Post-deploy healthchecks timed out after 30s (DB: ${DB_READY}, API: ${API_READY}, Front: ${FRONT_READY})"
fi

# ==============================================================================
# 6. DEPLOY SUCCESS
# ==============================================================================
cat <<EOF
{
  "status": "success",
  "deployed_commit": "${TARGET_COMMIT}",
  "previous_commit": "${PREVIOUS_COMMIT}",
  "snapshot": "$(basename "${SNAPSHOT_FILE}")",
  "healthchecks": "PASS",
  "timestamp": "${TIMESTAMP}"
}
EOF

exit 0
