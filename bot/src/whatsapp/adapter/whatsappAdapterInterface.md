# WhatsApp Provider Adapter Interface Specification

## 1. Visão Geral e Arquitetura

O `WhatsAppProviderAdapter` é a camada canônica de abstração entre o runtime do Nexus (incluindo `RecoveryManager`, `BotRuntime`, `MessageHandler` e `bot/index.js`) e os provedores de conectividade WhatsApp (`@whiskeysockets/baileys` e o legado `whatsapp-web.js`).

```
┌────────────────────────────────────────────────────────┐
│                   Nexus Core Runtime                   │
│ (BotRuntime, RecoveryManager, MessageHandler, Index)   │
└───────────────────────────┬────────────────────────────┘
                            │
              ┌─────────────▼──────────────┐
              │   BaileysProviderAdapter   │
              └─────────────┬──────────────┘
                            │
              ┌─────────────▼──────────────┐
              │   BaileysWhatsAppChannel   │
              └─────────────┬──────────────┘
                            │
              ┌─────────────▼──────────────┐
              │   @whiskeysockets/baileys  │
              └────────────────────────────┘
```

---

## 2. Contrato de Métodos e Compatibilidade

| Método Legado (wwebjs) | Método Adapter | Assinatura | Comportamento / Delegação Baileys | Retorno Esperado |
|---|---|---|---|---|
| `client.initialize()` | `adapter.initialize()` | `async () => Promise<any>` | Idempotente; delega para `channel.start()`. Compatível com `RecoveryManager`. | `Promise<socket>` |
| `client.start()` (novo) | `adapter.start()` | `async () => Promise<any>` | Inicia `BaileysWhatsAppChannel.start()`, instanciando o socket e registrando creds. | `Promise<socket>` |
| `client.stop()` (novo) | `adapter.stop()` | `async () => Promise<void>` | Invoca `BaileysWhatsAppChannel.stop()`, limpando listeners e estado. | `Promise<null>` |
| `client.sendMessage(target, payload, opts)` | `adapter.sendMessage(target, payload, opts)` | `async (target: string, payload: string \| object, opts?: object) => Promise<any>` | Normaliza JID (`@c.us` -> `@s.whatsapp.net`). Converte strings em `{ text }`, `MessageMedia` em payload nativo Baileys (`image`, `video`, `audio`, `document`), e preserva payloads Baileys nativos. | `Promise<proto.WebMessageInfo>` |
| `client.getChatById(chatId)` | `adapter.getChatById(chatId)` | `async (chatId: string) => Promise<ChatWrapper>` | Retorna objeto compatível com `sendStateTyping()`, `sendStateRecording()` e `clearState()`, chamando `socket.sendPresenceUpdate(state, jid)`. | `Promise<{ id, sendStateTyping, sendStateRecording, clearState }>` |
| `client.getNumberId(digits)` | `adapter.getNumberId(digits)` | `async (digits: string) => Promise<{ _serialized: string, user: string } \| null>` | Limpa dígitos e consulta existência real no WhatsApp via `socket.onWhatsApp(digits)` (protocolo USync). | `{ _serialized: string, user: string }` ou `null` |
| `client.pupPage.evaluate(...)` | `adapter.refreshQR()` | `async () => Promise<{ requested: boolean, qr: string \| null, provider: string }>` | Retorna o QR code reativo em memória (`QRManager`), eliminando qualquer dependência de Puppeteer / DOM evaluation. | `{ requested: false, qr: string \| null, provider: 'baileys' }` |
| `client.on(event, handler)` | `adapter.on(event, handler)` | `(event: string, handler: Function) => this` | Extensão de `EventEmitter`. Mapeia eventos do canal para `qr`, `ready`, `auth_failure`, `disconnected` e `message`. | `this` |

---

## 3. Especificação de Conversão de Mídia (`MessageMedia`)

O adapter intercepta instâncias de `MessageMedia` ou objetos equivalentes `{ mimetype, data, filename, caption }` e mapeia para a estrutura `AnyMessageContent` do Baileys:

1. **Imagem (`mimetype: image/*`):**
   ```javascript
   {
     image: Buffer.from(media.data, 'base64'),
     mimetype: media.mimetype,
     caption: options.caption || media.caption
   }
   ```

2. **Vídeo (`mimetype: video/*`):**
   ```javascript
   {
     video: Buffer.from(media.data, 'base64'),
     mimetype: media.mimetype,
     caption: options.caption || media.caption,
     gifPlayback: Boolean(options.gifPlayback)
   }
   ```

3. **Áudio / Voz (`mimetype: audio/*`):**
   ```javascript
   {
     audio: Buffer.from(media.data, 'base64'),
     mimetype: media.mimetype,
     ptt: Boolean(options.sendAudioAsVoice || options.ptt)
   }
   ```

4. **Documentos genéricos (`application/*`, `license.jwt`, etc.):**
   ```javascript
   {
     document: Buffer.from(media.data, 'base64'),
     mimetype: media.mimetype,
     fileName: options.fileName || options.filename || media.filename,
     caption: options.caption || media.caption
   }
   ```

---

## 4. Regras de Normalização de JID

Função [`normalizeJid(target)`](file:///home/shadows/projects/nexus/bot/src/whatsapp/adapter/baileysAdapter.js#L13):
- `5511999999999@c.us` → `5511999999999@s.whatsapp.net`
- `5511999999999@s.whatsapp.net` → `5511999999999@s.whatsapp.net`
- `5511999999999:1@s.whatsapp.net` (device LID/JID) → `5511999999999@s.whatsapp.net`
- `120363025555555555@g.us` → `120363025555555555@g.us`
- `+55 (11) 99999-9999` ou `5511999999999` → `5511999999999@s.whatsapp.net`

---

## 5. Tratamento Determinístico de Erros

Quando o socket subjacente não está conectado ou não está disponível:
- `sendMessage()` lança `Error('baileys_socket_not_ready')`
- `getChatById().sendStateTyping()` lança `Error('baileys_socket_not_ready')`
- `getNumberId()` lança `Error('baileys_socket_not_ready')`
- Se o target for inválido ou vazio, lança `Error('invalid_recipient_jid')`
