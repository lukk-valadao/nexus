# VKBot — Guia de Operação, Desenvolvimento e Deploy (Legado / Histórico)

> [!WARNING]
> **DOCUMENTAÇÃO HISTÓRICA / ARQUIVADA**
> Esta documentação descreve uma versão/fase anterior do projeto (VKBot) e é mantida exclusivamente como registro histórico da evolução do ecossistema. Ela **não** representa a arquitetura, stack nem os procedimentos operacionais atuais do Nexus.
> Para o guia operacional oficial e atualizado do Nexus, consulte [docs/operations/nexus-operations-guide.md](../operations/nexus-operations-guide.md).

## Objetivo

Este documento existe para preservar o registro histórico operacional do projeto VKBot.

Ele deve permitir que qualquer desenvolvedor entenda:

* Como o sistema funciona.
* Como desenvolver localmente.
* Como publicar alterações.
* Como diagnosticar problemas.
* Como evitar incidentes em produção.

---

# Arquitetura Geral

O sistema é composto por quatro serviços principais:

## Frontend

Responsável pela interface administrativa.

Tecnologias:

* React
* Vite
* Nginx (produção)

Principais áreas:

* Dashboard
* Agendamentos
* Financeiro
* Configurações
* Profissionais
* Relatórios

---

## API

Responsável pelas regras de negócio.

Funções:

* Clientes
* Agendamentos
* Profissionais
* Financeiro
* Relatórios
* Comissões
* Integração com Bot

Banco:

* PostgreSQL

---

## Bot WhatsApp

Responsável pelo atendimento.

Funções:

* Cadastro de clientes
* Agendamento
* Reagendamento
* Cancelamento
* Área do profissional
* Notificações

Comunicação:

* API interna
* Banco de dados

---

## Banco de Dados

PostgreSQL 15

Responsável por:

* customers
* professionals
* appointments
* appointment_financial_items
* notifications
* configurações

---

# Ambientes

## Desenvolvimento Local

Maquina:

<HOSTNAME>

Stack:

docker compose

Serviços:

* frontend
* api
* bot
* db

Subida:

```bash
docker compose up -d
```

Logs:

```bash
docker compose logs -f
```

---

## Producao

Hospedagem:

VPS/Cloud gerenciada

Serviços:

* frontend
* api
* bot
* db

Gerenciamento:

docker compose

---

# Fluxo de Desenvolvimento

## Alteração de código

1. Criar alteração local.
2. Testar localmente.
3. Verificar logs.
4. Commitar.
5. Push para GitHub.

---

## Regra importante

Nunca alterar diretamente na VPS.

Toda alteração deve partir do repositório Git.

---

# Deploy Atual

## Método

GitHub Actions

Workflow:

.github/workflows/deploy-vps.yml

---

## O que acontece após git push origin master

O workflow:

1. Conecta na VPS via SSH.
2. Entra em <PROJECT_PATH>.
3. Atualiza para origin/master.
4. Rebuilda apenas o frontend.
5. Reinicia apenas o frontend.
6. Valida HTTP 200.
7. Finaliza.

---

## O que NÃO acontece

O deploy atual NÃO:

* Reinicia API.
* Reinicia Bot.
* Reinicia Banco.
* Executa migrations.

---

# Operação do Bot

## Cliente novo

Fluxo:

Cliente → Cadastro → Menu → Agendamento

---

## Cliente existente

Fluxo:

Cliente → Menu → Agendamento

---

## Profissional

Comando:

/pro

Recursos:

* Agenda do dia
* Agenda da semana
* Próximos atendimentos
* Faturamento do dia
* Faturamento da semana

---

# Sistema de Notificações

Quando um agendamento é criado:

API
↓
Appointment Notification Service
↓
Bot
↓
WhatsApp do profissional

---

# Relatórios

## Diário

Disponível em:

Financeiro → Exportar

Opções:

* PDF
* E-mail

---

# Comprovante de Atendimento

Disponível apenas para:

status = completed

Permite:

* Visualização
* Impressão local

Não é documento fiscal.

---

# Problemas Conhecidos

## Bot não envia notificação

Verificar:

* Bot online
* botReady
* WhatsApp conectado
* professional.whatsapp_number

---

## Frontend não atualiza após deploy

Verificar:

* Workflow GitHub Actions
* Build frontend
* Cache do navegador

---

# Procedimentos Antes de Alterações Grandes

Sempre:

1. Ler este documento.
2. Verificar estado do Git.
3. Verificar containers.
4. Confirmar ambiente (local ou VPS).
5. Fazer backup se houver risco de dados.

---

# Filosofia do Projeto

Produção deve ser estável.

Mudanças devem ser:

* Pequenas.
* Testadas localmente.
* Reversíveis.
* Rastreáveis por Git.

Nenhuma alteração deve ser aplicada diretamente em produção sem registro no repositório.
