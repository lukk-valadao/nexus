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

## Seguranca atual

- `DB_PASSWORD` e `JWT_SECRET` agora sao obrigatorios em runtime, sem fallback hardcoded.
- O frontend nao embute mais `VITE_API_KEY` nem senha do ShadowSec no bundle.
- Streams e requisicoes autenticadas usam JWT de sessao do painel.
- `.gitignore` cobre `.env`, sessoes do WhatsApp, dumps, caches, logs e ferramentas locais.

## Documentacao

- Visao geral de seguranca: [docs/security/README.md](docs/security/README.md)
- Runbook de deploy seguro: [docs/deployment/safe-deploy-runbook.md](docs/deployment/safe-deploy-runbook.md)
- Guia operacional principal: [docs/operations/nexus-operations-guide.md](docs/operations/nexus-operations-guide.md)
- Roadmaps e planos: [docs/roadmap/](docs/roadmap)
- Toolkit local: [scripts/dev-toolkit.sh](scripts/dev-toolkit.sh)

## ShadowSec

O projeto tambem serve como base para o pacote reutilizavel [packages/shadowsec/README.md](packages/shadowsec/README.md).
