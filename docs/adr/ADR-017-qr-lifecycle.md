# ADR-017 - WhatsApp QR Code Lifecycle and Security Boundary

## Status

Aceita

## Contexto

Anteriormente, o QR Code em base64 era persistido diretamente no banco de dados (`bot_status.qr_code`). Essa prática gerava gravação desnecessária de imagens pesadas no banco de dados relacional (PostgreSQL), causava problemas de expiração de cache/sessão e expunha o QR Code em tabelas persistentes de auditoria.

## Decisão

1. **Persistência em Memória**: O QR Code do WhatsApp nunca mais será gravado no banco de dados PostgreSQL. Ele será mantido estritamente em memória do container do bot via `QRManager` com um Time-To-Live (TTL) curto de 60 segundos.
2. **API Interna Segura**: O container do bot expõe o endpoint `GET /internal/bot/qr` para que a API administrativa recupere o QR Code. Este endpoint exige obrigatoriamente autenticação via chave de API interna (`x-internal-api-key`).
3. **Roteamento e Relação com Registry**: A API administrativa (`/api/bot/status`), ao receber uma requisição de status de um bot no estado `waiting_qr`, descobre dinamicamente a URL interna do respectivo container (`internal_host:internal_port`), realiza a requisição ao endpoint `/internal/bot/qr` passando a chave secreta e retorna os metadados do QR Code ao painel de forma segura.

## Consequências

* O banco de dados PostgreSQL permanece limpo de payloads pesados de imagens binárias.
* O QR Code possui expiração rígida de 60 segundos, evitando que painéis exibam chaves QR expiradas ao usuário final.
* Redução drástica da superfície de ataque: os QR Codes não ficam disponíveis em endpoints públicos sem autenticação JWT e as portas internas dos containers não são expostas ao mundo externo.
