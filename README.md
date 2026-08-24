# Nexus

> **Plataforma SaaS Multi-Tenant para automação de atendimento via WhatsApp, gestão de agendamentos, controle financeiro, comissões e inteligência operacional.**

O **Nexus** é um sistema completo e independente projetado para operar com isolamento total entre empresas (*multi-tenancy*), persistência relacional formal no PostgreSQL, processamento assíncrono com BullMQ/Redis e bots de WhatsApp conteinerizados via Baileys.

---

## 🏗️ Arquitetura do Sistema

```text
                                  ┌────────────────────────────────┐
                                  │      Nginx / Web Frontend      │
                                  │     (React 19 + Vite 8 SPA)    │
                                  └───────────────┬────────────────┘
                                                  │ HTTP / JWT
                                                  ▼
┌─────────────────────────────────────────────────────────────────────────────────────────────────┐
│                                           Nexus API                                             │
│                                  (Express 4 + Node.js 20)                                       │
│  - Middleware de Contexto de Tenant (req.tenant)        - Rotas Administrativas e Públicas      │
│  - DatabaseRouter (Read / Write Splitting)              - Validações com Zod & Auth JWT         │
│  - Autenticação Interna Scoped (x-api-key)              - Invalidação de Cache por Eventos      │
└──────────────┬───────────────────────────────┬───────────────────────────────────┬──────────────┘
               │ Pool Read/Write               │ Enfileiramento / Cache            │ Discovery & Proxy
               ▼                               ▼                                   ▼
┌──────────────────────────────┐ ┌──────────────────────────────┐ ┌──────────────────────────────┐
│        PostgreSQL 15         │ │           Redis 7            │ │     Bots WhatsApp Baileys    │
│  - Migrations Formais        │ │  - Filas BullMQ              │ │  - 1 Container por Tenant    │
│  - Isolamento por company_id │ │  - Cache com TTL por Tenant  │ │  - Connection State Machine  │
│  - Índices Multi-Tenant      │ │  - Flags de Rebuilding       │ │  - Auto-Recovery & RAM QR    │
└──────────────────────────────┘ └──────────────┬───────────────┘ └──────────────────────────────┘
                                                │
                                                ▼
                                 ┌──────────────────────────────┐
                                 │     Nexus Worker Dedicado    │
                                 │  - reports.daily             │
                                 │  - notifications.dispatch    │
                                 │  - exports.documents (PDF)   │
                                 │  - metrics.aggregate         │
                                 └──────────────────────────────┘
```

---

## 🧰 Stack Tecnológica

| Camada | Tecnologias Principais | Descrição |
| :--- | :--- | :--- |
| **Frontend** | React 19, Vite 8, TailwindCSS 4, React Router 7, Recharts, Lucide React | Dashboard responsivo, gestão de agendamentos, financeiro, configurações e auto-onboarding. |
| **Backend API** | Node.js 20, Express 4, Zod, JWT, bcryptjs, PDFKit, Dockerode | API REST modular protegida por tenant context e autenticação interna com escopos. |
| **Worker / Filas** | BullMQ, Redis 7, Nodemailer, PDFKit | Processamento resiliente em segundo plano de relatórios, métricas, PDFs e notificações. |
| **Banco de Dados** | PostgreSQL 15, `node-pg-migrate` | Schema relacional compartilhado com partição lógica por `company_id` (UUID). |
| **Cache & Sessão** | Redis 7 (`ioredis`) | Cache de métricas e faturamento segregado por tenant com TTLs estritos. |
| **Bot WhatsApp** | `@whiskeysockets/baileys` (v7), QRCode | Conexão nativa via WebSocket, isolada por container, com State Machine e Auto-Recovery. |
| **Segurança** | ShadowSec, PromptGuard, AES-256-GCM | Validação de entradas, sanitização contra prompt injection e isolamento criptográfico. |

---

## 📁 Estrutura do Repositório

```text
.
├── api/                  # Backend REST Express, DatabaseRouter, Jobs e Migrations
│   ├── migrations/       # Migrações versionadas do banco (node-pg-migrate)
│   ├── src/
│   │   ├── controllers/  # Controladores de rotas
│   │   ├── db/           # Roteador de banco de dados (Read/Write Split)
│   │   ├── jobs/         # Definições de jobs BullMQ e worker.js
│   │   ├── middleware/   # Resolução de TenantContext, Auth e Validação
│   │   ├── routes/       # Rotas Express
│   │   ├── schemas/      # Schemas de validação Zod
│   │   └── services/     # Regras de negócio, métricas, discovery e cache
│   └── scripts/          # Utilitários de migração e healthchecks do worker
├── bot/                  # Bot WhatsApp conteinerizado (Baileys)
│   ├── src/
│   │   ├── ai/           # Proteção PromptGuard para fluxos conversacionais
│   │   ├── app/          # Roteador canônico de mensagens (MessageRouter)
│   │   ├── handlers/     # Processamento de fluxos operacionais e mídia
│   │   ├── runtime/      # Configuração e isolamento de runtime por tenant
│   │   ├── state/        # State machine de conexão, auto-recovery e QR lifecycle
│   │   ├── tenant/       # BotTenantContext e isolamento multi-tenant
│   │   └── whatsapp/     # BaileysProviderAdapter e integração de canais
│   └── config/           # Configurações e definições operacionais
├── frontend/             # Dashboard administrativo em React/Vite/Tailwind
│   └── src/
│       ├── auth/         # Gestão centralizada de sessão e Tenant Context
│       ├── components/   # Componentes de interface e Shell da aplicação
│       └── pages/        # Dashboard, Agendamentos, Financeiro, Settings, etc.
├── infra/                # Baseline inicial de banco de dados (init.sql)
├── packages/             # Pacotes reutilizáveis (ShadowSec)
├── scripts/              # Ferramentas operacionais, dev-toolkit e validação
│   ├── check-no-legacy-bot.sh     # Guardrail contra resíduos de bots legados
│   ├── dev-toolkit.sh             # Utilitário interativo de desenvolvimento
│   └── production-validation.sh   # Validação automatizada pós-deploy
├── docs/                 # Documentação técnica, arquitetura, ADRs e runbooks
├── docker-compose.yml    # Compose principal de produção/desenvolvimento (api, worker, frontend, db, redis)
├── docker-compose.bot-lab.yml  # Laboratório multi-container de bots isolados por tenant
├── docker-compose.test.yml     # Compose dedicado para execução da suíte de testes em Docker
└── .env.example          # Modelo de configuração de variáveis de ambiente
```

---

## ⚙️ Configuração de Ambiente

O Nexus adota segregação de arquivos de ambiente para impedir vazamento de credenciais e manter o runtime determinístico:

| Arquivo | Finalidade | Principais Variáveis |
| :--- | :--- | :--- |
| `.env` | Interpolação do Docker Compose e portas | `COMPOSE_PROJECT_NAME`, `HOST_PORT_API`, `HOST_PORT_FRONTEND`, `HOST_PORT_DB`, `HOST_PORT_REDIS` |
| `.env.db` | Runtime do PostgreSQL | `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` |
| `.env.api` | Segredos e runtime da API e Worker | `JWT_SECRET`, `DB_PASSWORD`, `DATABASE_URL`, `REDIS_HOST`, `ADMIN_PASSWORD_HASH`, `INTERNAL_API_KEYS_JSON` |
| `.env.bot` | Runtime das instâncias de Bot | `COMPANY_ID`, `BOT_INSTANCE_ID`, `BOT_INTERNAL_PORT`, `INTERNAL_API_KEY`, `API_BASE_URL`, `OPENROUTER_API_KEY` |
| `.env.frontend` | Variáveis públicas do bundle Vite | `VITE_API_URL` |

### Inicialização Rápida dos Envs

```bash
# Copiar o exemplo como referência
cp .env.example .env

# Criar os arquivos de ambiente locais correspondentes:
# - .env.db
# - .env.api
# - .env.bot
# - .env.frontend
```

---

## 🚀 Como Executar Localmente

### 1. Subir a Aplicação Principal (Core)

Inicia o banco de dados, o Redis, a API Express, o Worker de background e o frontend:

```bash
docker compose up -d --build
```

Endpoints padrão disponíveis:
- **Painel Administrativo:** `http://localhost:8000` (ou `HOST_PORT_FRONTEND`)
- **API REST:** `http://localhost:8001` (ou `HOST_PORT_API`)
- **Healthcheck da API:** `http://localhost:8001/health`

### 2. Subir Instâncias de Bot (Laboratório Multi-Tenant)

Para executar instâncias de bot WhatsApp isoladas por tenant em ambiente local ou de homologação:

```bash
# Iniciar tenants específicos de teste (ex: Tenant A e Tenant B)
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml up -d bot_tenant_a bot_tenant_b

# Verificar status das instâncias de bot
docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml ps
```

---

## 🗃️ Banco de Dados e Migrações

O Nexus utiliza migrações formais e versionadas através da ferramenta **`node-pg-migrate`**. O schema não depende de manipulação dinâmica em tempo de execução (*DDL runtime*).

Comandos operacionais principais:

```bash
# Aplicar todas as migrações pendentes
docker compose exec -T api npm run migrate:up

# Verificar status das migrações
docker compose exec -T api npm run migrate:status

# Marcar baseline inicial aplicado (para bancos legados)
docker compose exec -T api npm run migrate:baseline:mark

# Criar nova migração
docker compose exec -T api npm run migrate:create -- <nome_da_migracao>
```

---

## 🧪 Execução de Testes

### 1. Testes Automatizados da API

```bash
# Execução local direta (com variáveis de ambiente mínimas)
cd api
JWT_SECRET=test-secret-with-at-least-32-characters DB_PASSWORD=test DB_USER=test DB_NAME=testdb DB_HOST=127.0.0.1 DB_PORT=5432 npm test

# Ou execução isolada em container Docker
docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test
```

### 2. Testes Automatizados do Bot

```bash
cd bot
npm test
```

### 3. Validação de Build do Frontend

```bash
cd frontend
npm run build
```

### 4. Guardrail contra Resíduos de Bots Legados

```bash
bash scripts/check-no-legacy-bot.sh
```

---

## 📱 Provider WhatsApp & Migração para Baileys

A plataforma Nexus realizou a **migração completa e definitiva do provider WhatsApp** do legado `whatsapp-web.js` (WWebJS/Puppeteer/Chromium) para **`@whiskeysockets/baileys` (v7.0.0-rc13)**, formalizada nas fases **P1.2-K** e **P1.2-M.2**:

### 🎯 Motivação e Benefícios Operacionais
* **Eliminação de Navegador:** Conexão nativa direta via WebSocket com o protocolo do WhatsApp, eliminando instâncias pesadas de Chromium e dependências de interface gráfica (X11/GUI) no container.
* **Economia de Recursos:**
  * **Memória RAM:** Redução de **~436 MiB** para **~57 MiB** por instância de bot (**-86,7%**).
  * **CPU:** Redução média de **3,58%** para **0,01%** (**-99,7%**).
* **Segurança e Estabilidade:**
  * **Máquina de Estados Explícita ([ADR-015](docs/adr/ADR-015-connection-state-machine.md)):** Estados granulares (`starting`, `waiting_qr`, `ready`, `degraded`, `auth_failure`, `disconnected`, `recovering`).
  * **Auto-Recovery Resiliente ([ADR-016](docs/adr/ADR-016-auto-recovery-rules.md)):** Reconexão automática com backoff exponencial (`5s`, `15s`, `30s`, `60s`, `120s`, `300s`).
  * **QR Code Volátil em RAM ([ADR-017](docs/adr/ADR-017-qr-lifecycle.md)):** Armazenamento do QR estritamente em memória RAM com expiração de 60 segundos, sem gravação de binários no banco de dados.
  * **Pipeline de Mídia Agnóstico:** Manipulação desacoplada via [`mediaHelper.js`](bot/src/whatsapp/mediaHelper.js) suportando imagens, vídeos, áudios (PTT) e documentos com preservação de integridade binária.
* **Higienização do Ecossistema:** Remoção de 150 pacotes transitivos do Puppeteer/WWebJS e limpeza completa do Dockerfile.

Documentação técnica e relatórios da migração:
- 📄 [Especificação da Interface do Adapter WhatsApp](bot/src/whatsapp/adapter/whatsappAdapterInterface.md)
- 📊 [Relatório de Encerramento do Rollout Baileys — Fase P1.2-K](docs/P1.2-migracao-baileys-encerramento-2026-08-20.md)
- 📊 [Relatório de Remoção Controlada do WWebJS — Fase P1.2-M.2](docs/reports/P1.2-M.2-relatorio-remocao-wwebjs.md)

---

## 🔒 Segurança e Multi-Tenancy

1. **Tenant Context Obrigatório:** Todas as requisições autenticadas no painel administrativo extraem o identificador canônico `company_id` (UUID) diretamente do JWT validado.
2. **Imutabilidade de Contexto:** Parâmetros `company_id` fornecidos via `body`, `query` ou `params` não sobrescrevem o contexto autenticado e são bloqueados em caso de divergência (`403 Forbidden`).
3. **Comunicação Bot ➔ API:** As instâncias de bot comunicam-se via HTTP interno utilizando cabeçalhos `x-internal-api-key`, `x-tenant-id` e `x-bot-instance-id`.
4. **Isolamento de Cache & Filas:** Todas as chaves Redis e IDs de jobs BullMQ utilizam namespaces prefixados com o `company_id` do tenant.
5. **WhatsApp Baileys 100% Nativo:** Runtimes segregados por container no laboratório multi-tenant (`docker-compose.bot-lab.yml`), com sessões persistidas isoladamente em `bot_sessions_tenant_*`.

---

## 📚 Navegação pela Documentação

Para aprofundamento técnico, consulte os documentos em [`docs/`](docs/):

* **Arquitetura:**
  * [Guia de Engenharia Evolutiva](docs/architecture/evolutionary-architecture.md)
  * [Diretriz de Arquitetura Multi-Tenant](docs/multitenancy.md)
  * [Estratégia de Cache e Invalidação](docs/cache-strategy.md)
  * [Jobs Assíncronos e Filas BullMQ](docs/async-jobs.md)
  * [Preparação para Read Replicas do Banco](docs/database-read-replicas.md)
  * [Inventário de Schema PostgreSQL](docs/schema-inventory.md)
* **Operação e Deployment:**
  * [Guia Operacional do Nexus](docs/operations/nexus-operations-guide.md)
  * [Operações Pós-Remoção de Bots Legados](docs/operations/post-legacy-bot-operations.md)
  * [Roteiro de Deploy Seguro](docs/deployment/safe-deploy-runbook.md)
  * [Integração Contínua e GitHub Actions](docs/deployment/github-actions.md)
  * [Fluxo de Git e Releases](docs/deployment/git-and-release-flow.md)
* **Decisões de Arquitetura (ADRs):**
  * [Índice de ADRs](docs/adr/) (`ADR-001` a `ADR-017`)
* **Segurança:**
  * [Visão Geral DevSecOps & ShadowSec](docs/security/README.md)
  * [Mapeamento de Riscos de Tenant](docs/tenant-risk-map.md)
* **Histórico e Relatórios de Fases:**
  * [Relatórios de Conclusão de Fases e Migrações](docs/reports/)
  * [Arquivo Histórico de Documentações](docs/archive/)
