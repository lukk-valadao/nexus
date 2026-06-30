#!/bin/bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="${COMPOSE_FILE:-$ROOT_DIR/docker-compose.yml}"

if ! command -v docker >/dev/null 2>&1; then
  echo "docker não está disponível no PATH." >&2
  exit 1
fi

COMPOSE_ARGS=()
if [ "$#" -gt 0 ]; then
  COMPOSE_ARGS=("$@")
else
  if [ ! -f "$COMPOSE_FILE" ]; then
    echo "Arquivo compose não encontrado: $COMPOSE_FILE" >&2
    exit 1
  fi
  COMPOSE_ARGS=(-f "$COMPOSE_FILE")
fi

CONFIG_OUTPUT="$(docker compose "${COMPOSE_ARGS[@]}" config)"
SERVICES="$(printf '%s\n' "$CONFIG_OUTPUT" | docker compose "${COMPOSE_ARGS[@]}" config --services)"

scan_live_refs() {
  local base_args=(
    -n
    -I
    -E
    'BOT_INTERNAL_URL|ALLOW_LEGACY_BOT_FALLBACK|http://bot:|legacy_bot_container|nexus-bot-1'
    -- .env.example docker-compose.yml docker-compose.bot-lab.yml api/src frontend/src scripts docs/deployment docs/operations
    ':(exclude)api/src/__tests__'
    ':(exclude)scripts/check-no-legacy-bot.sh'
    ':(exclude)docs/operations/phase-8-7-rollback-checklist.md'
  )

  git grep "${base_args[@]}" || true
}

if echo "$SERVICES" | grep -qx 'bot'; then
  echo "Falha: o serviço legado 'bot' reapareceu em $COMPOSE_FILE." >&2
  exit 1
fi

if printf '%s\n' "$CONFIG_OUTPUT" | grep -Eq 'BOT_INTERNAL_URL|http://bot:|container_name:[[:space:]]*nexus-bot-1'; then
  echo "Falha: o compose renderizado ainda contém configuração legada de bot." >&2
  exit 1
fi

if docker ps -a --format '{{.Names}}' | grep -qx 'nexus-bot-1'; then
  echo "Falha: o container legado 'nexus-bot-1' ainda existe no host." >&2
  exit 1
fi

if [ -f "$ROOT_DIR/.env.api" ] && grep -Eq '^BOT_INTERNAL_URL=' "$ROOT_DIR/.env.api"; then
  echo "Falha: .env.api ainda define BOT_INTERNAL_URL, que está obsoleto no estado pós-legado." >&2
  exit 1
fi

LIVE_REFS="$(scan_live_refs)"
if [ -n "$LIVE_REFS" ]; then
  echo "Falha: referências legadas encontradas em código ou documentação operacional ativa:" >&2
  printf '%s\n' "$LIVE_REFS" >&2
  exit 1
fi

echo "OK: compose, ambiente local e docs operacionais ativos estão sem referências legadas perigosas."
