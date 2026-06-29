# Inventário de Dependências do Fallback Legado — Fase 8.6 (Nexus)

Este documento registra o inventário de todas as referências ao fallback de bot legado, variáveis de ambiente associadas, fluxos de mensageria mapeados e dependências identificadas no código do Nexus.

---

## 1. Variáveis de Ambiente e Configurações

### `BOT_INTERNAL_URL`
- **Uso no código:**
  - `api/src/services/ProfessionalAppointmentNotificationService.js` (Linhas 558, 567, 597): Usada como primeira opção de URL de fallback caso a descoberta de bot por tenant falhe.
  - `api/src/__tests__/professionalAppointmentNotificationService.test.js` (Linhas 164, 760, 802, 843, 895): Injetada nos contextos de testes unitários do despachante.
  - `.env.example` (Linha 37): Definida como fallback padrão do ambiente local.

### `ALLOW_LEGACY_BOT_FALLBACK`
- **Uso no código:**
  - `api/src/services/ProfessionalAppointmentNotificationService.js` (Linhas 559, 589): Flag que controla se o fallback para a URL legada deve ser permitido. Se for definida como `'false'`, o fallback é abortado.
  - `api/src/__tests__/professionalAppointmentNotificationService.test.js` (Linhas 803, 844): Utilizada nos testes para verificar se o bloqueio do fallback previne chamadas externas.

---

## 2. Tags de Roteamento de Fallback

As seguintes tags indicam a origem de roteamento do status e envio de mensagens para instâncias legadas:

### `legacy_env`
- **Origem:** Definida quando a mensageria operacional cai no fallback usando o endereço contido em `BOT_INTERNAL_URL`.
- **Arquivos:** `api/src/services/ProfessionalAppointmentNotificationService.js` e correspondentes testes unitários.

### `legacy_default`
- **Origem:** Definida quando a mensageria operacional cai no fallback usando a URL padrão hardcoded (`http://bot:3010/internal/professional-notifications`) em virtude de `BOT_INTERNAL_URL` estar nula/vazia.
- **Arquivos:** `api/src/services/ProfessionalAppointmentNotificationService.js` e correspondentes testes unitários.

### `global_fallback`
- **Origem:** Indica que a API de status do bot resolveu para a instância global em virtude do usuário possuir papel administrativo (`superadmin`) e o tenant solicitado não possuir bot próprio cadastrado.
- **Arquivos:** `api/src/services/botLifecycleService.js`, `api/src/server.js`, `frontend/src/pages/Settings.jsx`, e testes correspondentes.

---

## 3. Chamadas de API e Integração de Mensageria

### Disparo de Notificações
- **Arquivo:** `api/src/services/ProfessionalAppointmentNotificationService.js`
- **Função:** `this.fetchImpl`
- **Descrição:** Realiza requisição `POST` para o endpoint do bot. Quando o descritor do tenant não é localizado no banco (`bot_status`), ele desvia o fluxo de roteamento para as URLs de fallback (`legacy_env` ou `legacy_default`), dependendo da flag `ALLOW_LEGACY_BOT_FALLBACK`.

### Proxy de QR Code
- **Arquivo:** `api/src/server.js`
- **Função:** `fetch(internalUrl, ...)`
- **Descrição:** Realiza requisições HTTP locais (`/api/bot/status`) para obter o QR Code diretamente do container do bot em tempo de execução. Utiliza o helper `resolveRegistryBackedBotStatus` que permite `allowGlobalFallback` se o usuário for superadmin.
