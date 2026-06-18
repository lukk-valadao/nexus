Nexus - Guia de Operacao, Desenvolvimento e Deploy
Objetivo
Este documento existe para preservar o conhecimento operacional do projeto. O mesmo e uma evolucao do projeto VkBot.
Ele deve permitir que qualquer desenvolvedor entenda:
Como o sistema funciona.
Como desenvolver localmente.
Como publicar alterações.
Como diagnosticar problemas.
Como evitar incidentes em produção.

Arquitetura Geral
O sistema é composto por quatro serviços principais:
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

Bot WhatsApp
Responsável pelo atendimento.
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

Ambientes
Desenvolvimento Local
Maquina:
<HOSTNAME>
Stack:
docker compose
Serviços:
frontend
api
bot
db
redis
Subida:
docker compose up -d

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
bot
db
redis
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

Deploy Atual
Método
GitHub Actions
Workflow:
.github/workflows/deploy-vps.yml

O que acontece após git push origin master
O workflow:
Conecta na VPS via SSH.
Entra em <PROJECT_PATH>.
Atualiza para origin/master.
Rebuilda apenas o frontend.
Reinicia apenas o frontend.
Valida HTTP 200.
Finaliza.

O que NÃO acontece
O deploy atual NÃO:
Reinicia API.
Reinicia Bot.
Reinicia Banco.
Executa migrations.

Operação do Bot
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
Bot
↓
WhatsApp do profissional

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
