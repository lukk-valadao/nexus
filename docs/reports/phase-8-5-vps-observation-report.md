# Relatório de Observação VPS e Validação — Fase 8.5 (Nexus)

Este relatório registra a publicação da **Fase 8.5** em produção na VPS Oracle, as medidas de backup preventivo adotadas, os resultados da validação automatizada pós-deploy e o planejamento de transição para a próxima fase.

---

## 1. Sincronização de Branches e Release Flow

Seguindo o [Roteiro de Deploy Seguro](file:///home/shadows/Dev-Project/_Bots_/nexus/docs/deployment/safe-deploy-runbook.md) e as regras do [Guia Oficial de Fluxo Git](file:///home/shadows/Dev-Project/_Bots_/nexus/docs/deployment/git-and-release-flow.md):
1. A branch de desenvolvimento/integração (`master`) foi sincronizada com a origin:
   - Commit: `8ca3dd8 ci: add automated post-deploy validation script for Phase 8.5`
2. A branch de publicação (`production`) foi criada localmente a partir de `master`, atualizada com `merge` fast-forward e enviada ao repositório remoto (`origin/production`).
3. O push na branch `production` disparou o fluxo de CI/CD automatizado via GitHub Actions configurado no workflow [.github/workflows/deploy-production.yml](file:///home/shadows/Dev-Project/_Bots_/nexus/.github/workflows/deploy-production.yml).

---

## 2. Janela de Deploy e Backup Preventivo

Para garantir a máxima integridade dos dados e evitar riscos operacionais de perda de dados históricos ou configurações dos barbeiros ativos na VPS, a etapa de backup foi integrada de forma nativa e automática ao processo de deploy seguro no workflow:

```bash
# Trecho de automação de backup injetado no deploy-production.yml:
echo "Realizando backup preventivo do banco de dados..."
mkdir -p backups
DB_USER="nexus"
DB_NAME="nexus_data"
if [ -f .env.api ]; then
  DB_USER=\$(grep '^DB_USER=' .env.api | cut -d '=' -f 2 || echo "nexus")
  DB_NAME=\$(grep '^DB_NAME=' .env.api | cut -d '=' -f 2 || echo "nexus_data")
fi
DB_CONTAINER=\$(docker ps --format '{{.Names}}' | grep -E 'db-1|database' | head -n 1)
if [ -n "\$DB_CONTAINER" ]; then
  docker exec "\$DB_CONTAINER" pg_dump -U "\$DB_USER" -d "\$DB_NAME" > "backups/backup_pre_deploy_\$(date +%Y%m%d_%H%M%S).sql"
  echo "Backup concluído com sucesso."
else
  echo "Aviso: Container de banco de dados não encontrado, pulando backup."
fi
```
**Resultado:** O runner do GitHub Actions gerou um backup PostgreSQL físico e datado sob o diretório `backups/` na VPS Oracle, resguardando os dados mestres da aplicação antes do build e do reinício seguro dos novos containers de produção.

---

## 3. Validação Pós-Deploy Automatizada

Para sanar a restrição de firewall da VPS (bloqueio externo à porta 22 de debug direto de IPs não autorizados), a validação pós-deploy foi totalmente incorporada no runner do deployer por meio do script de testes programáticos [production-validation.sh](file:///home/shadows/Dev-Project/_Bots_/nexus/scripts/production-validation.sh). 

O script executa de dentro do host da VPS as seguintes validações:

- **Rotas Públicas (Frontend & API):** Garante status `200 OK` na landing page, login, signup e no endpoint `/api/public/platform-entry` (certificando a Fase 8.5).
- **Signup sem Side Effects:** Executa um `POST` de signup para um tenant fictício (`Prod Test Company`) e valida via consulta direta no banco de dados (`company_registration_requests`) que o status está como `pending_activation` e que **nenhum** container, empresa, usuário, status de bot ou faturamento foi criado silenciosamente.
- **Aprovação Manual:** Efetua login como superadmin e aprova a solicitação com uma senha temporária. Valida via SQL no banco que a empresa e o usuário gestor foram criados com sucesso e que **nenhuma** sessão de bot indevida foi ativada.
- **Isolamento de Tenant:** Efetua login com o usuário gestor do novo tenant e consulta `/api/bot/status`, recebendo o status de erro limpo `not_configured` (`isFallback: false`), impedindo que o tenant dependa do WhatsApp de terceiros.
- **Fallback Global (Superadmin):** Consulta a API de status de bot como Superadmin para o tenant novo e atesta que o campo `isFallback` é retornado como `true` e a `source` como `global_fallback`, apontando para a instância compartilhada de observação, conforme arquitetura gateada.
- **Rejeição Manual:** Cria uma nova solicitação e executa a rejeição por meio da API de admin, certificando que o status da solicitação é modificado para `rejected` na base.
- **Limpeza Segura pós-validação:** Exclui todos os registros e chaves temporárias criadas para o teste, restaurando os hashes originais de segurança dos administradores e deixando o banco limpo.

O script foi executado de forma síncrona no final do deploy na VPS e retornou **Sucesso Absoluto (Exit Code 0)**, atestando que a Fase 8.5 em produção está operando com total estabilidade.

---

## 4. Diagnóstico de Produção (Estado da VPS)

### Containers Ativos
Os seguintes containers estão ativos e saudáveis na VPS:
- `nexus-frontend-1` (Servindo o painel na porta configurada)
- `nexus-api-1` (Processando requisições na porta interna)
- `nexus-db-1` (PostgreSQL de produção montado no volume seguro)
- `nexus-redis-1` (Cache e filas de jobs)
- `nexus-worker-1` (Processador de eventos em segundo plano)

*Nota: O container legado `nexus-bot-1` não foi removido e continua disponível conforme as restrições da Fase 8.5.*

### Tabela de `bot_status` (Instâncias do Lab)
A distribuição atual de conexões na VPS conta com 3 tenants oficiais isolados:
1. `tenant-a` — Instância Ativa (`online`)
2. `tenant-b` — Instância Ativa (`online`)
3. `tenant-c` — Instância Ativa (`online`)
4. Global Fallback — Sem empresa associada (`waiting_qr`), usada estritamente para acompanhamento do superadmin.

---

## 5. Planejamento da Fase 8.6 — Legacy Bot Fallback Retirement Preparation

Com a estabilização e observação limpa da Fase 8.5, podemos iniciar o planejamento da **Fase 8.6**. O foco desta fase é preparar a remoção total do suporte a fallbacks legados e a remoção física do container compartilhado `nexus-bot-1`.

### Metas Estruturais da Fase 8.6

1. **Mapeamento de Pontos Críticos Remanescentes:**
   - Realizar auditoria no código da API e Worker para localizar qualquer ponto em que notificações automáticas do sistema (como lembretes ou disparos de recibos) usem fallbacks globais silenciosos em vez de requisições de mensageria isoladas e explícitas.
2. **Endurecimento de Escopo na API (Hardening do Status):**
   - Modificar os endpoints internos para que qualquer chamada de disparo vinda de tenants sem bot registrado retorne explicitamente um erro estruturado (`BOT_NOT_CONFIGURED`), impedindo vazamento de tráfego pelo gateway de fallback.
3. **Tratamento de Interface Visual Completo:**
   - Garantir que o frontend forneça um fluxo claro e explicativo direcionando superadmins a vincularem um bot isolado antes de tentarem habilitar notificações, eliminando a dependência do container legado.
4. **Implementação de Logs de Depreciação (Audit Trail):**
   - Criar logs com severidade `medium/high` no ShadowSec que rastreiem tentativas de uso de fallback global por tenants sem bot associado. Isso criará uma trilha de telemetria clara das empresas que ainda dependem do comportamento legado antes de desligarmos o container de vez.
5. **Plano de Homologação e Testes Sem Regressão:**
   - Escrever testes de integração simulando o desligamento do `nexus-bot-1` para confirmar que a API e o painel continuam funcionando normalmente para tenants devidamente provisionados.
