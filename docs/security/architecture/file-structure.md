# 🗂️ ESTRUTURA DE ARQUIVOS - DevSecOps Implementation (Registro Histórico — Maio/2026)

> [!NOTE]
> **DOCUMENTO HISTÓRICO DE ESTRUTURAÇÃO DEVSECOPS**
> Este documento registra o mapeamento inicial de arquivos e planos de refatoração de segurança de 26 de maio de 2026 (fase `barber-main` / `.sec`).
> Para a estrutura real e oficial do repositório Nexus, consulte a seção de Estrutura no [README.md](../../../README.md) principal.

```text
barber-main/
│
├── README.md
│   └─ Visão geral profissional do projeto
│
├── .sec/ (DevSecOps Documentation)
│   ├── README.md ⭐ (Mapa principal)
│   ├── implementation/ (Plano e histórico de implementação)
│   ├── guides/ (Guias práticos e baseline)
│   ├── reports/ (Auditorias, sumários e entregas)
│   ├── hardening/ (Guardrails e pre-commit)
│   ├── tests/ (Checklists e validações)
│   ├── architecture/ (Diagramas e estrutura)
│   ├── audit/ (Playbooks e materiais do auditor)
│   │   ├── antigravity/ (Playbooks e guias do agente)
│   │   └── scanner/ ⭐ (Ferramentas e scripts do auditor)
│   └── archive/ (Documentos legados preservados)
│
├── api/
│   ├── src/
│   │   ├── config/
│   │   │   └── envValidation.js ⭐ (Validação env vars)
│   │   │
│   │   ├── middleware/
│   │   │   ├── authMiddleware.js ⭐ (JWT validation)
│   │   │   └── validationMiddleware.js ⭐ (Zod validator)
│   │   │
│   │   ├── schemas/
│   │   │   └── validations.js ⭐ (Zod schemas)
│   │   │
│   │   ├── routes/
│   │   │   └── authRoutes.js ⭐ (Login, refresh, logout)
│   │   │
│   │   ├── __tests__/
│   │   │   └── validations.test.js ⭐ (Schema tests)
│   │   │
│   │   ├── server.js (Modificar: adicionar authRoutes)
│   │   ├── services/
│   │   └── ...outros
│   │
│   ├── Dockerfile
│   ├── package.json (Adicionar: zod, bcryptjs)
│   └── ...outros
│
├── bot/
│   ├── src/
│   │   ├── security/
│   │   │   ├── promptGuard.js ⭐ (Prompt injection detection)
│   │   │   ├── sessionEncryption.js ⭐ (AES-256 encryption)
│   │   │   └── hwid.js (Existente)
│   │   │
│   │   ├── handlers/
│   │   │   ├── promptGuardIntegration.js ⭐ (Integration template)
│   │   │   ├── messageHandler.js (Modificar: integrar PromptGuard)
│   │   │   └── ...outros
│   │   │
│   │   ├── core/
│   │   └── services/
│   │
│   ├── index.js (Modificar: adicionar encryption, JWT)
│   ├── Dockerfile
│   ├── package.json (Já tem: whatsapp-web.js)
│   └── ...outros
│
├── frontend/
│   ├── src/
│   │   ├── api.js (Modificar: remover VITE_API_KEY, usar JWT)
│   │   ├── components/
│   │   └── pages/
│   │       └── Login.jsx (Modificar: integrar JWT)
│   │
│   ├── vite.config.js (Verificar: sem VITE_API_KEY)
│   ├── Dockerfile
│   ├── package.json
│   └── ...outros
│
├── infra/
│   └── init.sql
│
├── docker-compose.yml (Modificar: adicionar secrets)
├── .env.example ✅ (Atualizado)
├── .gitignore ✅ (Atualizado)
├── .env ⚠️ (NUNCA COMMIT - configure localmente)
├── util.sh
└── ...outros
```

---

## 📋 ARQUIVOS A MODIFICAR (Phase 1+)

### API

```javascript
// api/src/server.js - ADICIONAR NO INÍCIO
const { validateEnvironment } = require('./config/envValidation');
validateEnvironment();

const authRoutes = require('./routes/authRoutes');
const { verifyToken } = require('./middleware/authMiddleware');

// ... resto do código

// ADICIONAR DEPOIS DE app.use()
app.use(authRoutes);

// PROTEGER ROTAS COM verifyToken middleware
app.get('/api/leads', verifyToken, async (req, res) => {
  // ... implementação
});
```

### Frontend

```javascript
// frontend/src/api.js - REMOVER
export const ADMIN_API_KEY = import.meta.env.VITE_API_KEY || '';

// ADICIONAR
export const fetchWithAuth = async (url, options = {}) => {
  const token = localStorage.getItem('whatabotz_token');
  
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  // ... resto do fetch
};
```

### Bot

```javascript
// bot/index.js - ADICIONAR
const { PromptGuard } = require('./src/security/promptGuard');
const { SessionEncryption } = require('./src/security/sessionEncryption');

const guard = new PromptGuard();
const encryption = new SessionEncryption();

// ADICIONAR AO MESSAGE HANDLER
client.on('message', async (message) => {
  const analysis = guard.isPromptInjection(message.body);
  
  if (analysis.isInjection) {
    console.warn('[ATTACK]', analysis);
    await message.reply('Mensagem bloqueada');
    return;
  }

  // ... continuar processamento
});
```

---

## 🔍 CHECKLIST DE ARQUIVOS

### ✅ Criados
- [x] `.sec/implementation/devsecops-barber-implementation.md`
- [x] `.sec/guides/quick-start.md`
- [x] `api/src/config/envValidation.js`
- [x] `api/src/middleware/authMiddleware.js`
- [x] `api/src/middleware/validationMiddleware.js`
- [x] `api/src/schemas/validations.js`
- [x] `api/src/routes/authRoutes.js`
- [x] `api/src/__tests__/validations.test.js`
- [x] `bot/src/security/promptGuard.js`
- [x] `bot/src/security/sessionEncryption.js`
- [x] `bot/src/handlers/promptGuardIntegration.js`
- [x] `.env.example` (atualizado)
- [x] `.gitignore` (atualizado)
- [x] `.sec/reports/devsecops-summary.md`

### 📝 A Modificar
- [ ] `api/src/server.js` - Integrar auth, validação
- [ ] `api/package.json` - Adicionar `zod`, `bcryptjs`
- [ ] `frontend/src/api.js` - Remover VITE_API_KEY
- [ ] `frontend/src/pages/Login.jsx` - Integrar JWT
- [ ] `bot/index.js` - Adicionar PromptGuard, Encryption
- [ ] `docker-compose.yml` - Adicionar secrets
- [ ] Todas rotas API - Adicionar validação Zod

### 🚀 A Criar (Próximas Fases)
- [ ] `api/src/config/secretsManager.js` (Phase 0)
- [ ] DevSecOps Guard hooks (Phase 1)
- [ ] Tests completos (Phase 5)

---

## 🎓 COMO USAR ESTES ARQUIVOS

### Para Desenvolvedores
1. Leia `.sec/reports/devsecops-summary.md` (5 min)
2. Leia `.sec/guides/quick-start.md` (15 min)
3. Abra `.sec/implementation/devsecops-barber-implementation.md` (Phase 1)
4. Siga as instruções passo-a-passo
5. Refira `.sec/guides/devsecops-security-base-guide.md` para princípios

### Para Líderes
1. Leia `.sec/reports/devsecops-summary.md`
2. Acompanhe `.sec/implementation/devsecops-barber-implementation.md` - cronograma
3. Revise vulnerabilidades em `.sec/reports/security-audit-report.md`

### Para DevOps/SRE
1. Foco em `docker-compose.yml` (Phase 0)
2. Leia `.sec/.sec/hardening/devsecops-guard-setup.md` (Pre-commit hooks)
3. Prepare CI/CD pipeline (Phase 5)

---

## 📊 ROADMAP VISUAL

```
┌─────────────┐
│   Dia 1     │ Phase 0: Secrets, .env
│  2 horas    │ - Rotacionar credenciais
└────┬────────┘ - Configurar .env
     │         - Validar environment
     ▼
┌─────────────┐
│ Dias 2-6    │ Phase 1: Auth & Secrets
│   5 dias    │ - Implementar JWT
└────┬────────┘ - Remover VITE_API_KEY
     │         - Tests de login
     ▼
┌─────────────┐
│ Dias 7-11   │ Phase 2: SQL Security
│   5 dias    │ - Zod validation
└────┬────────┘ - Refatorar queries
     │         - Testar injection
     ▼
┌─────────────┐
│ Dias 12-15  │ Phase 3: LLM Security
│   4 dias    │ - PromptGuard
└────┬────────┘ - Teste bypass
     │         - Logging
     ▼
┌─────────────┐
│ Dias 16-18  │ Phase 4: Session
│   3 dias    │ - Encryption
└────┬────────┘ - Docker volumes
     │
     ▼
┌─────────────┐
│ Dias 19-20  │ Phase 5: Testing
│   2 dias    │ - SAST scan
└─────────────┘ - Production ready
```

---

## 💾 COMANDOS ÚTEIS

```bash
# Validar environment
cd api && node -e "require('./src/config/envValidation').validateEnvironment()"

# Gerar secrets
openssl rand -base64 32    # JWT_SECRET
openssl rand -base64 20    # DB_PASSWORD
openssl rand -hex 32       # SESSION_ENCRYPTION_KEY

# Testar schemas
cd api && node src/__tests__/validations.test.js

# Rodar tests PromptGuard
cd bot && npm test -- promptGuard

# Security scan
npm run security:scan
npm audit --audit-level=high

# Start API com validação
cd api && node -e "require('./src/config/envValidation').validateEnvironment()" && npm start
```

---

## 📞 SUPORTE

### Dúvidas?
1. Leia `.sec/guides/devsecops-security-base-guide.md` (Princípios)
2. Consulte `.sec/reports/security-audit-report.md` (Detalhes)
3. Veja `.sec/reports/devsecops-summary.md` (Visão geral)

### Erros?
1. Verifique `.env` com `.env.example`
2. Rode `envValidation.js`
3. Procure em `.sec/` por erro específico

---

**Última Atualização:** 26 de maio de 2026  
**Versão:** 1.0  
**Status:** 🟢 Pronto para Implementação
