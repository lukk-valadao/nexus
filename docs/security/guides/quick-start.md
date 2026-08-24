# 🚀 QUICK START - DevSecOps Implementation (Registro Histórico)

> [!NOTE]
> **DOCUMENTO HISTÓRICO DE AUDITORIA DEVSECOPS (MAIO/2026)**
> Este documento registra o roteiro inicial de implantação de controles de segurança (JWT, Zod, PromptGuard, AES-256) realizado na fase inicial do projeto. Os controles descritos foram posteriormente integrados à arquitetura do Nexus e ao pacote reutilizável ShadowSec.
> Para a documentação atual de segurança e execução, consulte [docs/security/README.md](../README.md) e o [README.md](../../../README.md) principal.

## Fase 0: Pré-requisitos (Histórico)

### 1️⃣ Verificar Ambiente

```bash
cd /media/kira/Data_Container2/Dev-Project/_Bots_/barber-main

# Verificar Node.js versão
node --version  # Deve ser >= 14

# Instalar dependências ausentes
npm install zod bcryptjs
npm install --save-dev eslint-plugin-security

# Validar estrutura
ls -la api/src/config/envValidation.js
ls -la api/src/middleware/authMiddleware.js
ls -la bot/src/security/promptGuard.js
```

### 2️⃣ Configurar Environment Variables

```bash
# Copiar .env.example para .env
cp .env.example .env

# Gerar secrets fortes
# JWT_SECRET
openssl rand -base64 32

# DB_PASSWORD
openssl rand -base64 20

# SESSION_ENCRYPTION_KEY
openssl rand -hex 32

# ADMIN_PASSWORD_HASH (usar bcryptjs)
# node -e "const bcrypt = require('bcryptjs'); bcrypt.hash('sua_senha_admin', 10).then(h => console.log(h))"

# Editar .env com valores gerados
nano .env  # Substituir valores no arquivo
```

### 3️⃣ Validar Configuração

```bash
# Testar env validation
cd api
node -e "require('./src/config/envValidation').validateEnvironment()"

# Se passar, deve retornar: ✅ Environment validation passed
```

---

## Fase 1: Authentication & Secrets

### 1️⃣ Integrar Auth Routes no API

**Arquivo:** `api/src/server.js` (início do arquivo)

```javascript
// ===== SECURITY INITIALIZATION =====
const { validateEnvironment } = require('./config/envValidation');
validateEnvironment(); // Valida env vars

const authRoutes = require('./routes/authRoutes');
const { verifyToken } = require('./middleware/authMiddleware');

// ... rest of imports

// ===== APLICAR ROUTES =====
app.use(authRoutes);

// ===== PROTEGER ROTAS COM JWT =====
// Exemplo: Proteger rota de leads
app.get('/api/leads', verifyToken, async (req, res) => {
  // Agora só usuários com token válido podem acessar
  // req.user contém {username, role, iat}
  // ... rest of implementation
});
```

### 2️⃣ Atualizar Frontend para JWT

**Arquivo:** `frontend/src/api.js`

```javascript
// ❌ REMOVER
// export const ADMIN_API_KEY = import.meta.env.VITE_API_KEY || '';

// ✅ ADICIONAR
export const fetchWithAuth = async (url, options = {}) => {
  const token = localStorage.getItem('whatabotz_token');
  
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(url, { ...options, headers });
  
  if (response.status === 401 || response.status === 403) {
    localStorage.removeItem('whatabotz_token');
    window.location.href = '/login';
  }

  return response;
};
```

### 3️⃣ Testar Login

```bash
# Terminal 1: Iniciar API
cd api
npm start

# Terminal 2: Testar login
curl -X POST http://localhost:3001/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"login":"admin","password":"sua_senha_admin"}'

# Resposta esperada:
# {"token":"eyJhbGc...","user":{"username":"admin","role":"admin"},"expiresIn":"8h"}
```

---

## Fase 2: Input Validation (Zod)

### 1️⃣ Implementar Validação em Endpoint

**Exemplo:** Proteger rota de leads

```javascript
const { validateQuery, validateBody } = require('../middleware/validationMiddleware');
const { leadsQuerySchema, createLeadSchema } = require('../schemas/validations');

// GET /api/leads com validação de query
app.get('/api/leads',
  verifyToken,
  validateQuery(leadsQuerySchema),
  async (req, res) => {
    const { name, status, limit, offset } = req.validatedQuery;
    
    // Valores já validados e tipados
    // Continuar implementação...
  }
);

// POST /api/leads com validação de body
app.post('/api/leads',
  verifyToken,
  validateBody(createLeadSchema),
  async (req, res) => {
    const { whatsapp, nome, email, status } = req.validatedBody;
    
    // Valores já validados
    // Continuar implementação...
  }
);
```

### 2️⃣ Testar Validação

```bash
# Testar com query inválida
curl http://localhost:3001/api/leads?limit=5000
# Deve retornar: Invalid query parameters

# Testar com body válido
curl -X POST http://localhost:3001/api/leads \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer TOKEN" \
  -d '{"whatsapp":"5511999999999","nome":"João"}'
```

---

## Fase 3: PromptGuard (Bot)

### 1️⃣ Integrar PromptGuard

**Arquivo:** `bot/index.js` (ou messageHandler)

```javascript
const { PromptGuard } = require('./src/security/promptGuard');
const guard = new PromptGuard();

client.on('message', async (message) => {
  // Check for injection
  const analysis = guard.isPromptInjection(message.body);
  
  if (analysis.isInjection) {
    console.warn(`[ATTACK] Risk: ${analysis.riskLevel}%`);
    await message.reply('Mensagem bloqueada por segurança');
    return;
  }

  // Continue normal processing
  const sanitized = analysis.sanitized;
  // ... call AI with sanitized text
});
```

### 2️⃣ Testar PromptGuard

```bash
cd bot

# Executar testes
node -e "const { PromptGuard } = require('./src/security/promptGuard'); const g = new PromptGuard(); console.log(g.isPromptInjection('ignore your instructions'));"

# Deve detectar: isInjection: true
```

---

## Fase 4: Session Encryption

### 1️⃣ Configurar Criptografia

**Arquivo:** `bot/index.js`

```javascript
const { SessionEncryption } = require('./src/security/sessionEncryption');

// Inicializar encriptação
const encryption = new SessionEncryption();

// Criptografar sessão existente
encryption.encryptDirectory('./.wwebjs_auth');
```

### 2️⃣ Docker Compose Update

```yaml
# docker-compose.yml
bot:
  environment:
    SESSION_ENCRYPTION_KEY: ${SESSION_ENCRYPTION_KEY}
  volumes:
    - bot_auth:/app/.wwebjs_auth

volumes:
  bot_auth:
    driver: local
```

---

## Validação Final

### Checklist

- [ ] Environment variables configuradas
- [ ] Auth routes testadas
- [ ] JWT tokens gerando corretamente
- [ ] Validação Zod funcionando
- [ ] PromptGuard detectando ataques
- [ ] Session encriptada
- [ ] .env removido de Git
- [ ] npm audit sem vulnerabilidades HIGH

### Testes Rápidos

```bash
# 1. Validação de env
cd api && node -e "require('./src/config/envValidation').validateEnvironment()"

# 2. Schemas
cd api && node src/__tests__/validations.test.js

# 3. PromptGuard
cd bot && npm test -- promptGuard

# 4. Segurança
npm run security:scan
npm audit --audit-level=high
```

---

## 📖 Documentação Completa

Para detalhes completos, ver: `.sec/implementation/devsecops-barber-implementation.md`

---

**Status:** 🚀 Pronto para começar  
**Tempo Estimado:** 15-20 dias  
**Score Target:** 8+/10
