# Auditoria Pré-Fase 6: company_operational_metrics

**Data**: 2026-06-18  
**Escopo**: Validação da tabela, índices, payloads, estratégias de atualização, consumo e plano de cache para Fase 6

---

## 1. Estrutura Completa da Tabela

### Definição (Migração: 20260619000000_phase5_3_metrics_aggregate.js)

```sql
CREATE TABLE IF NOT EXISTS company_operational_metrics (
  id SERIAL PRIMARY KEY,
  company_id UUID NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  metric_type VARCHAR(50) NOT NULL DEFAULT 'daily',
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

### Características

| Campo | Tipo | Nullable | Índice | Descrição |
|-------|------|----------|--------|-----------|
| `id` | SERIAL | ✗ | PK | Identificador único |
| `company_id` | UUID | ✗ | FK | Tenant (referencia companies.id com cascade) |
| `date` | DATE | ✗ | Parte do Unique | Data da agregação |
| `metric_type` | VARCHAR(50) | ✗ | Parte do Unique | Tipo de métrica (default: 'daily') |
| `data` | JSONB | ✗ | — | Payload agregado em JSON flexível |
| `created_at` | TIMESTAMP | ✗ | — | Data de criação |
| `updated_at` | TIMESTAMP | ✗ | — | Data de última atualização (crítico para cache) |

### Restrições

- **FK CASCADE**: Ao deletar empresa, todas as métricas são cascata-deletadas
- **Sem índice em `updated_at`**: ⚠️ Risco para consultas "dados modificados desde T"

---

## 2. Índices Existentes

### Índice Único Criado

```sql
CREATE UNIQUE INDEX IF NOT EXISTS idx_company_operational_metrics_uniq
  ON company_operational_metrics(company_id, date, metric_type);
```

**Objetivo**: Garantir que não há duplicidade histórica de agregações.

**Chave de Composição**:
- `company_id` (tenant)
- `date` (data da agregação)
- `metric_type` (escopo: 'daily', futuros 'weekly', 'monthly')

**Implicação**: Um tenant não pode ter 2+ registros para a mesma data e tipo de métrica.

### Deficiências Identificadas

| Deficiência | Impacto | Severidade |
|-------------|--------|-----------|
| Sem índice em `company_id` isolado | Queries filtrando por tenant sem date podem ser lentas | 🟡 Média |
| Sem índice em `updated_at` | Invalidação de cache "dados modificados" é O(n) full table scan | 🔴 Alta |
| Sem índice em `date` isolado | Range queries (últimos 30 dias) requerem path full/bitmap | 🟡 Média |

**Recomendação Imediata**:
```sql
-- Fase 6 de preparação
CREATE INDEX idx_company_operational_metrics_company_id 
  ON company_operational_metrics(company_id);

CREATE INDEX idx_company_operational_metrics_date 
  ON company_operational_metrics(date DESC);

CREATE INDEX idx_company_operational_metrics_updated_at 
  ON company_operational_metrics(company_id, updated_at DESC);
```

---

## 3. Tamanho dos Payloads JSONB

### Estrutura Agregada Armazenada

Cada registro `data` JSONB contém:

```json
{
  "appointments": {
    "total": 42,
    "by_status": {
      "completed": 35,
      "confirmed": 5,
      "cancelled": 2,
      "no_show": 0
    }
  },
  "financials": {
    "gross_revenue": 1250.50,
    "commissions": 125.05,
    "net_revenue": 1125.45
  },
  "top_services": [
    {
      "name": "Corte + Barba",
      "quantity": 18,
      "revenue": 450.00
    },
    {
      "name": "Corte",
      "quantity": 12,
      "revenue": 360.00
    }
  ],
  "top_professionals": [
    {
      "id": "uuid",
      "name": "João Silva",
      "quantity": 15,
      "revenue": 500.00,
      "commission": 50.00,
      "net": 450.00
    }
  ]
}
```

### Estimativa de Tamanho

| Elemento | Bytes | Obs |
|----------|-------|-----|
| Metadata JSONB + overhead PG | ~150 B | Chaves, tipos |
| `appointments` object | ~80 B | Total + 8 statuses |
| `financials` object | ~60 B | 3 números grandes |
| `top_services` array (10 items) | ~400 B | Média 40B por item |
| `top_professionals` array (15 items) | ~600 B | Média 40B por item |
| **Total por registro** | **~1.3 KB** | Típico para tenant médio |

**Estimativa anual por tenant (365 dias)**:
- 365 dias × 1.3 KB ≈ **475 KB** (minimal)
- Com variações e crescimento: até **2-3 MB** por ano
- Para 100 tenants: ~**300 MB/ano** (negligenciável)

**Implicação**: Payloads são pequenos. Não há necessidade de compressão ou arquivamento agressivo na Fase 6.

---

## 4. Estratégia Atual de Atualização

### 4.1 Mecanismo: Async Job via BullMQ

**Fila**: `metrics.aggregate`  
**Job Name**: `metrics_aggregate`  
**Worker**: Processa via `api/src/jobs/metricsAggregateJobs.js`

### 4.2 Fluxo de Atualização

```
┌─────────────────────────────────────┐
│ 1. Disparo (quando?)                │
│    - Ad-hoc via endpoint?           │
│    - Scheduled job diário?          │
│    - Trigger em agendamento?        │
└──────────────┬──────────────────────┘
               ↓
┌─────────────────────────────────────┐
│ 2. Envelope & Enfileiramento        │
│    buildMetricsAggregateJobEnvelope │
│    enqueueMetricsAggregateJob()     │
└──────────────┬──────────────────────┘
               ↓
┌─────────────────────────────────────┐
│ 3. BullMQ Redis Queue               │
│    Job ID deduplicado:              │
│    metric:daily:{companyId}:{date}  │
└──────────────┬──────────────────────┘
               ↓
┌─────────────────────────────────────┐
│ 4. Worker Processa                  │
│    processMetricsAggregateJob()     │
│    - Query aggregations             │
│    - Calculate summaries            │
└──────────────┬──────────────────────┘
               ↓
┌─────────────────────────────────────┐
│ 5. Banco de Dados                   │
│    UPSERT strategy (veja 4.3)       │
└─────────────────────────────────────┘
```

### 4.3 Estratégia SQL de Atualização: UPSERT

```javascript
await pool.query(
  `INSERT INTO company_operational_metrics (company_id, date, metric_type, data, updated_at)
   VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
   ON CONFLICT (company_id, date, metric_type)
   DO UPDATE SET data = EXCLUDED.data, updated_at = CURRENT_TIMESTAMP`,
  [companyId, date, metricType, JSON.stringify(aggregatedData)]
);
```

**Decisão**: **UPSERT (INSERT ... ON CONFLICT ... DO UPDATE)**

| Operação | Comportamento | Vantagem | Risco |
|----------|---------------|---------|-------|
| **INSERT** | Novo registro | Operação isolada | Duplicidade se job falha e retenta |
| **UPDATE** | Substitui data | Simples | Perde histórico de tentativas anteriores |
| **UPSERT** | Insert ou update | ✓ Idempotente | Completo |

**Análise**:
- ✓ Idempotente: Job pode retenta sem risco de duplicidade
- ✓ `updated_at` sempre refletido em tempo real
- ✓ Sem bloqueio de lock explícito (UPSERT usa algoritmo otimista)
- ⚠️ Se a mesma métrica for requisitada 2x no mesmo dia, a 2ª sobrescreve a 1ª (esperado)

### 4.4 Disparo: TBD para Fase 6

**Atualmente**: Sem evidência de disparo automático mapeado.

**Candidatos**:
1. **Endpoint manual** (`POST /api/metrics/aggregate?date=2026-06-18`)
2. **Scheduled job diário** (via node-cron ou BullMQ recurring)
3. **Event-driven** (trigger ao finalizar agendamento)

⚠️ **Crítico**: Fase 6 deve especificar quem dispara e com que frequência.

---

## 5. Como o Dashboard Atualmente Busca Métricas

### 5.1 Endpoint Atual

**Rota**: `GET /api/metrics`  
**Middleware**: `requireTenantCompanyId(req, res)` (tenant context obrigatório)

### 5.2 Código (api/src/server.js:2537)

```javascript
app.get('/api/metrics', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list metrics.',
            code: 'METRICS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const days = Math.min(90, Math.max(1, parseInt(req.query.days) || 30));
        const result = await pool.query(
            'SELECT * FROM metrics WHERE company_id = $2 ORDER BY date DESC LIMIT $1',
            [days, companyId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch metrics' });
    }
});
```

### 5.3 Análise

**Problema Crítico**: A query aponta para tabela `metrics` (legacy), não `company_operational_metrics`.

```sql
SELECT * FROM metrics WHERE company_id = $2 ORDER BY date DESC LIMIT $1
```

**Tabela Legacy** (`metrics`):
- Sem `company_id` (globais, não multitenancy)
- Campos antigos: `total_mensagens`, `respostas_corretas`, `fallbacks_acionados`, etc.
- Sem JSONB flexível

**Implicação**:
- ✗ `/api/metrics` NÃO consome `company_operational_metrics` ainda
- ✓ `company_operational_metrics` foi criada mas não está integrada ao dashboard
- 🔴 **Fase 6 deve atualizar essa query**

### 5.4 Frontend (Dashboard.jsx)

```javascript
fetchWithAuth(`${API_URL}/api/metrics`)
  .then(e => e.json())
  .then(e => setMetrics(Array.isArray(e) ? e.reverse() : []))
  .catch(e => console.error(e))
```

**Padrão**: Fetch simples, reverse cronológico (recentes primeiro).

**Cache atual**: Nenhum (refetch a cada carregamento da page).

---

## 6. Endpoints que Podem Consumir Métricas Agregadas

### 6.1 Candidatos Diretos

| Endpoint | Tabela Atual | Pode Migrar? | Prioridade |
|----------|--------------|--------------|-----------|
| `GET /api/metrics` | `metrics` (legacy) | ✓ Sim | 🔴 P0 |
| `GET /api/appointments?summary=1` | Calcula live | ✓ Sim | 🟠 P1 |
| `GET /api/professionals/:id?stats=1` | Calcula live | ✓ Sim | 🟠 P1 |
| `GET /api/dashboard/summary` | Múltiplas queries | ✓ Sim | 🟠 P1 |
| `GET /api/reports/daily?date=X` | `appointment_financial_items` | ✓ Parcial | 🟡 P2 |

### 6.2 Novo Endpoint Recomendado para Fase 6

```javascript
app.get('/api/metrics/:metricType', async (req, res) => {
  // GET /api/metrics/daily?date=2026-06-18&days=30
  // Consome company_operational_metrics com cache Redis
});
```

---

## 7. Caches Necessários na Fase 6

### Aprovado via docs/cache-strategy.md

**Candidatos já aprovados**:
- ✓ `tenant:{company_id}:settings:{category}`
- ✓ `tenant:{company_id}:services:list`
- ✓ `tenant:{company_id}:products:list`
- ✓ `tenant:{company_id}:dashboard:summary:{date}` ← **Inclui métricas**
- ✓ `tenant:{company_id}:availability:calculated`

### 7.1 Caches para company_operational_metrics

#### Cache 1: Metric Daily por Tenant

```
Key: tenant:{company_id}:metrics:daily:{date}
Value: JSON (resultado de SELECT ... FROM company_operational_metrics WHERE ...)
TTL: 3600s (1 hora) — métricas mudam quando job re-roda
Invalidação: Disparada manualmente ou após job completar
```

#### Cache 2: Metric Range (últimos N dias)

```
Key: tenant:{company_id}:metrics:range:{startDate}_{endDate}
Value: Array de registros
TTL: 900s (15 min) — range é mais dinâmico
Invalidação: Quando qualquer métrica no range é atualizada
```

#### Cache 3: Metric Summary por Tenant

```
Key: tenant:{company_id}:metrics:summary:{metricType}
Value: Agregação extra (e.g., média de 7 dias, trend)
TTL: 1800s (30 min)
Invalidação: Quando novo dia completa agregação
```

### 7.2 Estratégia de Invalidação

**Disparo do Job**:
```javascript
// Após processMetricsAggregateJob() completar com sucesso:
await redis.del(`tenant:${companyId}:metrics:daily:${date}`);
await redis.del(`tenant:${companyId}:metrics:range:*`);
await redis.del(`tenant:${companyId}:metrics:summary:*`);
```

**Padrão Aprovado**: ✓ Invalidação explícita (não TTL puro).

---

## 8. Riscos de Invalidação de Cache

### 8.1 Cenários de Invalidação Incorreta

| Cenário | Risco | Mitigation |
|---------|-------|-----------|
| Job falha na tentativa 1/3 | Cache fica stale | Job Logs rastreiam tentativas; invalidação apenas após sucesso final |
| Múltiplos jobs para mesma data concorrem | Cache inconsistente | Job ID deduplicado (`metric:daily:{companyId}:{date}`) garante sequência |
| User requisita agregação de data passada que já foi agregada | Cache sobrescrito | OK: UPSERT sempre sobrescreve; frontend deve buscar servidor se duvidoso |
| Dados de appointment mudam após métrica agregada | Métrica fica desatualizada | ⚠️ Expected; requer re-disparo manual ou scheduled job |

### 8.2 Riscos Altos Identificados

#### 🔴 Risco 1: Sem Evento Explícito de Disparo

**Problema**: Não está claro quando métricas são re-calculadas.

**Impacto**: Cache pode ficar indefinidamente stale se job não for disparado.

**Mitigation**:
- Definir cron job diário: `0 1 * * *` (1 AM) re-agregando dias anteriores
- ou: Endpoint manual com rate limit
- ou: Event stream (appointment.completed → enqueue metrics.aggregate)

#### 🔴 Risco 2: Sem Índice em `updated_at`

**Problema**: Queries para "dados atualizados desde T" são lentas.

**Impacto**: Cache invalidation logic pode fazer full table scan.

**Mitigation**: Adicionar índice (vide seção 2).

#### 🟡 Risco 3: Mutação de Dados Históricos

**Problema**: Se appointment.total_price é corrigido retroativamente, métrica antiga fica incorreta.

**Impacto**: Sem trigger, não há invalidação automática.

**Mitigation**:
- Implementar `updated_at` check em appointment updates
- Se data passada foi modificada, disparar re-agregação desse dia

#### 🟡 Risco 4: Explosão de Cache Keys

**Problema**: `tenant:{company_id}:metrics:range:*` pode ter muitas combinações.

**Impacto**: Redis fills up; memory waste.

**Mitigation**: Apenas cachear ranges "comuns" (últimos 7, 30, 90 dias).

---

## 9. Estratégia Recomendada de TTL por Tipo de Dado

### 9.1 Matriz TTL Aprovada

| Tipo de Dado | Chave | TTL | Razão | Invalidação |
|--------------|-------|-----|-------|-----------|
| **Métrica diária específica** | `tenant:{cid}:metrics:daily:{date}` | **3600s** (1h) | Dados históricos; job roda 1x/dia | Explícita após job completar |
| **Métrica atual (hoje)** | `tenant:{cid}:metrics:today` | **300s** (5min) | Dinâmico; dados do dia mudam | Disparada a cada novo appointment |
| **Métrica range** | `tenant:{cid}:metrics:range:{startDate}_{endDate}` | **900s** (15min) | Agregação de múltiplos dias | Explícita quando qualquer dia muda |
| **Métrica summary (trend)** | `tenant:{cid}:metrics:summary:{type}` | **1800s** (30min) | Cálculo custoso; menos crítico | A cada novo dia + 30min TTL |
| **Dashboard summary** | `tenant:{cid}:dashboard:summary:{date}` | **600s** (10min) | UI-facing; deve refletir recente | Explícita em mudanças críticas |
| **Availability calculada** | `tenant:{cid}:availability:calculated` | **1200s** (20min) | Afeta agendamentos; deve ser frescos | Disparada em bloqueio/desbloqueio |

### 9.2 Lógica de Renovação

**Padrão Aprovado**:
- ✓ TTL fixo + Invalidação explícita
- ✓ Não usar "sliding expiration" (reset a cada hit)
- ✓ Registrar invalidação em logs para auditoria

```javascript
// Exemplo: Invalidação após job completar
async function invalidateMetricsCache(redis, companyId, date) {
  const keys = [
    `tenant:${companyId}:metrics:daily:${date}`,
    `tenant:${companyId}:metrics:range:*`,
    `tenant:${companyId}:metrics:summary:*`
  ];
  
  for (const pattern of keys) {
    if (pattern.includes('*')) {
      const results = await redis.keys(pattern);
      if (results.length > 0) await redis.del(...results);
    } else {
      await redis.del(pattern);
    }
  }
  
  console.log(`[CACHE_INVALIDATION] Metrics for ${companyId} on ${date} invalidated`);
}
```

---

## 10. Recomendações para Fase 6

### 10.1 Obrigatoriedades (Blocker)

- [ ] **Adicionar índices** em `company_id`, `date`, `updated_at`
- [ ] **Atualizar `/api/metrics`** para consultar `company_operational_metrics` em vez de `metrics` (legacy)
- [ ] **Definir disparo** do job (cron diário vs. manual vs. event-driven)
- [ ] **Implementar cache Redis** com padrão `tenant:{cid}:metrics:*`
- [ ] **Validar deduplicação** de jobs (garantir que metric:daily:{cid}:{date} é único)

### 10.2 Fortemente Recomendado

- [ ] Adicionar endpoint `GET /api/metrics/:metricType?date=X&days=N` com cache integrado
- [ ] Implementar invalidação explícita em `processMetricsAggregateJob()` complete/fail
- [ ] Adicionar `request_id` tracking para rastreabilidade de cache hits/misses
- [ ] Documentar matriz de TTL e regras de invalidação em runbook operacional

### 10.3 Melhorias Futuras (Fase 7+)

- [ ] Implementar scheduled job diário (node-cron) para re-agregação automática
- [ ] Webhook/Event stream para mutações retroativas (appointment price change → re-aggregate)
- [ ] Dashboard UI para manualmente invalidar cache se necessário
- [ ] Métrica de cache hit/miss ratio para observabilidade

---

## 11. Exemplos de Implementação Mínima (Pseudocódigo)

### 11.1 Query com Cache

```javascript
async function getMetricsForDate(pool, redis, companyId, date) {
  const cacheKey = `tenant:${companyId}:metrics:daily:${date}`;
  
  // 1. Tentar cache
  const cached = await redis.get(cacheKey);
  if (cached) {
    console.log(`[CACHE_HIT] ${cacheKey}`);
    return JSON.parse(cached);
  }
  
  // 2. Query banco
  const result = await pool.query(
    `SELECT id, date, metric_type, data, updated_at 
     FROM company_operational_metrics 
     WHERE company_id = $1 AND date = $2 AND metric_type = 'daily'`,
    [companyId, date]
  );
  
  const record = result.rows[0] || null;
  
  // 3. Cachear se encontrado
  if (record) {
    await redis.setex(cacheKey, 3600, JSON.stringify(record));
    console.log(`[CACHE_SET] ${cacheKey}`);
  }
  
  return record;
}
```

### 11.2 Invalidação Após Job Completar

```javascript
// Em processMetricsAggregateJob() ao final:
if (status === 'completed') {
  const cacheKey = `tenant:${companyId}:metrics:daily:${date}`;
  await redis.del(cacheKey);
  console.log(`[CACHE_INVALIDATED] ${cacheKey}`);
}
```

### 11.3 Índices SQL Recomendados

```sql
-- Execute na Fase 6 preparação
ALTER TABLE company_operational_metrics ADD COLUMN IF NOT EXISTS company_id UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000';

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_com_op_metrics_company_date_asc
  ON company_operational_metrics(company_id, date DESC);

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_com_op_metrics_updated_at
  ON company_operational_metrics(company_id, updated_at DESC);

-- Validação
SELECT 
  schemaname, tablename, indexname 
FROM pg_indexes 
WHERE tablename = 'company_operational_metrics'
ORDER BY indexname;
```

---

## 12. Conclusão

### Estado Atual (Fase 5.3)

✓ Tabela `company_operational_metrics` criada e populada via job async  
✓ Índice único `(company_id, date, metric_type)` garante deduplicação  
✓ Estrutura JSONB flexível permite evolução sem migrações  
✓ Payload pequeno (~1.3 KB/dia/tenant) é escalável  
✓ UPSERT strategy torna agregação idempotente  

❌ `/api/metrics` ainda consome tabela legacy (`metrics`)  
❌ Sem índices auxiliares → risco de queries lentas  
❌ Sem cache Redis integrado  
❌ Sem mecanismo claro de disparo (cron/manual/event)  

### Readiness para Fase 6

**Recomendação**: ✓ **VERDE COM RESSALVAS**

Fase 6 pode prosseguir com cache Redis, mas **DEVE**:
1. Adicionar índices (blocker técnico)
2. Conectar dashboard ao novo endpoint
3. Definir estratégia de TTL/invalidação
4. Estabelecer SLA de data freshness

**Risco Residual**: Sem disparo automático definido, cache pode ficar indefinidamente stale.

**Data Recomendada de Gate Review**: Antes de merge de Fase 6, validar índices + dispatcher implementados.

