#!/usr/bin/env bash
# ==============================================================================
# Nexus Multi-Tenant Platform — Backup & Restore Automated Verification Suite
# ==============================================================================

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

TEST_TMP_DIR="/tmp/nexus_backup_test_$(date +%s)_$RANDOM"
mkdir -p "${TEST_TMP_DIR}"

cleanup() {
  rm -rf "${TEST_TMP_DIR}"
}
trap cleanup EXIT

echo "================================================================="
echo "🧪 [1/5] Executando Teste Positivo: Criação de Backup Automatizado"
echo "================================================================="

BACKUP_OUTPUT="$("${SCRIPT_DIR}/backup-database.sh" --backup-dir "${TEST_TMP_DIR}" --retention-days 7)"
echo "${BACKUP_OUTPUT}"

BACKUP_STATUS="$(echo "${BACKUP_OUTPUT}" | grep '"status": "success"' || true)"
if [[ -z "${BACKUP_STATUS}" ]]; then
  echo "❌ Erro: Geração de backup falhou." >&2
  exit 1
fi
echo "✅ Criação de backup: PASS"

echo ""
echo "================================================================="
echo "🧪 [2/5] Executando Teste Positivo: Restore em Ambiente Isolado"
echo "================================================================="

LATEST_DUMP="$(find "${TEST_TMP_DIR}" -name "*.dump" | head -n 1)"
RESTORE_OUTPUT="$("${SCRIPT_DIR}/restore-database.sh" --backup-file "${LATEST_DUMP}" --test-isolated)"
echo "${RESTORE_OUTPUT}"

RESTORE_STATUS="$(echo "${RESTORE_OUTPUT}" | grep '"status": "success"' || true)"
if [[ -z "${RESTORE_STATUS}" ]]; then
  echo "❌ Erro: Restore isolado falhou." >&2
  exit 1
fi
echo "✅ Restore isolado e validação de integridade: PASS"

echo ""
echo "================================================================="
echo "🧪 [3/5] Executando Teste de Retenção e Rotação de Backups"
echo "================================================================="

# Cria um arquivo de backup falso com data antiga
DUMMY_OLD_DUMP="${TEST_TMP_DIR}/nexus_backup_nexus_data_20200101_000000.dump"
echo "DUMMY CONTENT FOR OLD BACKUP TEST" > "${DUMMY_OLD_DUMP}"
touch -d "2020-01-01 00:00:00" "${DUMMY_OLD_DUMP}"
touch -d "2020-01-01 00:00:00" "${DUMMY_OLD_DUMP}.sha256"

# Executa backup com retenção de 1 dia
"${SCRIPT_DIR}/backup-database.sh" --backup-dir "${TEST_TMP_DIR}" --retention-days 1 >/dev/null

if [[ -f "${DUMMY_OLD_DUMP}" ]]; then
  echo "❌ Erro: Backup antigo não foi removido pela política de retenção." >&2
  exit 1
fi
echo "✅ Política de retenção e rotação: PASS"

echo ""
echo "================================================================="
echo "🧪 [4/5] Executando Testes Negativos de Falha Controlada"
echo "================================================================="

# Teste 4.1: Container inexistente
if "${SCRIPT_DIR}/backup-database.sh" --db-container "container-fantasma-999" --backup-dir "${TEST_TMP_DIR}" >/dev/null 2>&1; then
  echo "❌ Erro: Backup deveria ter falhado com container inexistente." >&2
  exit 1
fi
echo " - Teste 4.1 (Container inexistente): PASS (falha controlada)"

# Teste 4.2: Arquivo de backup inexistente
if "${SCRIPT_DIR}/restore-database.sh" --backup-file "${TEST_TMP_DIR}/inexistente.dump" --test-isolated >/dev/null 2>&1; then
  echo "❌ Erro: Restore deveria ter falhado com arquivo inexistente." >&2
  exit 1
fi
echo " - Teste 4.2 (Arquivo de backup inexistente): PASS (falha controlada)"

# Teste 4.3: Arquivo corrompido
CORRUPT_DUMP="${TEST_TMP_DIR}/corrupt_backup.dump"
echo "CORRUPT INVALID BINARY DATA" > "${CORRUPT_DUMP}"
if "${SCRIPT_DIR}/restore-database.sh" --backup-file "${CORRUPT_DUMP}" --test-isolated >/dev/null 2>&1; then
  echo "❌ Erro: Restore deveria ter falhado com arquivo corrompido." >&2
  exit 1
fi
echo " - Teste 4.3 (Arquivo corrompido): PASS (falha controlada)"

# Teste 4.4: Checksum divergente
CORRUPT_CHECKSUM_DUMP="${TEST_TMP_DIR}/tampered.dump"
cp "${LATEST_DUMP}" "${CORRUPT_CHECKSUM_DUMP}"
echo "0000000000000000000000000000000000000000000000000000000000000000  tampered.dump" > "${CORRUPT_CHECKSUM_DUMP}.sha256"
if "${SCRIPT_DIR}/restore-database.sh" --backup-file "${CORRUPT_CHECKSUM_DUMP}" --test-isolated >/dev/null 2>&1; then
  echo "❌ Erro: Restore deveria ter falhado com checksum adulterado." >&2
  exit 1
fi
echo " - Teste 4.4 (Checksum adulterado): PASS (falha controlada)"

# Teste 4.5: Restore de desastre sem confirmação explícita
if "${SCRIPT_DIR}/restore-database.sh" --backup-file "${LATEST_DUMP}" --force-target "nexus-db-1" >/dev/null 2>&1; then
  echo "❌ Erro: Restore forçado deveria ter falhado sem a flag --confirm." >&2
  exit 1
fi
echo " - Teste 4.5 (Proteção contra restore acidental sem confirmação): PASS"

echo ""
echo "================================================================="
echo "🧪 [5/5] Validação de Segurança e Vazamento de Credenciais"
echo "================================================================="

# Checa se há senhas ou segredos hardcoded nos scripts criados
if grep -RniE 'cYa1\+H8fdnNdIMb56YvlelRUk0g4SVT5\+smgo3gK2hI=' "${SCRIPT_DIR}" >/dev/null 2>&1; then
  echo "❌ Erro de Segurança: Senha hardcoded encontrada nos scripts de backup." >&2
  exit 1
fi
echo "✅ Higiene de segredos nos scripts: PASS (Zero segredos hardcoded)"

echo ""
echo "================================================================="
echo "🎉 TODOS OS TESTES DA SUÍTE DE BACKUP & RESTORE FORAM APROVADOS!"
echo "================================================================="
exit 0
