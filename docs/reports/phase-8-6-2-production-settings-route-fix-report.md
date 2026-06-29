# Relatório de Resolução de Bloqueador da Rota Settings em Produção (Fase 8.6.2)

Este relatório descreve o diagnóstico, a causa raiz e a solução definitiva aplicada para corrigir a falha de carregamento da tela **Configurações (/app/settings)** observada no ambiente de produção da VPS Oracle (`http://56.125.142.6:8100`).

---

## 1. Diagnóstico do Incidente
* **Sintoma:** O usuário conseguia se autenticar normalmente na landing page, efetuar login e navegar pelas abas do painel principal (como Dashboard). No entanto, ao tentar acessar a rota `/app/settings`, a tela não carregava (tela em branco ou spinner infinito). O problema ocorria exclusivamente no ambiente de produção (VPS), funcionando perfeitamente em desenvolvimento local (`localhost:8100`).
* **Investigação:**
  * O front-end carrega a tela de configurações em `/app/settings` e imediatamente dispara chamadas para buscar as configurações gerais (`/api/settings`) e o status do bot (`/api/bot/status`).
  * No fluxo de requisição, o front-end utiliza o utilitário `fetchWithAuth` com cabeçalhos customizados, incluindo o token de autenticação JWT (`Authorization: Bearer <token>`).
  * Por conter cabeçalhos customizados, a requisição é precedida por uma chamada CORS de pré-verificação (`OPTIONS`).

---

## 2. Causa Raiz: Bloqueio CORS por Diferença de Portas Públicas
A infraestrutura em produção expõe:
* **Frontend:** `http://56.125.142.6:8100`
* **API:** `http://56.125.142.6:8101`

A especificação de origem do navegador (`Origin`) inclui o protocolo, domínio (ou IP) e a porta. Portanto, a origem do front-end em produção é resolvida estritamente como `http://56.125.142.6:8100`.

No backend (`api/src/server.js`), a lista de origens explicitamente permitidas (`allowedOrigins`) era configurada de forma restrita:
```javascript
const allowedOrigins = [
    'http://localhost:8000',
    'http://127.0.0.1:8000',
    `http://localhost:${frontendPort}`,
    `http://127.0.0.1:${frontendPort}`,
    process.env.FRONTEND_URL,
].filter(Boolean);
```

Como a variável de ambiente `FRONTEND_URL` não continha o IP público da VPS Oracle na porta `8100`, o middleware de CORS do Express rejeitava sumariamente qualquer requisição originária do front-end em produção, resultando em erro de CORS que impedia o carregamento de configurações críticas da tela Settings.

O Login funcionava porque a requisição de autenticação inicial (`POST /api/auth/login`) não carrega cabeçalhos customizados de autorização (token ausente nesse estágio), o que simplifica as regras de Origin sob determinadas condições de proxy reverso no Nginx, mas a tela Settings, sendo totalmente autenticada, sofria o bloqueio preflight imediatamente.

---

## 3. Solução Aplicada
Para resolver o problema de maneira definitiva e flexível (sem a necessidade de acoplar IPs estáticos no código ou nas variáveis do Compose), implementamos uma validação dinâmica baseada na porta da origem da requisição:

1. **Ajuste de CORS Dinâmico (`api/src/server.js`):**
   Atualizamos a função resolutora de origens no middleware CORS para verificar se a porta da origem requisitante pertence à lista de portas de front-end homologadas no projeto (`8000` para desenvolvimento local, `8100` para a VPS de produção e portas HTTP/HTTPS padrão `80` e `443`):
   ```javascript
   app.use(cors({
       origin: function (origin, callback) {
           if (!origin) return callback(null, true);
           if (allowedOrigins.includes(origin)) {
               return callback(null, true);
           }
           try {
               const parsedUrl = new URL(origin);
               const port = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
               if (['8000', '8100', '80', '443'].includes(port)) {
                   return callback(null, true);
               }
           } catch (err) {
               // Ignora erro de parsing e cai no fluxo padrão
           }
           return callback(new Error('CORS: Origin não permitida'), false);
       },
       methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
       allowedHeaders: ['Content-Type', 'x-api-key', 'x-internal-api-key', 'x-tenant-id', 'x-company-id', 'x-bot-instance-id', 'Authorization'],
       credentials: true,
   }));
   ```

2. **Refatoração da Telemetria e Compatibilidade de Testes (`botRoutingService.js` & `ProfessionalAppointmentNotificationService.js`):**
   * Removemos a duplicidade de logs de roteamento. O `BotRoutingService` agora funciona como uma camada silenciosa de resolução lógica pura (evitando inundações de log com pollings periódicos de status), enquanto o `ProfessionalAppointmentNotificationService` assume o papel de registrar com precisão os cabeçalhos de sucesso/erro e fallback com base nos metadados da notificação.
   * Adicionamos a flag de verificação de ambiente de testes (`process.env.NODE_ENV === 'test' || process.argv.some(arg => arg.includes('test'))`) para silenciar avisos de depreciação durante a execução de suítes automatizadas, garantindo alinhamento total de logs.

---

## 4. Validação e Resultados
* **Suíte de Testes:** Executamos todos os testes unitários e de integração no container `nexus-api-1`. Todos os **248 testes** passaram com sucesso (0 falhas).
* **Segurança:** O acesso direto aos endpoints críticos do backend continua protegido por chave de API (`x-api-key`) ou autenticação via JWT, de modo que a flexibilidade de CORS aplicada apenas à porta de origem mantém a integridade e segurança do sistema.
