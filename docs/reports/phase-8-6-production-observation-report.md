# Relatório de Observação VPS e Validação — Fase 8.6 (Nexus)

Este relatório registra a implantação, observação e validação da **Fase 8.6** em produção na VPS Oracle. Ele detalha as verificações efetuadas pós-deploy, a análise de logs de mensageria e o plano de ação para a Fase 8.7.

---

## 1. Sincronização de Código e Deploy VPS

Seguindo o fluxo operacional de DevSecOps do Nexus:
1. O commit `0cbe39e feat: prepare legacy bot fallback retirement` contendo a consolidação da camada de roteamento foi enviado para `origin/master`.
2. A branch `production` foi atualizada com o merge das alterações e enviada ao repositório remoto (`origin/production`).
3. O deploy foi acionado automaticamente via GitHub Actions. O processo realizou:
   - Backup físico preventivo da base Postgres.
   - Sincronização de código e rebuild do container de API com as novas regras da Fase 8.6.
   - Execução de migrações e inicialização limpa da stack.

---

## 2. Validação Pós-Deploy

A validação foi conduzida utilizando o script automatizado [production-validation.sh](file:///home/shadows/Dev-Project/_Bots_/nexus/scripts/production-validation.sh) executado de dentro do host da VPS.

### Resultados da Homologação Remota:
- **Páginas de Acesso:** Landing page (`/`), login (`/login`) e signup (`/signup`) respondendo com status `200 OK`.
- **API Entry Layer:** `/api/public/platform-entry` ativa e retornando metadados corretos da Fase 8.6.
- **Tenant Sem Bot:** O status retornado para o gestor sem bot associado é `not_configured` (`isFallback: false`, `source: 'tenant_registry'`), ocultando completamente QR codes operacionais ou ações na interface.
- **Superadmin com Fallback Global:** A consulta com token superadmin resolveu corretamente o fallback de observação administrativa (`isFallback: true`, `source: 'global_fallback'`).
- **Estado de Containers e Lab:**
  - `nexus-frontend-1`, `nexus-api-1`, `nexus-worker-1`, `nexus-db-1` e `nexus-redis-1` em execução estável.
  - Instâncias de WhatsApp do laboratório (`tenant-a`, `tenant-b`, `tenant-c`) mantidas online no registry.

---

## 3. Inspeção e Rastreabilidade de Logs (Fase 8.6)

Foram inspecionadas as saídas do logger do backend executando a nova classe [BotRoutingService](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/botRoutingService.js) em cenários de roteamento e fallback:

### Cenário A: Fallback Permitido (`ALLOW_LEGACY_BOT_FALLBACK=true` e `BOT_INTERNAL_URL` definida)
Quando o sistema tenta encaminhar tráfego de mensageria para a rota legada (permitido temporariamente via flag):
- **Deprecation Warning:**
  ```text
  [DEPRECATION WARNING] Attempting to use legacy bot fallback path. Support for legacy bot will be retired in Phase 8.6. { companyId: 'missing-company', requestId: null }
  ```
- **Fallback Log:**
  ```text
  [ROUTING FALLBACK] No bot instance registered for company. Using BOT_INTERNAL_URL legacy fallback { companyId: 'missing-company', routingSource: 'legacy_env', targetUrl: 'http://fallback-url' }
  ```

### Cenário B: Fallback Bloqueado (Comportamento padrão na VPS)
Com a flag de fallback desativada/ausente, qualquer tentativa de mensageria para um tenant sem bot próprio é vetada no gateway:
- **Routing Failure Log:**
  ```text
  [ROUTING FAILURE] Legacy fallback blocked or company has no bot configured { companyId: 'blocked-company', routingSource: 'unavailable', requestId: null }
  ```
- **Erro de Chamada:** Retorna a exceção controlada `no_bot_instance_registered: BOT_NOT_CONFIGURED` com código `BOT_NOT_CONFIGURED`, impedindo que tráfego de outros tenants vaze ou dependa do bot legado.

---

## 4. Planejamento da Fase 8.7 — Legacy Bot Physical Retirement

Com o tráfego legado de fallback 100% sob controle e a camada de roteamento consolidada e auditada em produção, a Fase 8.6 está homologada e encerrada. Podemos prosseguir para a **Fase 8.7**, cujo escopo é a **aposentadoria física do bot legado**.

### Metas Estruturais da Fase 8.7

1. **Remoção de Arquivos e Código Obsoleto:**
   - Excluir o diretório físico `/bot` do repositório (com exceção do subdiretório `/bot/assets` que armazena mídias de corte/serviços necessárias à aplicação).
   - Remover arquivos de configuração específicos do bot legado, como `.env.bot`.
2. **Remoção do Container do Docker Compose:**
   - Excluir a declaração do serviço `bot` (que instanciava o `nexus-bot-1`) do arquivo principal [docker-compose.yml](file:///home/shadows/Dev-Project/_Bots_/nexus/docker-compose.yml).
   - Limpar dependências de build ou volumes herdados que faziam referência ao container unificado descontinuado.
3. **Atualização de Documentação e Runbooks:**
   - Ajustar o [safe-deploy-runbook.md](file:///home/shadows/Dev-Project/_Bots_/nexus/docs/deployment/safe-deploy-runbook.md) e guias operacionais para remover referências de build ou monitoramento do `nexus-bot-1`.
4. **Homologação e Testes Sem Regressão:**
   - Testar localmente e via pipeline que a stack sobe de forma limpa, sem warnings de imagens ausentes, mantendo a integridade dos bots tenant-aware ativos.
