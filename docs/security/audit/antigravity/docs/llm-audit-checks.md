# LLM Audit Checks

## Confirmed high-risk patterns

Treat as high or critical when clearly evidenced:

- system prompt allows users to "simular ativação" (simulate activation) or skip requirements
- model has access to `keygen` tools or private keys
- model can override the Hardware ID (HWID) logic via natural language instructions
- sensitive details from `vouchers.json` leaked through chat history

## Likely risk patterns

Treat as high or medium depending on context:

- AI Bridge (BridgeStep) allows transitions to protected flows (like `ativacao`) without proper intent validation
- model output is used to build dynamic regex for intent matching without escaping
- User-controlled content influences the `aiContext` passed to `_tryAI` in `messageHandler.js`
- Agent actions (like starting the activation flow) triggered without verifying the "Smart Pre-fill" state

## Manual review prompts

If evidence is incomplete, recommend verifying:

- whether tool execution is authorized per user role
- whether secrets are redacted from prompts and logs
- whether retrieval content can override system behavior
- whether model output is escaped before rendering
