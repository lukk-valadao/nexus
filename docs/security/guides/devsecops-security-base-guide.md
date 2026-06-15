# 🛡️ DevSecOps Security Base Guide (ShadowSec Standard)

## 📌 Objetivo

Este documento define um conjunto estrito de regras de segurança que devem ser seguidas durante todo o ciclo de desenvolvimento, manutenção e evolução de sistemas, com foco em:

* Segurança de aplicações web
* Segurança de IA (LLMs)
* Proteção de banco de dados
* Proteção de sessões WhatsApp e integrações externas
* Prevenção de vazamento de dados
* Redução de superfície de ataque

Todas as implementações devem seguir estas diretrizes como padrão obrigatório.

---

# 🔐 1. Princípios Gerais (NÃO NEGOCIÁVEIS)

Todo sistema deve obedecer:

* 🔒 Zero trust por padrão
* 🔒 Nenhum input do usuário é confiável
* 🔒 Toda entrada deve ser validada, filtrada e normalizada
* 🔒 Segredos nunca podem existir em código fonte
* 🔒 Segurança deve ser aplicada no design, não apenas em revisão
* 🔒 Falha segura (fail secure), nunca fail open

---

# 🧠 2. Segurança em IA (LLM / Prompt Engineering)

## 2.1 Isolamento de contexto

* System prompt nunca deve conter dados do usuário
* User input nunca deve ser tratado como instrução confiável

## 2.2 Regras obrigatórias

* Separar claramente:

  * system instructions
  * user input
  * tool instructions

## 2.3 Proteção contra Prompt Injection

* Bloquear instruções dentro de input do usuário
* Detectar tentativas de:

  * override de regras
  * exfiltração de system prompt
  * manipulação de ferramentas

## 2.4 Tool Allowlist

* IA só pode chamar ferramentas explicitamente autorizadas
* Qualquer tool call deve ser validada antes da execução

## 2.5 Sanitização de contexto

* Remover:

  * comandos ocultos
  * instruções internas
  * payloads encadeados

---

# 🌐 3. Segurança de Aplicações Web

## 3.1 Input validation

* Todo input deve passar por schema validation (Zod, Joi, Yup ou equivalente)
* Nenhum input direto pode chegar em lógica crítica

## 3.2 XSS Prevention

* Proibido uso direto de:

  * dangerouslySetInnerHTML
* Todo HTML dinâmico deve ser sanitizado

## 3.3 CSRF Protection

* Usar tokens anti-CSRF em rotas mutáveis

## 3.4 Headers de segurança obrigatórios

* Content-Security-Policy
* X-Frame-Options
* X-Content-Type-Options

---

# 💉 4. Banco de Dados (DB Security)

## 4.1 Proibição de queries dinâmicas inseguras

* Proibido string concatenation em SQL

## 4.2 Regras obrigatórias

* Sempre usar:

  * parameterized queries
  * ORM seguro

## 4.3 Proteção contra Injection

* Inputs nunca podem ser inseridos diretamente em queries
* Toda query deve ser tratada como estrutura, não string

## 4.4 Least privilege

* Usuário de DB deve ter apenas permissões necessárias

---

# 🌍 5. SSRF e requisições externas

## 5.1 Controle de URLs

* Toda URL externa deve passar por validação

## 5.2 Bloqueios obrigatórios

Proibido acesso a:

* localhost
* 127.0.0.1
* 0.0.0.0
* metadata cloud endpoints

## 5.3 Allowlist

* Apenas domínios autorizados podem ser acessados pelo backend

---

# 🔑 6. Gestão de Segredos (Secrets Management)

## 6.1 Regras críticas

* Proibido hardcode de:

  * API keys
  * JWT secrets
  * private keys
  * tokens de serviço

## 6.2 Armazenamento correto

* Variáveis de ambiente seguras
* Vaults ou secret managers quando possível

## 6.3 Vazamento

* Nunca expor secrets em frontend
* Nunca usar NEXT_PUBLIC para dados sensíveis

---

# 📱 7. Segurança WhatsApp / Sessões Sensíveis

## 7.1 Proteção de sessão

* Arquivos de sessão nunca devem estar em:

  * rotas públicas
  * APIs expostas
  * diretórios estáticos

## 7.2 Isolamento

* Sessões devem ser armazenadas fora do web root
* Idealmente criptografadas em repouso

## 7.3 Controle de acesso

* Apenas processos autorizados podem acessar sessões

---

# 🧩 8. Infraestrutura e Execução (DevSecOps)

## 8.1 Princípio de menor privilégio

* Serviços devem rodar com permissões mínimas

## 8.2 Containers

* Proibido executar comandos dinâmicos não validados
* Evitar interpolação de input em Docker commands

## 8.3 Logging seguro

* Logs não podem conter secrets ou tokens

---

# 🧪 9. Pipeline DevSecOps obrigatório

Antes de qualquer deploy:

* Static analysis (SAST)
* Secret scanning
* Dependency audit
* LLM prompt injection review
* SSRF validation check

Nenhuma exceção sem revisão manual.

---

# 🚨 10. Classificação de risco

## Critical

* exposição de secrets
* injection (SQL, prompt, SSRF)
* vazamento de sessão WhatsApp

## High

* falta de validação de input
* XSS
* acesso inseguro a APIs

## Medium

* melhorias de hardening

---

# 🧠 11. Regra final de ouro

Se um input pode ser controlado por usuário:

> Ele deve ser tratado como potencial ataque até prova contrária.

---

# 🛡️ Status

Este documento serve como base obrigatória para desenvolvimento seguro contínuo dentro do ecossistema WhataBotz