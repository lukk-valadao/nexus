# Relatório de Preparação para Aposentadoria do Fallback — Fase 8.6 (Nexus)

Este relatório detalha as implementações, decisões de arquitetura e validações de segurança efetuadas durante a **Fase 8.6** do Nexus para descontinuação estrutural do fallback legado de bot.

---

## 1. Inventário de Dependências Legadas

Conforme documentado no [Inventário de Dependências](file:///home/shadows/Dev-Project/_Bots_/nexus/docs/reports/phase-8-6-legacy-fallback-inventory.md), foram mapeadas as seguintes dependências operacionais e estáticas:
- **`BOT_INTERNAL_URL`**: Variável usada para desviar mensagens ao bot legado caso a descoberta por tenant falhasse.
- **`ALLOW_LEGACY_BOT_FALLBACK`**: Flag que controlava a permissão ou bloqueio do fallback.
- **Roteamento Legado (`legacy_env` / `legacy_default`)**: Fontes de roteamento injetadas no log quando o tráfego caía no container legado.
- **Integração de Mensageria**: Realizada via chamada `fetch` síncrona na classe `ProfessionalAppointmentNotificationService.js`.

---

## 2. Decisões de Arquitetura e Arquivos Alterados

Para centralizar o tráfego de mensageria e garantir conformidade com as regras do SaaS multitenant, toda a lógica de roteamento foi isolada em uma camada única e especializada:

### Arquivos Criados ou Alterados:

1. **`api/src/services/botRoutingService.js` (Criado)**
   - Classe [BotRoutingService](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/botRoutingService.js).
   - Centraliza a descoberta de instâncias por tenant.
   - Restringe o fallback para só ocorrer se a flag `ALLOW_LEGACY_BOT_FALLBACK === 'true'`.
   - Gera um log de aviso explícito `[DEPRECATION WARNING]` para auditoria do ShadowSec em caso de tráfego delegado ao legado.
   - Lança erro estruturado `no_bot_instance_registered: BOT_NOT_CONFIGURED` (código `BOT_NOT_CONFIGURED`, status `400`) se o fallback estiver desativado e o tenant não possuir bot ativo.

2. **`api/src/services/ProfessionalAppointmentNotificationService.js` (Alterado)**
   - Integração com a nova classe [BotRoutingService](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/services/ProfessionalAppointmentNotificationService.js#L116-L117).
   - Simplificação total da rotina de envio no método `sendViaBot` (eliminando mais de 100 linhas de lógica de descoberta redundante e de desvio legado).

3. **`api/src/__tests__/botRoutingService.test.js` (Criado)**
   - Arquivo de testes unitários para a classe [BotRoutingService](file:///home/shadows/Dev-Project/_Bots_/nexus/api/src/__tests__/botRoutingService.test.js).
   - Cobre cenários com bot próprio cadastrado, bot desabilitado, fallback permitido por flag, fallback bloqueado por flag (com asserção de erro `BOT_NOT_CONFIGURED`).

4. **`api/src/__tests__/professionalAppointmentNotificationService.test.js` (Alterado)**
   - Ajustados os testes de fallback para injetar explicitamente `ALLOW_LEGACY_BOT_FALLBACK: 'true'`, garantindo compatibilidade com o novo modelo enrijecido.

---

## 3. Evidências de Validação e Testes

### Execução de Testes de Integração e Unitários
- **Suíte geral:** `docker exec nexus-api-1 npm test` retornou **242 testes executados e 242 testes aprovados (100% de sucesso)**.
- **Suíte específica do Routing:** `docker exec nexus-api-1 node --test src/__tests__/botRoutingService.test.js` retornou **6 testes executados e 6 testes aprovados**.

### Evidência de Fallback Bloqueado (Segurança de Tenant)
- Quando `ALLOW_LEGACY_BOT_FALLBACK` não é configurada ou é diferente de `'true'`, qualquer tentativa de disparo de mensagens operacionais para um tenant sem bot registrado é imediatamente bloqueada no backend.
- A API retorna a exceção estruturada com a mensagem `no_bot_instance_registered: BOT_NOT_CONFIGURED` e o código `BOT_NOT_CONFIGURED`.
- O ShadowSec registra um log de aviso de falha de roteamento de nível `warn` informando o bloqueio preventivo do fallback.

### Evidência de Fallback Observacional Preservado (Superadmin)
- A validação do frontend [Settings.jsx](file:///home/shadows/Dev-Project/_Bots_/nexus/frontend/src/pages/Settings.jsx) e da API de status de bot provam que a observação de fallback global é restrita a usuários superadmin:
  - Gestores comuns recebem `status: "not_configured"`, `isFallback: false`, ocultando totalmente QR codes ou dados de sessões de outros tenants.
  - Administradores visualizam a badge **"Observação administrativa"**, com o tráfego operacional real bloqueado para este tenant.

---

## 4. Status do `nexus-bot-1` e Recomendações

### Status Atual
O container legado `nexus-bot-1` encontra-se inativo/parado em ambiente local e produção. O sistema principal do Nexus (incluindo onboarding, login, signup, painel administrativo, configurações e agendamentos) continua perfeitamente operacional e estável sem nenhuma dependência ativa deste container.

### Recomendação de Aposentadoria Física
Como todas as barreiras de mensageria foram endurecidas na Fase 8.6, o tráfego legado de fallback está 100% sob controle e desativado. 
**Recomenda-se remover fisicamente o container `nexus-bot-1` e suas configurações de volume associadas na próxima fase (Fase 8.7)**, finalizando de vez o legado do bot unificado no Nexus.
