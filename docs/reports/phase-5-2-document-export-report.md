# Fase 5.2 - Document Export

## Resumo Executivo

A Fase 5.2 migrou a geração e exportação de documentos e PDFs pesados do Nexus para a camada assíncrona (fila `exports.documents` / job `document_export`).

Entregas principais:
- Fila `exports.documents` configurada com BullMQ.
- Job `document_export` com suporte a:
  - Comprovante de agendamento (Appointment Receipt) em PDF.
  - Relatório diário (Daily Report) em PDF.
- Validação e segurança:
  - `companyId` validado como UUID válido no enqueue do job.
  - Payload mínimo livre de dados sensíveis desnecessários.
- Rastreabilidade em banco:
  - Ciclo de vida completo registrado na tabela `job_logs` (`queued`, `active`, `completed`, `failed`, `dead_letter`).
- Retries e resiliência:
  - `attempts: 3`
  - Backoff exponencial com delay base de 2s.
- Deduplicação inteligente de enfiles por chave determinística:
  - `export:<exportType>:<companyId>:<entityId ou reference>`
- Preservação de fallback síncrono completo se Redis ou a fila estiverem offline, sem interromper o fluxo do usuário.

---

## Arquivos Alterados e Criados

### Serviços
- `api/src/services/appointmentReceiptPdfService.js` (Criado): Serviço que gera o PDF do comprovante usando a biblioteca `pdfkit`.

### Camada de Filas & Jobs
- `api/src/jobs/documentExportJobs.js` (Criado): Definição de envelopes de job, lógica de enqueue, validação de payload, deduplicação e worker handler.
- `api/src/jobs/queueRegistry.js` (Alterado): Adição e exportação do getter `getDocumentExportQueue`.
- `api/src/jobs/worker.js` (Alterado): Lógica de inicialização e monitoramento do worker dedicado à fila `exports.documents`.

### Controllers & Rotas
- `api/src/controllers/appointmentReceiptController.js` (Alterado): Suporte a enfileiramento assíncrono e resposta com buffer PDF síncrono.
- `api/src/controllers/dailyReportController.js` (Alterado): Lógica de enfileiramento assíncrono e fallback no endpoint de PDF do relatório diário.
- `api/src/server.js` (Alterado): Integração das rotas com a nova fila e parametrização.

### Healthcheck
- `api/scripts/worker-healthcheck.js` (Alterado): Monitoramento estendido para a nova fila `exports.documents`.

### Testes Unitários e de Integração
- `api/src/__tests__/appointmentReceiptPdfService.test.js` (Criado): Garante que a geração de PDF de comprovante funciona e cria buffers PDFKit íntegros.
- `api/src/__tests__/documentExportJobs.test.js` (Criado): Cobre validação, deduplicação, retries, logs em DB e processamento dos jobs do worker.
- `api/src/__tests__/appointmentReceiptController.test.js` (Alterado): Garante compatibilidade síncrona/assíncrona e fluxo de fallback.
- `api/src/__tests__/dailyReportController.test.js` (Alterado): Garante compatibilidade assíncrona, enfileiramento e fallback na rota de PDF do relatório.

---

## Validação e Resultados de Testes

Os testes e checagens foram executados via Docker no ambiente local.

### 1. Suíte de Testes (151/151 testes passando)
```bash
docker compose -f docker-compose.yml -f docker-compose.test.yml run --rm api-test
```
Resultado:
- **Total de testes:** 151
- **Passando:** 151
- **Falhando:** 0

### 2. Healthcheck do Worker
```bash
docker compose run --rm api npm run worker:healthcheck
```
Resultado:
```json
{"status":"ok","database":"ok","redis":"PONG","queues":["reports.daily","notifications.dispatch","exports.documents"]}
```

### 3. Subida em Produção Local e Verificação do Worker
```bash
docker compose build api worker
docker compose up -d api worker
docker compose logs worker --tail=120
```
Logs de inicialização do worker:
```
worker-1  | [WORKER] Starting Nexus worker {
worker-1  |   queues: [ 'reports.daily', 'notifications.dispatch', 'exports.documents' ],
worker-1  |   redis: 'redis://redis:6379',
worker-1  |   apiPort: 3001
worker-1  | }
worker-1  | [WORKER] Redis connection ready
worker-1  | [WORKER] Worker ready { queue: 'reports.daily' }
worker-1  | [WORKER] Worker ready { queue: 'exports.documents' }
worker-1  | [WORKER] Worker ready { queue: 'notifications.dispatch' }
```

---

## Riscos Conhecidos

- **Dependência de Cache no Futuro:** Como o volume de relatórios exportados cresce com o tempo, o worker consome recursos na compilação do PDF se a geração de relatórios pesados não for otimizada ou cacheada (para ser tratado na Fase 6 - Cache).
- **Falha Silenciosa de Redis:** Monitorar que o fallback síncrono responda tempestivamente quando o Redis estiver inacessível para evitar travamento da requisição em chamadas diretas.

---

## Próximo Candidato

- **Fase 5.3 — metrics.aggregate:** Consolidar métricas e agregações periódicas por tenant em jobs agendados/em fila para desonerar leituras analíticas pesadas.
