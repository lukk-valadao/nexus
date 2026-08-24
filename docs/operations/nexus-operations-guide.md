# Nexus — Guia de Operação, Desenvolvimento e Deploy

## Objetivo

Este documento existe para orientar a operação, o desenvolvimento e o deployment seguro da plataforma **Nexus SaaS**.

Ele permite que qualquer desenvolvedor ou operador compreenda:
- Como o sistema funciona arquiteturalmente.
- Como desenvolver e testar localmente.
- Como publicar alterações com segurança.
- Como diagnosticar problemas e monitorar serviços.
- Como evitar incidentes operacionais em produção.

---

## Arquitetura Geral
O sistema é composto por servicos principais de aplicacao e runtimes tenant-aware:
Frontend
Responsável pela interface administrativa.
Tecnologias:
React
Vite
Nginx (produção)
Principais áreas:
Dashboard
Agendamentos
Financeiro
Configurações
Profissionais
Relatórios

API
Responsável pelas regras de negócio.
Funções:
Clientes
Agendamentos
Profissionais
Financeiro
Relatórios
Comissões
Integração com Bot
Banco:
PostgreSQL

Bots WhatsApp tenant-aware
Responsáveis pelo atendimento operacional por tenant.
Funções:
Cadastro de clientes
Agendamento
Reagendamento
Cancelamento
Área do profissional
Notificações
Comunicação:
API interna
Banco de dados

Banco de Dados
PostgreSQL 15
Responsável por:
customers
professionals
appointments
appointment_financial_items
notifications
configurações

Conexões e Roteamento (Fase 7.3):
O sistema está preparado para segregação lógica de leitura e escrita através das seguintes variáveis opcionais:
- DATABASE_URL: URL padrão de conexão.
- DATABASE_READ_URL: Se definida, direciona leituras analíticas/estatísticas para esta instância (ex: read replica).
- DATABASE_WRITE_URL: Se definida, direciona escritas/mutações para esta instância (ex: primary node).
- DB_DEBUG: Define se as queries de leitura/escrita serão logadas no console em formato de debug (padrão 'true' em development).


Ambientes
Desenvolvimento Local
Maquina:
<HOSTNAME>
Stack:
docker compose
Serviços:
frontend
api
worker
db
redis
bot_tenant_*
Subida:
docker compose up -d

Observacao:
* o compose principal nao deve declarar servico singular `bot`
* `bot_tenant_*` existe apenas quando um compose complementar de laboratorio ou ambiente controlado for usado

Logs:
docker compose logs -f

Testes em Docker
Como a imagem de runtime da API e enxuta e nao inclui `devDependencies`, a suite deve ser executada pela compose de testes:

docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test

Essa variante usa `api/Dockerfile.test`, que instala dependencias de desenvolvimento antes de rodar `npm test`.


Produção
Hospedagem:
VPS/Cloud gerenciada
Serviços:
frontend
api
worker
db
redis
bot_tenant_*
Gerenciamento:
docker compose

Fluxo de Desenvolvimento
Alteração de código
Criar alteração local.
Testar localmente.
Verificar logs.
Commitar.
Push para GitHub.

Regra importante
Nunca alterar diretamente na VPS.
Toda alteração deve partir do repositório Git.

Deploy Atual Planejado
Metodo:
deploy manual controlado via SSH

Estado atual:
* `master` e branch de desenvolvimento e integracao
* `master` nao faz deploy
* `production` e a branch de publicacao
* alteracoes criticas pos-legado nao devem ser aplicadas automaticamente
* a remocao pos-legado deve usar deploy manual controlado, com ponto de retorno, validacao de compose renderizado e execucao de guardrails

GitHub Actions:
* existe como capacidade documentada do projeto
* nao deve ser tratado como caminho operacional ativo para a remocao do legado e para o hardening pos-legado

Operação do Bot
Modo atual do bot multi-tenant:
* `1 bot instance -> 1 companyId`
* obrigatorio configurar `COMPANY_ID` com UUID valido
* `BOT_INSTANCE_ID` identifica a instancia logica do bot
* `MessageRouter` tenant-aware e o runtime canônico do processo
* sessao logica, fila e estado conversacional usam `companyId + botInstanceId + phone`
* autenticacao e storage do WhatsApp usam diretório isolado por `botInstanceId`

Variaveis de ambiente operacionais do bot:
* `COMPANY_ID`: tenant operacional do processo atual
* `BOT_INSTANCE_ID`: identificador logico do bot para logs e chamadas internas
* `BOT_SESSION_PATH`: diretório persistente da sessao WhatsApp da instancia
* `BOT_INTERNAL_PORT`: porta local do canal interno e do healthcheck da instancia
* `INTERNAL_API_KEY`: autenticacao interna preferencial entre bot e API
* `ADMIN_API_KEY`: compatibilidade com ambientes legados
* `API_BASE_URL`: URL interna da API
* `SESSION_ENCRYPTION_KEY`: opcional, mas recomendado para proteger contexto de sessao

Regras de operacao:
* nao compartilhar um mesmo processo de bot entre tenants sem resolver `COMPANY_ID`
* nao aceitar tenant vindo do usuario final
* chamadas internas devem trafegar `x-company-id`, `x-tenant-id`, `x-bot-instance-id` e header interno autenticado
* logs devem mascarar telefone sempre que possivel

Cliente novo
Fluxo:
Cliente → Cadastro → Menu → Agendamento

Cliente existente
Fluxo:
Cliente → Menu → Agendamento

Profissional
Comando:
/pro
Recursos:
Agenda do dia
Agenda da semana
Próximos atendimentos
Faturamento do dia
Faturamento da semana

Sistema de Notificações
Quando um agendamento é criado:
API
↓
Appointment Notification Service
↓
Bot tenant-aware resolvido por discovery
↓
WhatsApp do profissional

Diagnostico rapido do bot tenant-aware:
* confirmar `COMPANY_ID` e `BOT_INSTANCE_ID` no container
* confirmar `BOT_SESSION_PATH` apontando para storage exclusivo da instancia
* confirmar `BOT_INTERNAL_PORT` sem conflito com outras instancias locais
* confirmar que o `company_id` das sessoes e clientes no banco corresponde ao tenant esperado
* confirmar que o `bot_instance_id` em `sessions` e `bot_status` corresponde ao processo
* validar que o bot usa a mesma empresa nas configuracoes carregadas e nas chamadas internas para a API
* para testes automatizados do bot, usar `docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml run --rm bot_tenant_a npm test`

Laboratorio multi-bot (Fase 8.2):

Uso exclusivo de laboratorio. Nao usar automaticamente esse conjunto de arquivos em producao.

Subir:
`docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml up -d bot_tenant_a bot_tenant_b`

Ver logs:
`docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml logs -f bot_tenant_a`
`docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml logs -f bot_tenant_b`

Listar status:
`docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml ps`

Parar laboratorio:
`docker compose -f docker-compose.yml -f docker-compose.bot-lab.yml down`

Limpar sessao de um tenant:
`docker volume rm nexus_bot_sessions_tenant_a`
`docker volume rm nexus_bot_sessions_tenant_b`

Consultar status por instancia na API:
`GET /api/bot/status?companyId=<uuid>&botInstanceId=<bot-instance-id>`

Estado pos-legado:
* o roteamento interno deve usar apenas discovery tenant-aware
* o compose principal nao deve declarar servico `bot`
* variaveis de fallback legado nao devem aparecer no `.env.api`
* qualquer variavel, endpoint interno hardcoded ou nome de container associado ao runtime compartilhado removido deve ser tratado como residuo legado
* antes de operacoes sensiveis, executar `./scripts/check-no-legacy-bot.sh`

Relatórios
Diário
Disponível em:
Financeiro → Exportar
Opções:
PDF
E-mail

Comprovante de Atendimento
Disponível apenas para:
status = completed
Permite:
Visualização
Impressão local
Não é documento fiscal.

Problemas Conhecidos
Bot não envia notificação
Verificar:
Bot online
botReady
WhatsApp conectado
professional.whatsapp_number

Frontend não atualiza após deploy
Verificar:
Workflow GitHub Actions
Build frontend
Cache do navegador

Procedimentos Antes de Alterações Grandes
Sempre:
Ler este documento.
Verificar estado do Git.
Verificar containers.
Confirmar ambiente (local ou VPS).
Fazer backup se houver risco de dados.

Filosofia do Projeto
Produção deve ser estável.
Mudanças devem ser:
Pequenas.
Testadas localmente.
Reversíveis.
Rastreáveis por Git.
Nenhuma alteração deve ser aplicada diretamente em produção sem registro no repositório.
