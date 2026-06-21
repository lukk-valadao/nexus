# Relatório de Preparação de Read/Write Split (Fase 7.3)

Este relatório detalha as alterações estruturais aplicadas na **Fase 7.3** para preparar a API do Nexus para a futura segregação entre operações de leitura e escrita. O objetivo principal foi criar a infraestrutura lógica (Database Router) e migrar fluxos de leitura piloto sem provisionar réplicas físicas ou alterar regras de negócio.

---

## 1. Arquitetura do Roteador de Banco de Dados

Foi criada a camada central em `api/src/db/databaseRouter.js` responsável por expor:
1. `getReadPool()`: Retorna o pool do banco de dados configurado para leituras.
2. `getWritePool()`: Retorna o pool do banco de dados configurado para escritas.
3. `queryRead(sql, params, options)`: Executa uma query sobre o pool de leitura, registrando métricas de duração e logs estruturados em ambiente de desenvolvimento.
4. `queryWrite(sql, params, options)`: Executa uma query sobre o pool de escrita com logs correspondentes.
5. `closePools()`: Encerra os pools de forma controlada (essencial para evitar leaks de conexão nos testes).

### Regra de Fallback de Configuração
O router analisa as seguintes variáveis de ambiente:
* `DATABASE_READ_URL`: Se definida, inicializa o pool de leitura apontando para este endereço. Caso contrário, cai para a URL genérica (`DATABASE_URL`).
* `DATABASE_WRITE_URL`: Se definida, inicializa o pool de escrita apontando para este endereço. Caso contrário, cai para a URL genérica (`DATABASE_URL`).
* **Fallback Geral**: Se nenhuma das variáveis de conexão em string única estiver configurada, o router utiliza as credenciais legadas do ambiente (`DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_PORT`).

---

## 2. Fluxos Piloto Migrados (`metricsRepository` & `appointmentFinanceApiService`)

Dois fluxos analíticos de leitura foram selecionados para validar a separação de tráfego de leitura:

1. **[metricsRepository.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/metricsRepository.js)**:
   * As funções `findDailyMetric`, `findMetricsRange` e `findLatestMetrics` foram alteradas para direcionar suas chamadas SQL para a função `queryRead` do roteador.
   * Preservou-se compatibilidade com os testes existentes: se um pool mockado (como `MockPool` da suíte de teste) for passado por parâmetro, a chamada segue no pool mockado. Caso contrário, assume o pool de leitura da API.
2. **[appointmentFinanceApiService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/appointmentFinanceApiService.js)**:
   * As funções `getFinanceStats` e `getProfessionalFinanceSnapshot` (utilizadas em fallback de caches estatísticos e painéis) foram migradas para executar via `queryRead`.

---

## 3. Observabilidade e Logs Controlados

Foi implementado log de auditoria de queries no console (ativado em ambiente de `development` ou por meio da flag `DB_DEBUG=true`). Esses logs ajudam a diagnosticar o tráfego que está fluindo por cada canal e omitem qualquer corpo de dados completo para segurança.
* Exemplo de log de leitura: `[DB_READ_QUERY] duration=15ms sql="SELECT data, date, updated_at FROM company_operational_metrics..."`
* Exemplo de log de escrita: `[DB_WRITE_QUERY] duration=8ms sql="SELECT 4 as val..."`

---

## 4. Testes Executados e Validação

Uma suíte de testes de integração robusta foi criada sob [databaseRouter.test.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/__tests__/databaseRouter.test.js) cobrindo:
1. **Fallback de conexões**:
   - `readPool` utiliza `DATABASE_READ_URL` quando disponível e cai para `DATABASE_URL` quando ausente.
   - `writePool` utiliza `DATABASE_WRITE_URL` quando disponível e cai para `DATABASE_URL` quando ausente.
   - Ambos caem para as variáveis de ambiente estruturadas (`DB_USER`, `DB_PASSWORD`, etc.) se as URLs estiverem ausentes.
2. **Execução de Queries e Logs**:
   - Validação de que queries simples (`SELECT 1`) rodam com sucesso tanto no pool de leitura quanto no de escrita contra a base real de testes PostgreSQL do Docker.
   - Validação de que logs de debug `[DB_READ_QUERY]` e `[DB_WRITE_QUERY]` são disparados corretamente.

**Resultado Global da Suíte de Testes**:
* **Total de testes executados**: 209 testes
* **Total de testes passando**: 209 testes (100% de sucesso)
* **Status do Worker e Redis**: Totalmente saudáveis e aprovados nos healthchecks de rotina.

---

## 5. Riscos Residuais

1. **Aumento de Pool de Conexões**: Ao criar duas pools Postgres distintas (`readPool` e `writePool`), o total de conexões TCP abertas contra o banco de dados em produção pode dobrar. Em ambientes com recursos de memória limitados, recomenda-se configurar limites de conexões baixos no pool Postgres (`max: 10` ou similar por pool) ou utilizar um PgBouncer no futuro.
2. **Mutabilidade em Pool de Leitura**: Se uma rota migrada para `queryRead` contiver uma operação de gravação oculta por desvio de escopo, a operação falhará no futuro caso o `readPool` aponte para uma réplica somente leitura. Essa validação detalhada de escrita deve ser feita em ambiente de homologação.

---

## 6. Recomendação para a Próxima Fase (Fase 7.4)

Com a camada do `databaseRouter` estabelecida e provada, o sistema está pronto para a migração total de reads e implantação física:
1. **Migração Massiva de Reads**: Migrar as rotas restantes de listagem do Express em `server.js` (como `GET /api/professionals`, `GET /api/services`, `GET /api/products`, etc.) para usar `databaseRouter.queryRead`.
2. **Provisionamento da Read Replica**: Configurar um container de réplica do PostgreSQL no Docker Compose e mapeá-lo sob a variável `DATABASE_READ_URL` em ambiente de staging para monitoramento de sincronização de dados.
