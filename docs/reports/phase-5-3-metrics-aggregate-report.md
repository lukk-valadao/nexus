# Fase 5.3 - Metrics Aggregation

## Resumo Executivo

A Fase 5.3 implementou a consolidação assíncrona e isolada de métricas operacionais por tenant usando BullMQ/Redis/Worker, preparando o Nexus para cache e dashboards mais leves.

Entregas principais:
- Fila `metrics.aggregate` e job `metrics_aggregate` criados e integrados com o ecossistema do BullMQ.
- Agregação de dados operacionais por `companyId`:
  - Total de agendamentos (`appointments`).
  - Agendamentos por status (`status`).
  - Faturamento bruto (`gross_revenue`).
  - Comissões pagas aos profissionais (`commissions`).
  - Líquido da barbearia (`net_revenue`).
  - Serviços mais vendidos (ordenados por quantidade e receita).
  - Profissionais ranqueados por receita gerada/quantidade de agendamentos atendidos.
  - Cancelamentos e no-shows (statuses `cancelled` e `no_show`).
- Criação e aplicação da tabela `company_operational_metrics` via migração (`20260619000000_phase5_3_metrics_aggregate.js`), que armazena os agregados em formato JSONB flexível e tenant-safe.
- Regra de deduplicação determinística rigorosa por jobId:
  - `metric:<scope>:<companyId>:<date/reference>`
- Registro de todo o ciclo de vida do job em `job_logs` (`queued`, `active`, `completed`, `failed`, `dead_letter`).
- Suporte a retries (3 tentativas) com backoff exponencial (atraso base de 2s).
- Validação estrita de `companyId` como UUID válido.

---

## Arquivos Alterados e Criados

### Migrações de Banco de Dados
- [20260619000000_phase5_3_metrics_aggregate.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/migrations/20260619000000_phase5_3_metrics_aggregate.js) (Criado): Migração para criar a tabela `company_operational_metrics` e seu índice único por `(company_id, date, metric_type)`.

### Camada de Filas & Jobs
- [metricsAggregateJobs.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/jobs/metricsAggregateJobs.js) (Criado): Lógica de enfileiramento, envelope, worker processing e queries no banco.
- [queueRegistry.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/jobs/queueRegistry.js) (Alterado): Getter para a fila `metrics.aggregate`.
- [worker.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/jobs/worker.js) (Alterado): Instanciação e monitoramento do worker associado à fila `metrics.aggregate`.

### Healthcheck e Utilitários
- [worker-healthcheck.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/scripts/worker-healthcheck.js) (Alterado): Inclusão da fila `metrics.aggregate` no healthcheck de queues.

### Testes Unitários e de Integração
- [metricsAggregateJobs.test.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/__tests__/metricsAggregateJobs.test.js) (Criado): Testes de enfileiramento, deduplicação, agregação SQL tenant-safe e DLQ.

---

## Validação e Resultados de Testes

As validações foram executadas no ambiente de contêineres Docker local.

### 1. Execução de Testes Unitários e Integração (159/159 testes passando)
```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml build api-test
docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test
```
Resultado:
- **Total de testes:** 159
- **Passando:** 159
- **Falhando:** 0

### 2. Execução das Migrações e Healthcheck do Worker
```bash
docker compose exec -T api npm run migrate:up
docker compose run --rm api npm run worker:healthcheck
```
Resultado do healthcheck:
```json
{"status":"ok","database":"ok","redis":"PONG","queues":["reports.daily","notifications.dispatch","exports.documents","metrics.aggregate"]}
```

### 3. Subida em Produção Local e Verificação do Worker
```bash
docker compose build api worker
docker compose up -d api worker
docker compose logs worker --tail=120
```
Logs do worker registrando a fila de métricas:
```
worker-1  | [WORKER] Starting Nexus worker {
worker-1  |   queues: [
worker-1  |     'reports.daily',
worker-1  |     'notifications.dispatch',
worker-1  |     'exports.documents',
worker-1  |     'metrics.aggregate'
worker-1  |   ],
worker-1  |   redis: 'redis://redis:6379',
worker-1  |   apiPort: 3001
worker-1  | }
worker-1  | [WORKER] Redis connection ready
worker-1  | [WORKER] Worker ready { queue: 'exports.documents' }
worker-1  | [WORKER] Worker ready { queue: 'notifications.dispatch' }
worker-1  | [WORKER] Worker ready { queue: 'reports.daily' }
worker-1  | [WORKER] Worker ready { queue: 'metrics.aggregate' }
```

---

## Riscos Conhecidos

- **Processamento Acumulado:** Se muitos tenants solicitarem agregação simultânea no mesmo intervalo de tempo para datas históricas, pode haver contenção de CPU ou conexões no banco de dados. Contudo, a fila e o controle de concorrência mitigam esse pico.
- **Deduplicação Estrita:** A deduplicação por `metric:<scope>:<companyId>:<date/reference>` impede execuções paralelas concorrentes para o mesmo tenant e mesma referência. No entanto, se houver alteração nos dados após a agregação já ter concluído, uma nova requisição com ID de job diferente ou após a conclusão da fila deve ser acionada.

---

## Próximo Candidato

- **Fase 6 — Cache e Otimização:** Utilizar as métricas persistidas na tabela `company_operational_metrics` para alimentar o cache do Redis e desonerar completamente o dashboard atual, eliminando consultas pesadas em tempo real sob HTTP.
