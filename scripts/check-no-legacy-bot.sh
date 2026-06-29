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

SERVICES="$(docker compose "${COMPOSE_ARGS[@]}" config --services)"

if echo "$SERVICES" | grep -qx 'bot'; then
  echo "Falha: o serviço legado 'bot' reapareceu em $COMPOSE_FILE." >&2
  exit 1
fi

if docker ps -a --format '{{.Names}}' | grep -qx 'nexus-bot-1'; then
  echo "Falha: o container legado 'nexus-bot-1' ainda existe no host." >&2
  exit 1
fi

echo "OK: compose sem serviço legado 'bot' e host sem container 'nexus-bot-1'."
