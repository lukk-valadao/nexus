# Estratégia de Cache do Nexus

## Objetivo

Definir o uso de cache como acelerador controlado e seguro, não como compensação de consultas mal otimizadas, garantindo isolamento total entre tenants (Multitenancy).

## Estado Atual (Fase 6.1 — Cache Foundation)

Na Fase 6.1, foi estruturada a fundação de cache Redis para métricas operacionais, centralizando chaves, segurança, TTLs e controle de concorrência/invalidação.

### Características Principais
* **Isolamento de Tenants**: Todas as chaves do Redis obrigatoriamente incluem a partição do `companyId` (UUID v4 válido).
* **Namespace Padronizado**: Prefixo obrigatório `nexus:`.
* **Sem Cache Stampede**: Mecanismo de flags de reconstrução (`rebuilding`) para evitar cache poluido por dados antigos enquanto tarefas assíncronas do BullMQ estão reprocessando dados.
* **Segurança de Varreduras**: Proibição de comandos bloqueantes como `KEYS()`. Apenas varreduras por `SCAN` controlado são permitidas se necessárias.

---

## Convenção de Chaves (Redis Namespaces)

As chaves do cache no Redis seguem o padrão estruturado e prefixado:

| Tipo de Dado / Uso | Padrão de Chave Redis | Exemplos |
| :--- | :--- | :--- |
| **Métricas Diárias** | `nexus:company:<companyId>:metrics:daily:<date>` | `nexus:company:uuid-1234:metrics:daily:2026-06-18` |
| **Métricas do Dia Atual** | `nexus:company:<companyId>:metrics:today` | `nexus:company:uuid-1234:metrics:today` |
| **Resumos de Métricas** | `nexus:company:<companyId>:metrics:summary` | `nexus:company:uuid-1234:metrics:summary` |
| **Flag de Reprocessamento** | `nexus:company:<companyId>:<metrics|finance>:daily:<date>:rebuilding` | `nexus:company:uuid-1234:metrics:daily:2026-06-18:rebuilding` |
| **Faturamento Diário** | `nexus:company:<companyId>:finance:daily:<date>` | `nexus:company:uuid-1234:finance:daily:2026-06-18` |
| **Faturamento por Intervalo** | `nexus:company:<companyId>:finance:range:<hash>` | `nexus:company:uuid-1234:finance:range:abc123hash` |
| **Resumos Financeiros** | `nexus:company:<companyId>:finance:summary` | `nexus:company:uuid-1234:finance:summary` |

---

## Estratégia de TTL (Time To Live)

Os TTLs são centralizados pelas funções `resolveMetricsTTL` e `resolveFinanceTTL` do `redisCacheService.js` para evitar duplicação ou divergência de tempo de expiração pelo código:

* **Métricas Operacionais**:
  * **Hoje / Tempo Real (`today` ou data atual)**: **300 segundos** (5 minutos).
  * **Datas Passadas (`past` ou data < hoje)**: **7 dias** (604800 segundos).
  * **Resumos (`summary`)**: **1800 segundos** (30 minutos).
  * **Intervalos de Busca (`range`)**: **900 segundos** (15 minutos).
* **Métricas Financeiras**:
  * **Hoje / Diário (`daily` ou `today`)**: **300 segundos** (5 minutos).
  * **Intervalos de Busca (`range`)**: **900 segundos** (15 minutos).
  * **Resumo Financeiro (`summary`)**: **1800 segundos** (30 minutos).


---

## Camada Central: `redisCacheService.js`

Toda e qualquer interação com o Redis para cache de métricas deve utilizar o arquivo [redisCacheService.js](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/redisCacheService.js), que expõe os seguintes métodos padronizados:

* `getJson(key, options)`: Lê e desserializa o JSON do cache (registra `CACHE_HIT` / `CACHE_MISS`).
* `setJson(key, value, ttl, options)`: Serializa e armazena o JSON (registra `CACHE_SET`).
* `deleteKey(key, options)`: Remove a chave do cache (registra `CACHE_DELETE`).
* `getOrSetJson(key, fetchFn, ttl, options)`: Atalho inteligente para ler ou buscar (via `fetchFn`) e atualizar o cache, respeitando as flags de `rebuilding`.
* `setRebuildFlag(key, ttl, options)` / `clearRebuildFlag(key, options)`: Marca ou limpa o indicador de reprocessamento em andamento (registra `CACHE_REBUILD_START` / `CACHE_REBUILD_END`).
* `isRebuilding(key, options)`: Retorna se a chave está em processo de re-cálculo assíncrono.

---

## Regras de Invalidação

* **Alteração em Agendamentos / Faturamento**:
  * Mutação no dia corrente $\rightarrow$ Invalida `metrics:today` e enfileira reprocessamento em `metrics.aggregate`.
  * Mutação retroativa (data passada) $\rightarrow$ Invalida a chave específica do dia `metrics:daily:YYYY-MM-DD`, marca o rebuild flag correspondente e dispara o job assíncrono.
* **Atualização em Configurações (Settings)**:
  * Invalida as chaves de configuração do tenant.
