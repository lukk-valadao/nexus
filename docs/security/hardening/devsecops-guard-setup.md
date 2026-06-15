# 🚔 DEVSECOPS GUARD - Pre-Commit Security Enforcer

Um sistema automático que bloqueia commits com vulnerabilidades de segurança ANTES de subir para o repositório.

---

# 🎯 O QUE ESTE GUARD FAZ

1. **Detect Secrets** - Encontra API keys, passwords, tokens
2. **Validate Input** - Verifica vulnerabilidades conhecidas de padrão
3. **Check Dependencies** - Audit de pacotes inseguros
4. **Enforce Best Practices** - Lint de padrões de segurança
5. **Prompt Inspection** - Verifica prompt injection patterns no código

---

# ⚙️ INSTALAÇÃO

## Pré-requisitos
```bash
node >= 14
npm >= 6
git >= 2.9
```

## Setup (Execute 1x)

```bash
# 1. Instalar ferramentas
npm install --save-dev husky lint-staged git-secrets secretlint
npm install -D @secretlint/secretlint-rule-aws
npm install -D @secretlint/secretlint-rule-private-key
npm install -D @secretlint/secretlint-rule-stripe

# 2. Inicializar Husky
npx husky install

# 3. Adicionar hooks
npx husky add .husky/pre-commit "npm run security:pre-commit"

# 4. Configurar git-secrets localmente
git secrets --install
git secrets --register-aws
```

## Arquivos de Configuração

### 1. `.secretlintrc.json` (NOVO)

```json
{
  "rules": [
    {
      "id": "@secretlint/secretlint-rule-aws",
      "enabled": true
    },
    {
      "id": "@secretlint/secretlint-rule-private-key",
      "enabled": true
    },
    {
      "id": "@secretlint/secretlint-rule-stripe",
      "enabled": true
    }
  ],
  "ignoreCase": false,
  "ignoreNodeModules": true,
  "ignorePackages": true,
  "ignoreDefaultPatterns": false,
  "severity": "warning",
  "secretlintrc": ".secretlintrc.json"
}
```

### 2. `.gitignore` (ADICIONAR)

```bash
# Secrets & Environment
.env
.env.local
.env.*.local
*.vault
secrets.json
.wwebjs_auth/
.wwebjs_cache/

# Build artifacts
dist/
build/
.next/
.nuxt/
coverage/

# Dependencies
node_modules/
package-lock.json

# Logs
logs/
*.log
npm-debug.log*
yarn-debug.log*

# OS
.DS_Store
Thumbs.db

# IDE
.vscode/
.idea/
*.swp
*.swo
```

### 3. `package.json` - Adicionar scripts

```json
{
  "scripts": {
    "security:pre-commit": "npm run security:secrets && npm run security:lint && npm run security:audit",
    "security:secrets": "secretlint '**/*' --format=compact",
    "security:secrets:verbose": "secretlint '**/*' --format=verbose",
    "security:lint": "eslint . --ext .js --plugin security --max-warnings 0",
    "security:audit": "npm audit --audit-level=high",
    "security:scan": "npm run security:secrets:verbose && npm run security:lint && npm run security:audit",
    "lint-staged": "lint-staged"
  }
}
```

### 4. `.lintstagedrc.js` (NOVO)

```javascript
module.exports = {
  '*.js': [
    // Security checks
    'secretlint --no-color',
    'eslint --plugin security --max-warnings 0',
    // Formatting
    'prettier --write'
  ],
  '*.json': [
    'secretlint --no-color',
    'prettier --write'
  ],
  '{*.md,*.yml,*.yaml}': [
    'prettier --write'
  ],
  '.env*': [
    // Never allow .env files to be committed
    () => {
      throw new Error('.env files must NEVER be committed. Use .env.example instead.');
    }
  ]
};
```

### 5. `.husky/pre-commit` (NOVO)

```bash
#!/bin/sh
. "$(dirname "$0")/_/husky.sh"

echo "🔍 [DevSecOps Guard] Executando verificações de segurança..."

# 1. Verificar secrets
echo "🔐 Checking for exposed secrets..."
npm run security:secrets || {
  echo "❌ [BLOCKED] Secrets detected! Commit rejeitado."
  exit 1
}

# 2. Verificar linting de segurança
echo "🔒 Checking security patterns..."
npm run security:lint || {
  echo "❌ [BLOCKED] Security violations found! Commit rejeitado."
  exit 1
}

# 3. Verificar .env não foi commitado
if git diff --cached --name-only | grep -E '\.env($|\..*$)'; then
  echo "❌ [BLOCKED] .env file found in commit! Use .env.example instead."
  exit 1
fi

echo "✅ [DevSecOps Guard] Todas as verificações passaram!"
exit 0
```

---

# 🛡️ REGRAS DE SEGURANÇA CUSTOMIZADAS

### ESLint Security Config

**`.eslintrc.js` (ADICIONAR ou ATUALIZAR):**

```javascript
module.exports = {
  env: {
    node: true,
    es2021: true,
  },
  extends: ['eslint:recommended'],
  plugins: ['security'],
  rules: {
    // ===== Hardcoded Secrets =====
    'no-process-env': 'off', // Permitido usar process.env
    'no-hardcoded-credentials': 'error', // ❌ Não permitir hardcoded de credenciais

    // ===== SQL Injection Prevention =====
    'no-eval': 'error', // ❌ Eval = arbitrary code
    'no-implied-eval': 'error',
    
    // ===== Prototype Pollution =====
    'no-extend-native': 'error',

    // ===== Command Injection =====
    'security/detect-child-process': 'warn', // child_process pode ser perigoso
    'security/detect-non-literal-regexp': 'warn',
    'security/detect-non-literal-fs-filename': 'warn',
    'security/detect-unsafe-regex': 'error',

    // ===== General Secure Coding =====
    'no-alert': 'error',
    'no-console': ['warn', { allow: ['warn', 'error'] }],
  }
};
```

### Custom Pattern Detector

**`scripts/security-scan.js` (NOVO):**

```javascript
const fs = require('fs');
const path = require('path');
const glob = require('glob');

const SECURITY_PATTERNS = {
  // Hardcoded secrets
  HARDCODED_PASSWORD: {
    pattern: /password\s*[:=]\s*['"][^'"]*['"]|password\s*:\s*['"][^'"]*['"]/i,
    severity: 'CRITICAL',
    fix: 'Use environment variables instead'
  },
  
  // API Keys
  API_KEY_EXPOSED: {
    pattern: /api[_-]?key\s*[:=]\s*['"][^'"]*['"]|sk-[a-zA-Z0-9]{20,}/,
    severity: 'CRITICAL',
    fix: 'Never commit API keys. Use .env with .gitignore'
  },

  // AWS/Cloud secrets
  AWS_CREDENTIALS: {
    pattern: /AKIA[0-9A-Z]{16}|aws_secret_access_key\s*[:=]/,
    severity: 'CRITICAL',
    fix: 'AWS credentials detected. Remove immediately'
  },

  // SQL Injection patterns
  SQL_CONCATENATION: {
    pattern: /\+.*\$\{|\`\s*.*\$\{.*\}\s*.*\`|".*\$\{.*\}".*query/,
    severity: 'HIGH',
    fix: 'Use parameterized queries instead'
  },

  // Command injection
  EXEC_INJECTION: {
    pattern: /exec\s*\(\s*['"`]\$\{|exec\s*\(\s*\$\{/,
    severity: 'HIGH',
    fix: 'Use child_process with array arguments'
  },

  // Prompt injection
  WEAK_PROMPT_CHECK: {
    pattern: /\.includes\s*\(\s*['"].*prompt|\.includes\s*\(\s*['"].*instruction/i,
    severity: 'MEDIUM',
    fix: 'Implement robust prompt injection detection'
  }
};

function scanFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const violations = [];

  Object.entries(SECURITY_PATTERNS).forEach(([name, { pattern, severity, fix }]) => {
    const lines = content.split('\n');
    lines.forEach((line, index) => {
      if (pattern.test(line)) {
        violations.push({
          file: filePath,
          line: index + 1,
          violation: name,
          severity,
          message: line.trim().substring(0, 80),
          fix
        });
      }
    });
  });

  return violations;
}

function main() {
  const files = glob.sync('**/*.js', {
    ignore: ['node_modules/**', 'dist/**', '.next/**']
  });

  let allViolations = [];

  files.forEach(file => {
    const violations = scanFile(file);
    allViolations = allViolations.concat(violations);
  });

  if (allViolations.length === 0) {
    console.log('✅ No security violations found!');
    process.exit(0);
  }

  console.error('🚨 Security violations detected:\n');
  allViolations.forEach(v => {
    console.error(`[${v.severity}] ${v.file}:${v.line}`);
    console.error(`  Violation: ${v.violation}`);
    console.error(`  ${v.message}`);
    console.error(`  Fix: ${v.fix}\n`);
  });

  process.exit(1);
}

main();
```

---

# 🚀 COMO USAR

## Primeiro Commit (com Guard)

```bash
git add .
git commit -m "feat: implement feature"

# Husky automaticamente executa:
# 1. security:secrets → secretlint
# 2. security:lint → eslint com rules de segurança
# 3. security:audit → npm audit

# Se passar ✅ → commit é permitido
# Se falhar ❌ → commit é bloqueado + mensagem de erro
```

## Diferentes Cenários

### ✅ Commit com código seguro

```bash
$ git commit -m "feat: add user validation"
🔍 [DevSecOps Guard] Executando verificações de segurança...
🔐 Checking for exposed secrets...
✅ No secrets detected
🔒 Checking security patterns...
✅ ESLint passed
✅ [DevSecOps Guard] Todas as verificações passaram!
[main abc1234] feat: add user validation
```

### ❌ Commit com API key exposto

```bash
$ git commit -m "fix: update config"
🔍 [DevSecOps Guard] Executando verificações de segurança...
🔐 Checking for exposed secrets...
❌ [BLOCKED] Secrets detected! Commit rejeitado.

❌ Secrets:
- api/config.js:23: API_KEY_EXPOSED - sk-... (redacted)
  Suggestion: Use environment variables via .env
```

### ❌ Commit com SQL injection pattern

```bash
$ git commit -m "fix: filter leads"
🔍 [DevSecOps Guard] Executando verificações de segurança...
🔐 Checking for exposed secrets...
✅ No secrets detected
🔒 Checking security patterns...
❌ [BLOCKED] Security violations found! Commit rejeitado.

❌ ESLint:
- api/routes/leads.js:45: SQL_CONCATENATION
  Don't concatenate SQL queries dynamically
  Fix: Use parameterized queries
```

---

# 📋 BYPASS (Apenas em Emergência)

Se absolutamente necessário bypassar (NÃO RECOMENDADO):

```bash
# Bypass todos os hooks
git commit --no-verify -m "emergency: hotfix XYZ"

# Bypass apenas security
HUSKY=0 git commit -m "hotfix: critical issue"
```

**⚠️ AVISO:** Sempre reportar bypasses e fazer audit de segurança depois.

---

# 📊 RELATÓRIO DE COMPLIANCE

Executar periodicamente:

```bash
npm run security:scan

# Gera relatório com:
# - Secrets encontrados
# - Padrões inseguros
# - Dependências vulneráveis
# - Recomendações
```

---

# 🔄 MANTENDO O GUARD ATUALIZADO

### Adicionar novo padrão de detection

1. Editar `scripts/security-scan.js`
2. Adicionar padrão em `SECURITY_PATTERNS`
3. Testar localmente: `npm run security:scan`
4. Commit com mensagem: `security: add detection for XYZ vulnerability`

### Atualizar ferramentas

```bash
npm update secretlint husky git-secrets
npm audit fix
```

---

# 🧪 TESTES DO GUARD

### Verificar que está funcionando

```bash
# 1. Teste com API key fake
echo "ADMIN_API_KEY=test-key-12345" >> test.js
git add test.js
git commit -m "test" # Deve falhar ❌

# 2. Remover teste
git reset HEAD test.js
rm test.js

# 3. Commit seguro
git add .
git commit -m "test: guard working" # Deve passar ✅
```

---

# 💡 INTEGRAÇÃO COM CI/CD (GitHub Actions)

Mesmo guard em pipeline:

**`.github/workflows/security.yml` (NOVO):**

```yaml
name: 🛡️ Security Check

on: [pull_request, push]

jobs:
  security:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3
      
      - name: Setup Node
        uses: actions/setup-node@v3
        with:
          node-version: '18'
          cache: 'npm'
      
      - name: Install dependencies
        run: npm ci
      
      - name: Run security checks
        run: npm run security:scan
      
      - name: Comment on PR
        if: failure()
        uses: actions/github-script@v6
        with:
          script: |
            github.rest.issues.createComment({
              issue_number: context.issue.number,
              owner: context.repo.owner,
              repo: context.repo.repo,
              body: '❌ Security checks failed. See CI logs for details.'
            })
```

---

# 📞 TROUBLESHOOTING

### Hook não está sendo executado

```bash
# Verificar husky
ls -la .husky/pre-commit

# Dar permissão
chmod +x .husky/pre-commit

# Re-instalar
npx husky install
```

### Secretlint não detecta meu secret

```bash
# Testar padrão
npm run security:secrets:verbose

# Adicionar padrão customizado em .secretlintrc.json
```

### False positives

Adicionar à `.secretlintrc.json`:

```json
{
  "ignorePatterns": [
    {
      "pattern": "/test/test-.*\\.js"
    }
  ]
}
```

---

# ✅ CHECKLIST POS-SETUP

- [ ] `npm install` completo
- [ ] Husky hooks instalados (`ls .husky/`)
- [ ] `.gitignore` atualizado com `.env`
- [ ] Teste com commit seguro → ✅ passa
- [ ] Teste com API key falsa → ❌ falha
- [ ] GitHub Actions configurado (se usar)
- [ ] Toda equipe rodou `npx husky install`

---

**Documento Assinado:** DevSecOps Guard v1.0  
**Última Atualização:** 25/05/2026

