# Princípios de Arquitetura Evolutiva e Escalabilidade — Nexus

## 1. Arquitetura evolutiva, não arquitetura de astronauta
Não se projeta para 1 milhão de usuários no dia 1.
Muitos desenvolvedores cometem o erro de construir Kubernetes, Microserviços, Kafka, Redis Cluster, Multi-region e Event Sourcing para uma aplicação em estágio inicial.

Nossa regra no **Nexus**:
> Projetar para o estágio atual, documentando e preparando claramente o caminho de evolução.

## 2. Toda decisão arquitetural deve ter justificativa
Sempre questionar *Por quê?* antes de *Como?*.
Se não houver gargalo comprovado ou necessidade real imediata, não introduzir complexidade desnecessária.

## 3. Identificação constante de pontos únicos de falha (SPOF)
Sempre analisar riscos como:
- Banco único $\rightarrow$ Mitigado por backups consistentes e preparação para Read Replicas (ADR-009 / DatabaseRouter).
- VPS única $\rightarrow$ Mitigado por automação de deploy e imagens Docker padronizadas.
- Bot único $\rightarrow$ Resolvido na Fase 8 com conteinerização isolada por tenant (1 container por empresa).

## 4. Escalabilidade deve ser planejada desde o início
Não significa super-dimensionar; significa arquitetar para permitir escala horizontal e vertical:
- **Estágio Atual do Nexus:**
  - 1 VPS / Host Docker
  - 1 PostgreSQL 15 com migrações formais
  - 1 API Express com separação de contexto de tenant
  - 1 Worker dedicado com BullMQ e Redis 7
  - Instâncias de Bot WhatsApp Baileys isoladas por tenant
- **Evoluções Documentadas e Preparadas:**
  - Load Balancer reverso
  - Read Replicas de Banco de Dados
  - Cache segregado por Tenant (Redis)
  - Filas de processamento assíncrono (BullMQ)

5. Performance não é apenas código
Essa é uma lição que poucos desenvolvedores entendem.
Quando houver lentidão devemos investigar:
Aplicação
queries
loops
ORM
Banco
índices
joins
locks
Infraestrutura
CPU
RAM
I/O
rede
Arquitetura
cache
fila
replicação

6. Cache passa a ser uma preocupação arquitetural
Nova regra:
Antes de escalar banco:
Perguntar:
Esse dado poderia ser cacheado?
Exemplos futuros do Nexus:
Serviços
lista de serviços
Produtos
catálogo
Horários disponíveis
cache curto
Dashboard
métricas agregadas

7. Processamento assíncrono por padrão para tarefas pesadas
Esse ponto impacta diretamente nosso roadmap.
Exemplos do Nexus:
Ideal para fila
Relatório diário
Gerar PDF
Enviar e-mail
IA Analista
Processamento noturno
Campanhas
Lembrete de retorno
Promoções
Pesquisa de satisfação
Central de Inteligência
Agregação de métricas
Tudo isso deve ser tratado como:
Job assíncrono
e não como requisição síncrona.

8. Observabilidade obrigatória
Todo projeto futuro deve prever:
Logs
application logs
audit logs
security logs
Métricas
uso
performance
conversão
Monitoramento
uptime
CPU
RAM
disco
fila

9. Automação é parte da arquitetura
A partir de agora:
Uma funcionalidade não termina em:
Código funcionando
Ela termina quando existe:
Documentação
Git
Deploy
Rollback
Monitoramento

10. DevSecOps incorporado ao ciclo
Nós vamos manter:
DevSecOps
Toda funcionalidade deverá responder:
Desenvolvimento
Como implementar?
Operação
Como monitorar?
Segurança
Quais riscos?
Negócio
Qual valor gera?

11. ADR obrigatório para decisões importantes
Toda decisão relevante passa a gerar:
docs/adr/
Exemplos:
ADR-001
Arquitetura Monolítica

ADR-002
PostgreSQL

ADR-003
WhatsApp Provider

ADR-004
Nexus como sucessor do fluxo atual

ADR-005
Central de Inteligência

12. Regra que considero a mais importante
Princípio de Engenharia ShadowSec
Nenhuma funcionalidade relevante deve ser implementada antes de:
Entendimento do problema.
Documentação do requisito.
Análise arquitetural.
Avaliação de segurança.
Avaliação operacional.
Planejamento de testes.
Planejamento de deploy.
Estratégia de rollback.
O código é apenas uma das etapas da engenharia.
O objetivo não é apenas fazer funcionar.
O objetivo é construir sistemas evolutivos, observáveis, seguros, documentados e sustentáveis a longo prazo.
Pensar primeiro em arquitetura, operação, escalabilidade e manutenção; escrever código apenas depois que a solução estiver clara.
