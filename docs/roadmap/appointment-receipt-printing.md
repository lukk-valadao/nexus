# Plano de Implementação, Botão de Impressão de Comprovante

## Contexto

O projeto está estável. A implementação deve ser feita em fases pequenas, com testes entre elas, sem avançar para a próxima fase sem autorização explícita.

A impressora identificada é uma Elgin i7, impressora térmica de cupom, geralmente USB e compatível com ESC/POS. Como o sistema roda em nuvem, a impressão real dependerá futuramente de uma ponte local no computador da barbearia.

Neste momento, a prioridade é criar uma base segura para o comprovante, sem mexer em hardware e sem criar fluxo de impressão real.

---

## Regra geral de segurança

Antes de qualquer fase:

```bash
git status
git branch --show-current
git log --oneline -5
```

Se houver alterações não commitadas, parar e informar.

Não fazer deploy.

Não alterar produção.

Não avançar de fase sem autorização.

---

## Fase 1, Auditoria do fluxo atual

Status: concluída.

Resultado encontrado:

* Botão de concluir atendimento fica em `frontend/src/pages/Appointments.jsx`.
* Ação chama `handleStatusUpdate(app.id, 'completed')`.
* Frontend envia `PATCH /api/appointments/:id/status`.
* Backend recebe em `api/src/server.js`.
* Quando status é `completed`, backend chama `completeAppointment`.
* A função `completeAppointment` fica em `api/src/services/appointmentFinanceApiService.js`.
* Ela reconstrói os itens financeiros, grava `appointment_financial_items`, atualiza status, `total_price` e `finished_at`.

Dados disponíveis para comprovante:

* `appointments.customer_name`
* `appointments.customer_phone`
* `appointments.service_name`
* `appointments.professional_name`
* `appointments.appointment_date`
* `appointments.appointment_time`
* `appointments.price`
* `appointments.total_price`
* `appointments.items`
* `appointment_financial_items.description`
* `appointment_financial_items.quantity`
* `appointment_financial_items.unit_price`
* `appointment_financial_items.gross_amount`

Riscos encontrados:

* O arquivo de plano anterior estava vazio.
* O frontend atualiza status localmente e pode não reaproveitar o objeto completo retornado pela API.
* Ainda não existe estrutura de método de pagamento, desconto formal, número fiscal ou recibo fiscal.
* O comprovante deve ser tratado como comprovante operacional, não fiscal.

---

## Fase 2, Modelo de dados do comprovante

Objetivo:

Criar uma estrutura única de dados para representar o comprovante, sem criar tabela nova e sem alterar UI.

Não fazer nesta fase:

* Não criar botão.
* Não criar tabela `print_jobs`.
* Não criar agente local.
* Não imprimir.
* Não alterar fluxo de conclusão de atendimento.
* Não fazer deploy.

Implementação esperada:

Criar uma função de montagem do comprovante, preferencialmente em serviço isolado, por exemplo:

```txt
api/src/services/appointmentReceiptService.js
```

Essa função deve receber um `appointment_id` e retornar um objeto padronizado:

```json
{
  "appointment_id": "...",
  "receipt_number": "REC-20260609-AB12CD",
  "receipt_type": "operational_service_receipt",
  "business_name": "Nome da Barbearia",
  "title": "COMPROVANTE DE ATENDIMENTO",
  "customer": {
    "name": "Cliente",
    "phone": "Telefone"
  },
  "professional": {
    "name": "Profissional"
  },
  "appointment": {
    "date": "YYYY-MM-DD",
    "time": "HH:mm",
    "finished_at": "timestamp"
  },
  "items": [
    {
      "description": "Corte",
      "quantity": 1,
      "unit_price": 50,
      "gross_amount": 50
    }
  ],
  "totals": {
    "gross": 50,
    "discount": 0,
    "net": 50
  },
  "metadata": {
    "is_fiscal": false,
    "source": "appointments"
  }
}
```

Fonte dos dados:

* Buscar `business_name` das configurações da empresa, preferencialmente em `settings`/configuração institucional, se existir.
* Se não existir nome configurado, usar fallback seguro como `Barbearia`.
* Priorizar `professionals.name` por join como fonte do nome do profissional.
* Usar `appointments.professional_name` apenas como fallback.
* Preferir `appointment_financial_items` quando existirem.
* Se não existirem itens financeiros, usar fallback com dados do próprio `appointments`.
* Usar `total_price` quando existir.
* Se `total_price` estiver ausente, calcular soma dos itens.
* Gerar `receipt_number` sem tabela nova, derivado de `appointment_id` + `finished_at`.
* Exemplo aceito:
  * `REC-20260609-AB12CD`

Teste obrigatório da Fase 2:

1. Rodar:

```bash
git status
```

2. Subir ambiente local, se necessário para teste do serviço.

3. Testar o serviço com atendimento concluído que possua `appointment_financial_items`.

4. Testar fallback com atendimento concluído sem `appointment_financial_items`.

5. Confirmar que o objeto do comprovante contém:

   * cliente
   * telefone
   * profissional
   * data
   * horário
   * itens
   * total
   * `receipt_number`
   * `business_name`

6. Confirmar que nenhum endpoint novo foi exposto.

7. Confirmar que nenhuma tabela foi criada.

8. Confirmar que nenhuma tela foi alterada no frontend.

Entrega ao final da Fase 2:

* Arquivos criados/alterados.
* Exemplo real do objeto gerado.
* Testes executados.
* Riscos encontrados.
* Parar e aguardar autorização.

---

## Fase 3, Endpoint de comprovante

Objetivo:

Criar endpoint somente de leitura para retornar o comprovante.

Endpoint sugerido:

```http
GET /api/appointments/:id/receipt
```

Regras:

* Não imprimir.
* Não criar `print_jobs`.
* Não alterar status do atendimento.
* Não alterar dados financeiros.
* Apenas retornar o comprovante gerado pelo serviço da Fase 2.

Resposta esperada:

```json
{
  "success": true,
  "receipt": {
    "appointment_id": "...",
    "title": "COMPROVANTE DE ATENDIMENTO",
    "items": [],
    "totals": {}
  }
}
```

Testes obrigatórios:

```bash
curl http://localhost:8001/api/appointments/ID_DO_ATENDIMENTO/receipt
```

Validar:

* Atendimento concluído com itens financeiros.
* Atendimento sem itens financeiros, usando fallback.
* Atendimento inexistente.
* Atendimento não concluído deve retornar erro controlado, sem gerar recibo.

Regra obrigatória da Fase 3:

* O endpoint de comprovante será permitido apenas para atendimentos `completed`.
* Para qualquer outro status, retornar erro controlado.
* Não gerar preview nem recibo para status diferente de `completed`.

Entrega ao final da Fase 3:

* Endpoint criado.
* Serviço reutilizado.
* Testes com curl.
* Nenhuma UI alterada.
* Parar e aguardar autorização.

---

## Fase 4, Botão e preview do comprovante

Objetivo:

Adicionar botão no frontend para visualizar o comprovante.

Texto sugerido:

```txt
Imprimir comprovante
```

Nesta fase, o botão não deve imprimir direto. Ele deve abrir um preview/modal.

Local provável:

```txt
frontend/src/pages/Appointments.jsx
```

Comportamento:

* Exibir botão em atendimentos concluídos.
* Ao clicar:

  * chamar `GET /api/appointments/:id/receipt`
  * abrir modal com layout simples do comprovante
  * mostrar cliente, telefone, profissional, data/hora, itens e total

Não fazer nesta fase:

* Não usar `window.print`.
* Não conectar agente local.
* Não chamar impressora.
* Não criar fila.

Testes obrigatórios:

1. Atendimento concluído mostra botão.
2. Atendimento não concluído não mostra botão, ou mostra desabilitado.
3. Clique abre preview.
4. Preview mostra dados corretos.
5. Fechar modal não altera atendimento.
6. Recarregar tela mantém sistema normal.

Entrega ao final da Fase 4:

* Arquivos alterados.
* Prints ou descrição do teste visual.
* Erros encontrados.
* Parar e aguardar autorização.

---

## Fase 5, Impressão via navegador

Objetivo:

Permitir impressão manual pelo navegador a partir do preview.

Comportamento:

* Adicionar botão dentro do modal:

  * `Imprimir agora`
* Usar área HTML formatada para cupom.
* Acionar `window.print()` ou iframe dedicado.

Regras:

* Ainda não usar agente local.
* Ainda não usar ESC/POS.
* Impressão será manual pelo navegador.
* Deve funcionar como ponte temporária e segura.

Testes obrigatórios:

1. Preview abre.
2. Impressão do navegador abre.
3. Layout fica legível em largura de cupom.
4. Não quebra tela principal.
5. Não altera status do atendimento.

Entrega ao final da Fase 5:

* Resultado dos testes.
* Limitações encontradas.
* Parar e aguardar autorização.

---

## Fase 6, Agente local Elgin i7

Objetivo:

Criar ponte local para impressão real na Elgin i7 via USB.

Arquitetura futura:

```txt
Sistema em nuvem
  ↓
API
  ↓
fila ou endpoint de jobs
  ↓
agente local no PC da barbearia
  ↓
USB / ESC-POS
  ↓
Elgin i7
```

Nesta fase pode ser necessário criar:

```txt
local-print-agent/
  package.json
  .env.example
  src/index.js
  src/printer.js
  src/formatter.js
```

Possíveis bibliotecas:

```bash
npm install escpos escpos-usb
```

Antes de implementar:

* Confirmar sistema operacional do computador da barbearia.
* Confirmar se a impressora está via USB.
* Confirmar se já existe driver instalado.
* Confirmar se o outro sistema usa algum agente local.

Modo inicial obrigatório:

```env
PRINTER_MODE=mock
```

Somente depois testar:

```env
PRINTER_MODE=usb
```

Testes obrigatórios:

1. Agente inicia em modo mock.
2. Agente formata comprovante no terminal.
3. Agente imprime texto simples.
4. Agente imprime comprovante real.
5. Testar impressora desligada.
6. Testar sem papel.
7. Testar falha e retry.

Entrega ao final da Fase 6:

* Agente criado.
* Manual de execução local.
* Teste mock.
* Teste USB, se autorizado.
* Parar e aguardar autorização.

---

## Fase 7, Fila de impressão

Objetivo:

Criar uma fila persistente de impressão somente se o agente local for adotado.

Tabela possível:

```sql
print_jobs (
  id uuid primary key,
  appointment_id uuid references appointments(id),
  type varchar(50) default 'service_receipt',
  status varchar(20) default 'pending',
  payload jsonb not null,
  printed_at timestamp null,
  error_message text null,
  created_at timestamp default now(),
  updated_at timestamp default now()
)
```

Endpoints possíveis:

```http
POST /api/appointments/:id/print-receipt
GET /api/print-jobs/pending
POST /api/print-jobs/:id/printed
POST /api/print-jobs/:id/failed
```

Regras:

* Só implementar depois do preview e impressão manual estarem validados.
* Proteger endpoints com token.
* Evitar duplicidade de impressão.
* Registrar falhas.

---

## Fase 8, Impressão automática ao concluir atendimento

Objetivo:

Opcionalmente oferecer impressão automática ao encerrar atendimento.

Opções possíveis:

1. Perguntar ao concluir:

   * “Deseja imprimir o comprovante?”
2. Configuração global:

   * “Imprimir automaticamente ao concluir atendimento”
3. Configuração por unidade:

   * “Usar agente local de impressão”

Não implementar antes de todo o fluxo manual estar estável.

---

## Decisão arquitetural atual

Por segurança, a implementação deve começar simples:

1. Gerar dados do comprovante.
2. Expor endpoint de leitura.
3. Mostrar preview.
4. Imprimir pelo navegador.
5. Só depois avaliar agente local Elgin i7.

Neste momento, não criar fila, não criar agente local e não mexer em impressão USB.

---
