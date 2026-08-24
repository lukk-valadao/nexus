# Roadmap Estratégico VKBot (Registro Histórico)

> [!NOTE]
> **DOCUMENTO HISTÓRICO DE PLANEJAMENTO**
> Este documento registra o planejamento estratégico inicial da fase pré-Nexus (projeto VKBot), onde as primeiras bases modulares do Nexus foram concebidas. Ele é mantido para fins de rastreabilidade histórica e não reflete o roadmap técnico nem o estado atual da plataforma Nexus.
> Para o roadmap e arquitetura atuais do Nexus, consulte [docs/roadmap/multitenancy-roadmap.md](multitenancy-roadmap.md) e [docs/architecture/evolutionary-architecture.md](../architecture/evolutionary-architecture.md).

## Estado Original do Projeto à Época

O VKBot deixou de ser apenas um bot de WhatsApp e hoje funciona como uma plataforma operacional para gestão de barbearias.

Atualmente já existem módulos funcionais para:

### Atendimento

* Cadastro de clientes via WhatsApp
* Agendamento conversacional
* Reagendamento
* Cancelamento
* Escolha de profissional
* Distribuição automática via "Tanto Faz"
* Fluxos baseados em estados

### Operação

* Agenda diária
* Agenda semanal
* Fila operacional
* Painel administrativo

### Profissionais

* Área exclusiva via WhatsApp (/pro)
* Agenda do dia
* Agenda da semana
* Próximos atendimentos
* Faturamento diário
* Faturamento semanal

### Financeiro

* Faturamento bruto
* Comissão
* Receita líquida
* Produtos vendidos
* Serviços vendidos

### Relatórios

* Relatório diário
* PDF
* Envio manual por e-mail
* Automação programada

### Notificações

* Novo agendamento
* Reagendamento
* Controle de duplicidade
* Histórico de envio

### Infraestrutura

* Docker
* PostgreSQL
* GitHub Actions
* Oracle VPS
* Deploy automatizado

---

# Visão de Longo Prazo

Transformar o VKBot em uma plataforma de gestão operacional e inteligência de negócio para barbearias.

O Dashboard Operacional continuará mostrando o presente.

A Central de Inteligência mostrará tendências, oportunidades e recomendações.

---

# Fase 1 — Central Gerencial

Objetivo:

Transformar dados já existentes em indicadores de gestão.

Baixo risco.
Alto impacto.

## KPIs Gerais

* Faturamento diário
* Faturamento semanal
* Faturamento mensal
* Faturamento anual
* Atendimentos realizados
* Ticket médio

## Indicadores Operacionais

* Taxa de ocupação
* Taxa de cancelamento
* Taxa de no-show

## Gráficos

* Evolução diária
* Evolução semanal
* Evolução mensal

Status:

Planejado.

---

# Fase 2 — Inteligência de Profissionais

Objetivo:

Identificar desempenho individual da equipe.

## Receita

* Faturamento bruto
* Faturamento líquido
* Comissão gerada

## Produção

* Clientes atendidos
* Serviços realizados
* Produtos vendidos

## Eficiência

* Ocupação da agenda
* Tempo médio de atendimento
* Atrasos

## Qualidade

* Avaliação média
* Retorno de clientes

Status:

Parcialmente dependente da Fase 3.

---

# Fase 3 — Avaliação Pós Atendimento

Prioridade Alta.

Melhor relação impacto x esforço.

## Fluxo

Após atendimento concluído:

```text
Como foi sua experiência?

1 ⭐
2 ⭐⭐
3 ⭐⭐⭐
4 ⭐⭐⭐⭐
5 ⭐⭐⭐⭐⭐
```

Depois:

```text
Deseja deixar um comentário?
```

## Nova tabela

customer_reviews

Campos:

* id
* appointment_id
* customer_id
* professional_id
* rating
* comment
* created_at

## Benefícios

Permite medir:

* Nota por profissional
* Nota por serviço
* Nota geral da empresa
* Evolução da satisfação

Status:

Não implementado.

---

# Fase 4 — Inteligência de Clientes

Objetivo:

Compreender comportamento e recorrência.

## Métricas

* Clientes novos
* Clientes recorrentes
* Clientes inativos
* Frequência média de retorno
* Top clientes

## Exemplos

```text
Retorno médio:
23 dias

Clientes recorrentes:
68%

Clientes inativos:
14%
```

Status:

Não implementado.

---

# Fase 5 — Inteligência de Agenda

Objetivo:

Descobrir padrões de ocupação.

## Horários

* Horários mais procurados
* Horários menos utilizados

## Dias

* Segunda
* Terça
* Quarta
* Quinta
* Sexta
* Sábado

## Visualização

Mapa de calor:

```text
Hora     Seg Ter Qua Qui Sex Sab

09:00    ██  ███ ███ ██  ███ ████
10:00    ██  ███ ███ ██  ███ ████
...
```

Status:

Não implementado.

---

# Fase 6 — Inteligência de Serviços

Objetivo:

Entender quais serviços sustentam o negócio.

## Indicadores

* Mais vendidos
* Receita por serviço
* Crescimento
* Participação no faturamento

## Exemplos

```text
Combo Total representa 43% da receita.

Barboterapia cresceu 17% no mês.
```

Status:

Parcialmente disponível nos dados.
Não existe camada analítica.

---

# Fase 7 — Financeiro Inteligente

Objetivo:

Projetar cenários futuros.

## Receita Prevista

Baseada em:

* Agenda futura
* Histórico de comparecimento

## Receita Realizada

* Serviços concluídos
* Produtos vendidos

## Receita Perdida

Por:

* Cancelamentos
* No-show

Status:

Não implementado.

---

# Fase 8 — Inteligência Operacional

Objetivo:

Gerar alertas automáticos.

## Exemplos

```text
Quinta-feira apresentou queda de ocupação.

Horários entre 15h e 17h estão abaixo da média.

Cancelamentos cresceram 18%.
```

Status:

Não implementado.

---

# Fase 9 — IA Analista

Objetivo:

Transformar indicadores em recomendações.

## Rotina

Execução diária ou semanal.

## Exemplos

```text
O faturamento cresceu 12%.

Luciano apresentou maior ticket médio.

Davi recebeu mais avaliações positivas.

Recomenda-se campanha promocional para horários ociosos.
```

Status:

Não implementado.

---

# Nexus

Projeto paralelo e sucessor da arquitetura conversacional atual.

Objetivo:

Substituir gradualmente o fluxo tradicional baseado em estados por uma arquitetura mais modular.

Situação atual:

* Fundação implementada
* Contratos definidos
* Onboarding implementado
* Fluxo profissional implementado

Próximas etapas:

* Menu inicial
* Agendamento completo
* Integração com operação real
* Migração gradual do atendimento

---

# Prioridades Recomendadas

## Curto Prazo

1. Avaliação pós atendimento
2. Inteligência de clientes
3. Inteligência de agenda

## Médio Prazo

4. Central gerencial
5. Financeiro inteligente
6. Inteligência de serviços

## Longo Prazo

7. IA Analista
8. Inteligência operacional avançada
9. Nexus completo

---

# Princípio do Projeto

Toda nova funcionalidade deve gerar:

* mais automação
* mais previsibilidade
* mais visibilidade operacional
* menos trabalho manual
* melhores decisões para o gestor

O objetivo final não é apenas agendar horários.

É transformar dados operacionais em inteligência de negócio acionável.
