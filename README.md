# Nexus

Plataforma de atendimento com bot WhatsApp, API administrativa, dashboard React e persistencia em PostgreSQL.

O repositorio foi reorganizado para manter a raiz enxuta, separar documentacao operacional em `docs/` e concentrar ferramentas internas em `scripts/`.

## Estrutura

```text
.
├── api/                  # API Express
├── bot/                  # Bot WhatsApp e servicos de dominio
├── frontend/             # Dashboard React/Vite
├── infra/                # Banco e artefatos de infraestrutura
├── packages/             # Pacotes reutilizaveis, incluindo ShadowSec
├── scripts/              # Ferramentas operacionais e de seguranca
├── docs/                 # Documentacao tecnica, operacional e roadmap
├── docker-compose.yml
├── .env.example
└── README.md
```

## Como subir

```bash
cp .env.example .env.example.local-reference
# criar localmente:
# .env
# .env.db
# .env.api
# .env.bot
# .env.frontend
docker compose up -d --build
```

## Migrations e baseline

Ferramenta adotada:

- `node-pg-migrate`

Motivo:

- combina com a stack Node/PostgreSQL ja existente
- gera artefatos versionados no repositorio
- e simples o suficiente para o estagio atual do Nexus

Comandos principais:

```bash
docker compose exec -T api npm run migrate:up
docker compose exec -T api npm run migrate:status
docker compose exec -T api npm run migrate:baseline:mark
docker compose exec -T api npm run migrate:create -- <nome-da-migration>
```

Fluxos recomendados:

Banco novo:

```bash
docker compose up -d db
docker compose exec -T api npm run migrate:up
```

Ambiente existente que ja possui schema legado equivalente:

```bash
docker compose exec -T api npm run migrate:baseline:mark
```

Reset local seguro do banco:

```bash
docker compose down -v
docker compose up -d db
docker compose exec -T api npm run migrate:up
```

Observacao operacional:

- a API agora prefere schema formal via migrations
- o fallback `ensureLegacyTables()` continua disponivel apenas como compatibilidade temporaria
- para impedir bootstrap runtime, defina `ALLOW_RUNTIME_DDL_FALLBACK=false` no ambiente
- a Fase 3 adicionou a migration `20260615010000_tenant_settings_phase3.js` para tenantizar `settings`

## Settings por tenant

Contrato atual:

- leituras de `settings` na API usam `req.tenant.companyId`
- gravacoes de `settings` na API usam `req.tenant.companyId`
- `company_id` vindo de `body`, `query` ou `params` nao e fonte de verdade e continua bloqueado pelo middleware tenant-aware
- fallback global permanece temporariamente habilitado apenas como compatibilidade controlada para chaves ausentes no tenant
- o fallback gera log explicito sem expor valores sensiveis

Compatibilidade local do bot:

- o bot tenta resolver um tenant default via `BOT_DEFAULT_COMPANY_ID`
- se `BOT_DEFAULT_COMPANY_ID` nao estiver definido e existir apenas uma empresa ativa, essa empresa e usada como default local
- se nenhuma dessas condicoes for satisfeita, o bot entra em modo de compatibilidade global documentado e registra aviso

Variaveis relevantes:

- `SETTINGS_CACHE_TTL_MS`: TTL do cache em memoria de `settings` por tenant na API e no bot
- `BOT_DEFAULT_COMPANY_ID`: tenant default local do bot quando a infraestrutura WhatsApp ainda nao resolve tenant de forma explicita

Separacao recomendada:

- `.env`: apenas interpolacao do Compose, portas e `VITE_API_URL`
- `.env.db`: credenciais do PostgreSQL
- `.env.api`: segredos e runtime da API
- `.env.bot`: credenciais do banco, `ADMIN_API_KEY` e `OPENROUTER_API_KEY`
- `.env.frontend`: apenas variaveis publicas `VITE_*`

Variaveis obrigatorias de runtime:

- `DB_PASSWORD`
- `JWT_SECRET`
- `ADMIN_PASSWORD_HASH`
- `ADMIN_API_KEY`
- `SESSION_ENCRYPTION_KEY` quando a criptografia de sessao estiver habilitada
- `ADMIN_API_KEY_SCOPES` ou `INTERNAL_API_KEYS_JSON` para escopos internos tenant-aware

## Seguranca atual

- `DB_PASSWORD` e `JWT_SECRET` agora sao obrigatorios em runtime, sem fallback hardcoded.
- O frontend nao embute mais `VITE_API_KEY` nem senha do ShadowSec no bundle.
- Streams e requisicoes autenticadas usam JWT de sessao do painel.
- O JWT do dashboard agora inclui `company_id`.
- Rotas protegidas passam a resolver `req.tenant` no formato `{ companyId, source, isInternal, scopes }`.
- `company_id` recebido por `body`, `query` ou `params` nao substitui o contexto autenticado.
- Endpoints internos exigem `x-api-key` com escopo explicito e usam `x-tenant-id` quando a chamada precisa de tenant.
- `.gitignore` cobre `.env`, sessoes do WhatsApp, dumps, caches, logs e ferramentas locais.

Exemplo de `INTERNAL_API_KEYS_JSON`:

```json
[
  {
    "name": "bot_internal",
    "key": "troque-esta-chave",
    "scopes": [
      "internal.notify",
      "internal.professionals.authenticate",
      "internal.professionals.finance.read",
      "appointments.write"
    ]
  }
]
```

## Documentacao

- Visao geral de seguranca: [docs/security/README.md](docs/security/README.md)
- Runbook de deploy seguro: [docs/deployment/safe-deploy-runbook.md](docs/deployment/safe-deploy-runbook.md)
- Guia operacional principal: [docs/operations/nexus-operations-guide.md](docs/operations/nexus-operations-guide.md)
- Roadmaps e planos: [docs/roadmap/](docs/roadmap)
- Toolkit local: [scripts/dev-toolkit.sh](scripts/dev-toolkit.sh)

## ShadowSec

O projeto tambem serve como base para o pacote reutilizavel [packages/shadowsec/README.md](packages/shadowsec/README.md).
