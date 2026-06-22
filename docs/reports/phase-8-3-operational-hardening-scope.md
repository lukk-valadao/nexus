# Relatório de Escopo — Fase 8.3 — Multi-Bot Operational Hardening

## 1. Introdução e Contexto

A Fase 8.2 validou com sucesso o runtime multi-bot em ambiente de laboratório, isolando instâncias através da chave lógica `companyId + botInstanceId`, com armazenamento persistido segregado e portas HTTP internas independentes.

No entanto, a auditoria pós-8.2 concluiu que o sistema ainda opera com um modelo mental de "bot único" no que tange à integração API -> Bot. Para viabilizar um futuro onboarding SaaS seguro, é necessário transformar essas instâncias isoladas em um conjunto administrável, descobrivel e observável. 

Este relatório mapeia os pontos de integração direta, avalia os riscos operacionais, propõe uma arquitetura mínima para o **Bot Instance Registry** e **Bot Discovery**, e detalha o plano de execução da Fase 8.3.

---

## 2. Mapeamento de Pontos Hardcoded e Legados

### 2.1 Integração API -> Bot (Chamadas Diretas)

1. **Envio de Notificações Profissionais (Dispatch)**
   * **Arquivo**: [ProfessionalAppointmentNotificationService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/ProfessionalAppointmentNotificationService.js#L463-L479)
   * **Ponto Hardcoded**:
     ```javascript
     const botInternalUrl = this.env.BOT_INTERNAL_URL || 'http://bot:3010/internal/professional-notifications';
     ```
   * **Problema**: A URL de destino é estática. A API envia o cabeçalho `x-bot-instance-id` vindo de sua própria configuração de ambiente (`this.env.BOT_INSTANCE_ID || 'bot-primary'`), em vez de descobrir o destino real e dinâmico com base no `company_id` do agendamento.

2. **Invalidação de Cache de Configurações**
   * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js#L912-L928)
   * **Ponto Hardcoded**:
     ```javascript
     const internalPort = Number(process.env.BOT_INTERNAL_PORT || 3010);
     // ...
     const response = await fetch(`http://bot:${internalPort}/internal/settings/cache/invalidate`, { ... });
     ```
   * **Problema**: O host `bot` e a porta interna são assumidos como estáticos (obtidos do processo da API). Numa arquitetura multi-bot, as requisições de invalidade de cache precisam ser enviadas especificamente para o container/host do respectivo tenant, nas suas respectivas portas de escuta.

### 2.2 Endpoints Legados de Operação Administrativa

1. **Consulta de Status: `/api/bot/status`**
   * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js#L2817-L2846)
   * **Problema**: Embora o endpoint aceite parâmetros de query para filtrar por tenant/instância, ele executa um fallback incondicional para `SELECT * FROM bot_status WHERE id = 1` caso os parâmetros estejam ausentes.

2. **Inspeção de Container: `/api/bot/container-status`**
   * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js#L2849-L2868)
   * **Problema**: A API executa `getComposeContainer('bot')` para inspecionar o estado do container. O nome do serviço `'bot'` é fixo, o que causa erro (`Container not found`) ou retorna o status apenas do container primário no ambiente multi-bot (onde existem múltiplos containers como `bot_tenant_a` e `bot_tenant_b`).

3. **Controle de Ciclo de Vida: `/api/bot/control`**
   * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js#L2870-L2890)
   * **Problema**: Semelhante ao endpoint de status, faz uso de `getComposeContainer('bot')` para comandar ações de `start`, `stop` e `restart`, afetando apenas o serviço legacy global.

4. **Operações Globais de Sistema: `/api/system/control`**
   * **Arquivo**: [server.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/server.js#L2893-L2950)
   * **Problema**: As ações de `wipe` e `wipe_users` realizam truncagem de tabelas e forçam o reinício do container usando `getComposeContainer('bot')`. Não há granularidade para limpar o cache ou reiniciar instâncias específicas associadas a tenants.

### 2.3 Fontes Atuais de Status

1. **Tabela `bot_status` no PostgreSQL**
   * Contém as colunas `company_id`, `bot_instance_id`, `status`, `health`, `runtime`, `session_path` e `internal_port`.
   * **Problema**: Não registra o endereço ou hostname interno da rede Docker no qual o container do bot está respondendo (ex: `bot_tenant_a`), limitando a capacidade da API de realizar chamadas HTTP dinâmicas.

2. **Endpoint `/health` Local do Bot**
   * Exposto individualmente por cada container do bot na porta interna configurada.
   * **Problema**: A API não consome este endpoint de forma agregada ou sistemática; o status só é lido pelo mecanismo de healthcheck do Docker Compose.

3. **Docker Container Status**
   * Controlado via `/var/run/docker.sock` pela API.
   * **Problema**: Sem o mapeamento lógico das labels dos containers, a API fica dependente do nome exato do serviço do Compose.

### 2.4 Fallbacks Legados Ativos

* **Fallback `bot_status.id = 1`**: Mantido na escrita do bot (`DatabaseService.js:updateBotStatus`) e leitura (`DatabaseService.js:getBotStatus` e `/api/bot/status`), gerando logs poluídos e ocultando incompatibilidades de banco de dados em ambientes não atualizados.
* **`DEFAULT_COMPANY_ID` / `BOT_DEFAULT_COMPANY_ID`**: Aceitos pelo `BotTenantContext.js` em modo de compatibilidade silenciosa.
* **`ADMIN_API_KEY`**: Chave global compartilhada usada como fallback operacional na ausência de segredos com escopo definido.

---

## 3. Riscos Identificados

1. **Roteamento Incorreto de Mensagens (Misfire / Data Leak)**
   * **Risco**: Se a API direcionar todas as notificações e invalidações de cache para o endpoint hardcoded (`http://bot:3010`), o bot associado àquela porta (ex: bot do Tenant A) receberá mensagens que pertencem ao Tenant B. Isso pode resultar no envio de notificações com dados confidenciais através do chip de WhatsApp incorreto.
2. **Indisponibilidade Operacional Administrativa**
   * **Risco**: Falha nas ações de controle e monitoramento no painel de administração (Frontend) sobre os containers individuais. Administradores não conseguirão reiniciar ou ler o status real de uma instância secundária travada.
3. **Persistência de Status "Fantasma" (Stale Instances)**
   * **Risco**: Se um container de bot morrer repentinamente ou for derrubado pelo Docker daemon, seu registro na tabela `bot_status` continuará marcado como `'online'`, pois o sistema não possui verificação dinâmica de expiração do tempo de atividade (Heartbeat).
4. **Vazamento e Superfície de Ataque Ampliada**
   * **Risco**: O reaproveitamento da `ADMIN_API_KEY` global para autenticação interna de múltiplos bots expõe todos os tenants caso uma única instância seja violada e seu ambiente comprometido.

---

## 4. Proposta de Arquitetura Mínima

A arquitetura para a Fase 8.3 baseia-se em dois componentes centrais: **Bot Instance Registry** (Banco de Dados) e **Bot Discovery** (Lógica na API).

### 4.1 Bot Instance Registry (Model Mínimo)

A tabela `bot_status` será estendida para suportar metadados de rede dinâmica e controle administrativo. A estrutura passará a contemplar:

| Campo | Tipo | Descrição |
| :--- | :--- | :--- |
| `company_id` | UUID | Identificador do Tenant (Chave primária composta) |
| `bot_instance_id` | VARCHAR(120) | Identificador lógico da instância (Chave primária composta) |
| `status` | VARCHAR(30) | Estado lógico (`starting`, `waiting_qr`, `online`, `offline`) |
| `health` | VARCHAR(30) | Saúde lógica calculada (`healthy`, `degraded`, `stale`, `dead`) |
| `runtime` | VARCHAR(80) | Identificador do tipo de runtime (ex: `'message-router'`) |
| `session_path` | TEXT | Caminho físico persistido da sessão no filesystem |
| `internal_host` | VARCHAR(120) | **(Novo)** Nome de rede interno/Hostname do container (ex: `bot_tenant_a`) |
| `internal_port` | INTEGER | Porta em que o HTTP interno escuta (ex: `3010`) |
| `last_seen` / `last_heartbeat` | TIMESTAMP | Registro de data/hora do último heartbeat enviado pelo bot |
| `last_update` | TIMESTAMP | Data/hora da última alteração de estado |
| `enabled` | BOOLEAN | **(Novo)** Controle administrativo. Se `false`, o roteamento para este bot é bloqueado |

### 4.2 Bot Discovery Service na API

Um serviço central na API (`BotDiscoveryService`) executará a resolução de endereços:

1. **Input**: `companyId` (obrigatório) e `botInstanceId` (opcional).
2. **Lógica de Seleção**:
   * Consulta a tabela `bot_status` procurando correspondência ativa.
   * Filtra por `enabled = true`.
   * Avalia a saúde temporal: se `CURRENT_TIMESTAMP - last_seen` for superior a **60 segundos** (threshold de expiração), a instância é considerada **stale** e desconsiderada para tráfego ativo de rede.
3. **Output**: Retorna a URL base formatada: `http://{internal_host}:{internal_port}`.
4. **Tratamento de Erros**: Se nenhuma instância válida for localizada, retorna erro operacional explícito (`BOT_NOT_FOUND` ou `BOT_OFFLINE`), evitando qualquer fallback silencioso para hosts fictícios.

### 4.3 Resolução Docker por Labels

Para desvincular a API do controle rígido de nomes de serviços do Compose, usaremos o mapeamento de Labels do Docker:

1. Cada container no `docker-compose.bot-lab.yml` receberá as labels identificadoras:
   ```yaml
   labels:
     - "nexus.company_id=11111111-1111-4111-8111-111111111111"
     - "nexus.bot_instance_id=tenant-a"
   ```
2. A API utilizará a biblioteca Docker interna para listar e filtrar containers com base nessas duas labels.
3. O controle do ciclo de vida (`start`, `stop`, `restart`) de instâncias específicas passará a atuar diretamente sobre os IDs de container resolvidos pelas labels.

---

## 5. Entregas Recomendadas (Fase 8.3)

### Módulo 1: Database Registry & Configurações de Rede (Infra)
* **Migration**: Adicionar campos `internal_host` (VARCHAR) e `enabled` (BOOLEAN, default true) na tabela `bot_status`.
* **Configuração de Ambiente**: Ajustar `docker-compose.bot-lab.yml` para expor a variável `BOT_INTERNAL_HOST` para os containers do bot e adicionar as respectivas labels Docker.

### Módulo 2: Mecanismo de Heartbeat Loop (Bot)
* **Periodic Heartbeat**: Desenvolver uma tarefa recorrente dentro do startup do bot que execute a cada 30 segundos, atualizando as colunas `last_seen` e `health` no banco.
* **Persistência de Rede**: Atualizar o método `updateBotStatus` no bot para ler `BOT_INTERNAL_HOST` e salvá-lo no registro de status.

### Módulo 3: Bot Discovery & Roteamento Dinâmico (API)
* **Módulo `BotDiscoveryService`**: Desenvolver a classe na API responsável por consultar, validar o tempo de atividade (threshold de 60s) e retornar o endpoint dinâmico.
* **Refatoração do Dispatch**: Substituir o uso da variável `BOT_INTERNAL_URL` no serviço de envio de notificações profissionais pelo endpoint retornado do discovery.
* **Refatoração de Cache**: Alterar a invalidação de cache de configurações para resolver dinamicamente o endpoint do bot afetado antes de efetuar a chamada HTTP.

### Módulo 4: Endpoints de Gestão Operacional Multitenant (API & Frontend)
* **Docker Controller Reformulado**: Reescrever a rotina de controle para obter os containers Docker com base nas labels `nexus.company_id` e `nexus.bot_instance_id`.
* **Endpoints Robustos**:
  * `/api/bot/status` -> Buscar dados no Registry sem fallback legado para `id = 1` (caso `companyId` seja informado).
  * `/api/bot/container-status` -> Adaptado para buscar container por label.
  * `/api/bot/control` -> Direcionar comandos de início/parada com isolamento do container correto.
* **Inventário Central**: Criar o endpoint `/api/bot/instances` para retornar a lista de todas as instâncias cadastradas, indicando tempo de inatividade (stale verification).

### Módulo 5: Segurança e Guardrails
* **Endurecimento de Credenciais**:
  * Logar avisos de auditoria severos caso a API ou os Bots inicializem utilizando a `ADMIN_API_KEY` global em vez do registro JSON estruturado `INTERNAL_API_KEYS_JSON`.
  * Emitir avisos se a `SESSION_ENCRYPTION_KEY` estiver ausente no ambiente do bot.

---

## 6. Ordem Segura de Implementação

1. **Etapa 1: Infraestrutura de Banco e Compose**
   * Aplicar migration adicionando `internal_host` e `enabled`.
   * Alterar `docker-compose.bot-lab.yml` inserindo labels e a variável `BOT_INTERNAL_HOST` correspondente ao nome do serviço de cada tenant.
2. **Etapa 2: Heartbeat no Bot**
   * Escrever e integrar o loop de heartbeat periódico no startup do bot.
   * Validar se os containers do laboratório atualizam o banco de dados com seus respectivos hostnames internos e portas.
3. **Etapa 3: Discovery Service na API**
   * Escrever a classe `BotDiscoveryService`.
   * Criar testes unitários assegurando o cálculo do status `stale` (heartbeat expirado).
4. **Etapa 4: Integração de Roteamento**
   * Atualizar `ProfessionalAppointmentNotificationService.js` para usar o Discovery Service.
   * Atualizar o fluxo de invalidação de cache de configurações.
5. **Etapa 5: Resolução Docker por Labels**
   * Reescrever a busca de containers em `server.js` de modo a filtrar pelas labels Docker.
   * Atualizar `/api/bot/container-status`, `/api/bot/control` e o wipe do `/api/system/control`.
6. **Etapa 6: Inventário de Instâncias e Depreciação de Fallbacks**
   * Desenvolver `/api/bot/instances`.
   * Desativar os fallbacks de compatibilidade silenciosos, gerando falha explícita se os dados operacionais estiverem mal formados.

---

## 7. Critérios de Aceite (Definição de Pronto)

* **CA1 — Roteamento Dinâmico de Notificações**: Ao despachar uma notificação para o Tenant B (`bot_tenant_b`), a API deve consultar o discovery, obter `http://bot_tenant_b:3011` e efetuar o disparo com sucesso para aquela porta interna.
* **CA2 — Roteamento de Invalidação de Cache**: A alteração de configurações do Tenant A deve acionar a invalidação exclusivamente na rota HTTP do `bot_tenant_a` (`http://bot_tenant_a:3010`), sem afetar ou disparar tráfego para a instância B.
* **CA3 — Detecção e Isolamento de Queda (Heartbeat)**: Ao derrubar o container `bot_tenant_b`, a API de inventário `/api/bot/instances` deve marcá-lo como `stale` ou `offline` dentro de no máximo 60 segundos após o desligamento. O Discovery Service deve recusar o roteamento para este endpoint imediatamente.
* **CA4 — Gestão Isolada de Containers**: A execução do comando `/api/bot/control` (ex: `restart`) com os parâmetros do Tenant A deve reiniciar exclusivamente o container correspondente ao Tenant A, identificado via labels, mantendo o Tenant B operando continuamente.
* **CA5 — Registro de Logs de Segurança**: Se o sistema rodar com chaves administrativas inseguras compartilhadas, alertas claros devem constar na inicialização da API.

---

## 8. Fora de Escopo da Fase 8.3

* Provisionamento automático dinâmico de instâncias do bot (criação automática de arquivos de compose ou containers a partir de rotas de API).
* Interface de onboarding multi-tenant para novos clientes (SaaS Frontend).
* Lógicas comerciais, billing, tiers de planos ou assinatura.
* Integração ou substituição para WhatsApp Business API oficial (mecanismo local de QR code continua ativo).
* Modificação nos algoritmos e regras do serviço de agendamentos.

---

## 9. Status de Implementação — Etapa 1: Bot Registry Foundation (Concluído)

Na Etapa 1, estabelecemos com sucesso as fundações operacionais do **Bot Instance Registry** e **Bot Discovery Service** no Nexus.

### Entregas Concluídas:
1. **Modelagem e Migração de Banco de Dados**:
   * Criação e aplicação do arquivo de migração [20260621020000_phase8_3_bot_registry_foundation.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260621020000_phase8_3_bot_registry_foundation.js) para estender `bot_status`.
   * Adicionadas as colunas `internal_host`, `enabled` (default `true`), `last_heartbeat_at` e `readiness` (default `'not_ready'`).
   * Adicionados índices eficientes sobre `enabled` e `last_heartbeat_at`.
2. **Runtime do Bot & Resolução de Host**:
   * Implementação de `resolveBotInternalHost` em `runtimeConfig.js`. Se rodando em Docker sem `BOT_INTERNAL_HOST` explicitado, faz fallback dinâmico para `os.hostname()` (Container ID).
   * Validação contínua do ambiente sem comprometer as configurações anteriores.
3. **Heartbeat Loop no Bot**:
   * Loop recorrente em background implementado em `bot/index.js` executando a cada 30 segundos, atualizando as métricas no banco de dados e reportando a integridade operacional de forma isolada por instância.
   * Integração de shutdown limpo capturando os sinais de término `SIGINT`/`SIGTERM` para encerrar o loop.
4. **Laboratório Docker Multi-Bot**:
   * Atualização de `docker-compose.bot-lab.yml` definindo o respectivo `BOT_INTERNAL_HOST` para `bot_tenant_a` (`bot_tenant_a`) e `bot_tenant_b` (`bot_tenant_b`).
   * Introdução de labels descritivas `nexus.company_id` e `nexus.bot_instance_id` nos containers do Compose.
5. **BotDiscoveryService na API**:
   * Implementação em [botDiscoveryService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/botDiscoveryService.js) das funções de descoberta e status.
   * Raciocínio de expiração (stale threshold) fixado em 60 segundos com base na diferença de datas do heartbeat.
   * Cálculo dinâmico do `internalBaseUrl` resultante do host e da porta de cada bot ativo.
6. **Suíte de Testes Unitários Completa**:
   * Testes criados no bot e na API validando comportamento do registry, cálculo de stale, resolução de hostnames e persistência de dados.
### Próximos Passos (Fase 8.3):
* **Operational Observability (Etapa 4)**: Concluída com sucesso a entrega de inventário, agregação de saúde e logs básicos por instância.

---

## 10. Status de Implementação — Etapa 2: Dynamic API → Bot Routing (Concluído)

Integrado o `BotDiscoveryService` nos pontos críticos de comunicação da API para o Bot:

1. **Roteamento Dinâmico de Notificações**: O serviço `ProfessionalAppointmentNotificationService.js` foi refatorado para utilizar `BotDiscoveryService.resolveInstance` resolvendo a URL dinâmica baseada no `companyId` do agendamento.
2. **Invalidação de Cache de Configurações**: A rota de invalidade de cache em `server.js` foi atualizada para buscar dinamicamente o endereço interno da instância afetada antes do disparo HTTP.
3. **Validações e Guardrails**: Adicionadas validações estritas para bloquear tráfego para instâncias que estejam `disabled` (inativas) ou `stale` (heartbeat expirado). Na ausência de instâncias válidas, erros operacionais são explicitamente lançados e capturados de forma segura.

---

## 11. Status de Implementação — Etapa 3: Tenant-aware Bot Lifecycle Management (Concluído)

Removida a dependência operacional do serviço único `'bot'` nas operações administrativas:

1. **BotLifecycleService**: Centralizou a lógica de controle operacional e resolução de estado real.
2. **Docker Labels Resolution**: Resolução dinâmica do container usando labels `nexus.company_id` e `nexus.bot_instance_id` via Docker API. Mantido fallback seguro para o serviço legado caso as labels não estejam presentes.
3. **Controle Operacional Isolado**: Ações de `start`, `stop` e `restart` via `/api/bot/control` agora são restritas ao respectivo container do tenant, impedindo que operações em um tenant afetem os demais. Bloqueio absoluto de controle em instâncias marcadas como `enabled = false`.

---

## 12. Status de Implementação — Etapa 4: Operational Observability (Concluído)

Implementação de observabilidade operacional consolidada para múltiplos bots:

1. **Inventory API**: Endpoint `/api/bot/inventory` consolidado que varre todas as instâncias cadastradas combinando dados de status do banco com estado real dos containers Docker. Retorna detalhes de runtime, host/porta, health, stale, readiness e informações do Docker daemon. (Nota: Entradas legadas órfãs sem `companyId`/`botInstanceId` no banco de dados são listadas e reportadas corretamente com `status: 'not_found'` e `stale: true`, sem interromper a consolidação).
2. **Health Aggregation**: Retorna resumo de saúde coletivo (`total`, `running`, `stopped`, `stale`, `disabled`, `ready`, `not_ready`).
3. **Logs por Instância**: Endpoint `/api/bot/logs` para consulta segura de logs via Docker API por `companyId` + `botInstanceId` com parâmetro `tail` validado e limitado (mínimo 1, máximo 1000 linhas) para proteção de recursos.
4. **Segurança de Acesso**: Protegido sob os mesmos middlewares administrativos por token ou chave de API global (`x-api-key`).

### Fora de Escopo Entregue nesta Fase:
* Não foi implementado painel frontend, streaming WebSocket/SSE, dashboards no SaaS, Prometheus/Grafana, ou persistência de logs em banco de dados, conforme as restrições da Fase 8.3.
