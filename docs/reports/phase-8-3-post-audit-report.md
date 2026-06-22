# Relatório de Auditoria Pós-Fase 8.3 — Multi-Bot Operational Hardening

## Objetivo

Avaliar a prontidão arquitetural, segurança e maturidade operacional do projeto Nexus após a conclusão da Fase 8.3, com foco especial na viabilidade de onboarding SaaS e mapeamento de riscos remanescentes para as próximas etapas.

---

## 1. O que foi resolvido na Fase 8.3?

A Fase 8.3 eliminou com sucesso as premissas de "instância única" que existiam na integração entre a API Administrativa e os runtimes do Bot:

1. **Discovery & Registry Foundation (8.3.1)**: Estendido o schema de banco de dados (`bot_status` com `internal_host`, `enabled`, `last_heartbeat_at` e `readiness`). Implementado um loop recorrente de Heartbeat em cada bot (a cada 30 segundos) e associadas as labels Docker correspondentes aos containers dos tenants no laboratório.
2. **Roteamento Dinâmico de Notificações e Invalidação de Cache (8.3.2)**: Eliminada a dependência da URL estática hardcoded `http://bot:3010` (e o uso global de `BOT_INTERNAL_URL`). O `BotDiscoveryService` agora descobre e valida dinamicamente o endpoint HTTP interno do respectivo tenant usando o `companyId` do agendamento ou alteração de configurações.
3. **Gerenciamento Tenant-Aware do Ciclo de Vida (8.3.3)**: O controle operacional dos bots (`start`, `stop`, `restart` e obtenção de status) passou a ser isolado por container. A API agora interage diretamente com a Docker API local por meio das labels `nexus.company_id` e `nexus.bot_instance_id`, garantindo que comandos direcionados ao Tenant A não afetem o Tenant B. Operações de controle são bloqueadas se `enabled = false`.
4. **Observabilidade Operacional Consolidada (8.3.4)**:
   * **Inventory API**: Endpoint `/api/bot/inventory` consolidado que varre todas as instâncias cadastradas combinando dados de status do banco com estado real dos containers Docker, oferecendo contadores agregados cruciais (`total`, `running`, `stopped`, `stale`, `disabled`, `ready`, `not_ready`).
   * **Logs por Instância**: Endpoint `/api/bot/logs` implementou leitura segura e demultiplexação de fluxos de logs (stdout/stderr) direto do Docker API com parâmetro `tail` validado e limitado (máximo 1000 linhas) sob segurança de chave administrativa `x-api-key`.
   * **Resiliência a Órfãos**: Entradas órfãs e registros legados de status incompletos no banco de dados são reportados com `status: 'not_found'` e `stale: true`, sem causar quebras no parser da API de inventário.

---

## 2. O que ainda bloqueia o Onboarding SaaS?

Embora a infraestrutura agora opere de forma multitenant e descubrável, o onboarding de novos clientes (SaaS) ainda encontra barreiras arquiteturais:

1. **Ausência de Provisionamento Dinâmico de Instâncias**: Novos bots e bancos de dados de tenants precisam ser provisionados manualmente inserindo as definições no arquivo `docker-compose.bot-lab.yml` e reiniciando a stack. Não há um serviço de criação e destruição automatizada (on-demand orchestration) de containers e volumes.
2. **Instabilidade Intrínseca de Sessões Locais de WhatsApp**: Como cada bot inicializa o `whatsapp-web.js` em sua própria sandbox e salva a autenticação localmente, a gestão do ciclo de vida das conexões (pareamento via QR Code, re-pareamento, revogação de tokens de autenticação) é de alta fricção. Não há um fluxo automático de recuperação e monitoramento robusto das sessões locais exposto aos usuários finais.
3. **Falta de Billing e Autocadastro**: Não existem rotinas de cobrança (gateways de pagamento), controle de planos de uso (tiers) ou tela/portal de autocadastro (SaaS Frontend UI) onde o tenant possa assinar o serviço e ler o QR Code de forma independente.

---

## 3. Quais riscos operacionais permanecem?

1. **Desconexão Silenciosa do WhatsApp (Silent Desync)**:
   * **Mecânica**: O container do bot pode continuar perfeitamente saudável, com o loop de Heartbeat gravando atualizações normais no banco (`health` = `online`, `stale` = `false`). No entanto, o cliente `whatsapp-web.js` pode ter sido desconectado silenciosamente ou ter seu QR Code invalidado. Nesse estado, a API tentará rotear mensagens normalmente para o bot, que falhará silenciosamente no disparo.
2. **Concorrência de Conexões no PostgreSQL (Db Connection Exhaustion)**:
   * **Mecânica**: Cada container de bot realiza conexões persistentes e pings periódicos de heartbeat a cada 30 segundos. Com a escala horizontal para centenas de tenants ativos, a API e a pilha de bots competirão severamente por conexões ao pool do banco de dados principal, gerando timeouts de banco se não houver um broker leve ou replicação de leitura instalada.
3. **Crescimento Descontrolado de Logs em Disco (I/O Bottlenecks)**:
   * **Mecânica**: O endpoint `/api/bot/logs` lê diretamente do stdout do Docker Daemon. Sem políticas explícitas de log rotation ou log-limits no Docker Daemon local, o crescimento indefinido dos logs locais de instâncias conversacionais ativas pode resultar em estouro de I/O em disco na máquina host.

---

## 4. A Fase 8.4 é realmente WhatsApp Connection Hardening?

**Sim, de forma inquestionável.**

A auditoria pós-8.3 confirma que o elo mais fraco da arquitetura multi-bot neste momento é a sensibilidade do pareamento do WhatsApp. Uma vez que o roteamento dinâmico e o lifecycle estão resolvidos:

* O maior gargalo de suporte técnico em produção é a falha recorrente da biblioteca local `whatsapp-web.js` devido a atualizações de layout do WhatsApp Web ou expirações de sessão.
* Tratar e automatizar de forma resiliente as transições de estados da sessão do WhatsApp (como `auth_failure`, `qr_received`, `ready`, `disconnected`) com auto-recovery no bot é a única maneira de evitar que a equipe de operações seja sobrecarregada por incidentes em produção.

---

## 5. Quais ADRs devem ser criados antes da próxima fase?

Recomenda-se a criação de 3 registros de decisão arquitetural (ADRs) antes de iniciar a Fase 8.4:

1. **ADR 015 — WhatsApp Connection Lifecycle State Machine**: Normalizar os estados internos de conexão de cada bot (`starting`, `waiting_qr`, `ready`, `auth_failure`, `disconnected`) e definir como o Heartbeat deve comunicá-los à API para que a API saiba exatamente a integridade do canal antes de rotear notificações.
2. **ADR 016 — WhatsApp Auto-Recovery Rules**: Definir limites e comportamento para tentativas automáticas de reconexão do bot antes de desistir e marcar a instância como degraded/auth_failure no banco, incluindo descarte de sessões corrompidas locais.
3. **ADR 017 — QR Code Exposure and Security Boundary**: Definir o fluxo seguro para que a API consiga ler o QR Code gerado localmente pelo bot e expô-lo com segurança para um frontend sem expor portas locais de forma insegura.

---

## 6. Existe alguma dívida técnica crítica aberta?

1. **Fallbacks de Compatibilidade Legados**: A tabela `bot_status` e as rotinas de roteamento na API ainda toleram a ausência de parâmetros de multitenancy fazendo fallback para `id = 1` ou `company_id = null`. Embora útil para ambientes dev legados, esse comportamento mascara drifts e abre brechas para data leakage se não for expurgado ou monitorado com severidade alta.
2. **Ausência de Worker de Stale Cleanup**: A detecção de instâncias `stale` é reativa (calculada na leitura do `BotDiscoveryService`). Seria mais resiliente ter um worker periódico em background na API que atualizasse formalmente a coluna `status` de instâncias que sumiram por mais de 5 minutos para `'offline'` ou `'dead'`.

---

## Recomendação Formal para a Próxima Fase

```text
RECOMENDAÇÃO: APROVAR A TRANSIÇÃO PARA A FASE 8.4.
A arquitetura operacional consolidada na 8.3 remove os pontos de host estático e roteia dinamicamente
todas as mensagens e comandos de lifecycle de forma segura por tenant.
O próximo passo lógico obrigatório é o endurecimento (hardening) da sessão e recuperação de conexão
do WhatsApp (Fase 8.4) antes de qualquer abertura de onboarding SaaS comercial.
```
