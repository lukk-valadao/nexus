# 📊 DIAGRAMAS VISUAIS - WhataBotz DevSecOps Refactoring (Registro Histórico — Maio/2026)

> [!NOTE]
> **DOCUMENTO HISTÓRICO DE DIAGRAMAS DEVSECOPS**
> Este documento registra os diagramas conceituais da refatoração de segurança de 20 dias elaborada em maio de 2026 para o WhataBotz.
> Para os diagramas arquiteturais e de fluxo atuais do Nexus, consulte o [README.md](../../../README.md) principal e [docs/architecture/evolutionary-architecture.md](../../architecture/evolutionary-architecture.md).

## Diagramas Históricos do Plano Original

### 1. Timeline do Plano (Gantt)

```mermaid
gantt
    title DevSecOps Refactoring Plan (20 days)
    dateFormat YYYY-MM-DD
    
    section Pre-Work
    Secrets Rotation : crit, pre1, 2026-05-25, 1d
    Remove .env from Git : crit, pre2, after pre1, 1d
    
    section Phase 1
    Auth System (JWT) : phase1, after pre2, 5d
    
    section Phase 2
    SQL Security : phase2, after phase1, 5d
    
    section Phase 3
    LLM Security : phase3, after phase2, 4d
    
    section Phase 4
    Session Protection : phase4, after phase3, 3d
    
    section Phase 5
    Testing & Validation : phase5, after phase4, 2d
    
    section Deployment
    Production Deploy : crit, deploy, after phase5, 1d
```

---

### 2. Arquitetura de Segurança (Before/After)

```mermaid
graph TB
    subgraph BEFORE["❌ INSEGURO (Atual)"]
        F1["Frontend"]
        F1 -->|VITE_API_KEY exposed| A1["API"]
        A1 -->|Password hardcoded| DB1["Database"]
        A1 -->|Dynamic SQL concat| SQLI["SQL Injection"]
        BOT1["Bot"]
        BOT1 -->|Session unencrypted| AUTH1[".wwebjs_auth"]
        F1 -->|No validation| INJECT["Prompt Injection"]
    end
    
    subgraph AFTER["✅ SEGURO (Refatorado)"]
        F2["Frontend"]
        F2 -->|JWT Token| AUTH["Auth Service"]
        AUTH -->|Validated| A2["API"]
        A2 -->|Env vars| VAULT["Secrets Vault"]
        VAULT -->|Secured| DB2["Database"]
        A2 -->|Parameterized| SAFE["Safe Queries"]
        BOT2["Bot"]
        BOT2 -->|Encrypted Session| SECURE[".wwebjs_auth"]
        SECURE -->|Private Volume| DOCKER["Docker"]
        F2 -->|Sanitized Input| GUARD["Prompt Guard"]
    end
    
    BEFORE -.refactor.-> AFTER
```

---

### 3. Fluxo de Dados & Vulnerabilidades

```mermaid
graph LR
    USER["👤 User Input"]
    
    USER -->|WhatsApp| BOT["Bot Message Handler"]
    BOT -->|Check Injection| GUARD{"Prompt Injection?"}
    
    GUARD -->|YES| BLOCK["🚫 BLOCK + LOG"]
    GUARD -->|NO| SANITIZE["Sanitize Input"]
    
    SANITIZE --> AI["OpenRouter API"]
    AI -->|System Prompt Isolated| LLM["LLM Processing"]
    LLM --> RESP["Response"]
    RESP --> REPLY["Send via WhatsApp"]
    
    BOT -->|Also Save| DB["Database"]
    DB -->|Input Validation| SCHEMA["Zod Validation"]
    SCHEMA -->|Safe SQL| QUERY["Parameterized Query"]
    QUERY --> RESULT["Stored Safely"]
    
    style BLOCK fill:#ff4444
    style QUERY fill:#44ff44
    style GUARD fill:#ffaa00
```

---

### 4. Notificações de Profissionais e Reagendamento

O fluxo de notificação de profissionais foi documentado como um componente essencial da arquitetura operacional do bot.

- A API cria logs de notificação em `appointment_notifications` com status `pending`, `sent` ou `failed`.
- `ProfessionalAppointmentNotificationService` suporta eventos de `new_appointment` e `rescheduled_appointment`.
- `new_appointment` utiliza um índice único parcial para evitar envios duplicados ao mesmo profissional para o mesmo agendamento.
- `rescheduled_appointment` admite múltiplos registros de notificação para cada alteração válida de data, hora ou profissional.
- A integração entre API e bot usa um endpoint interno seguro, `POST /internal/professional-notifications`, protegido por `x-api-key`.
- O bot mantém uma flag de prontidão `botReady` para evitar `bot_not_ready` quando o estado real do WhatsApp não estiver sincronizado.
- O QR Code é limpo automaticamente ao entrar em `online` ou `offline`, evitando status conflitantes.

```mermaid
flowchart LR
    API["API /appointments"] -->|PATCH /api/appointments/:id| Backend["Backend de Agendamento"]
    Backend -->|notifica mudança| NotificationService["ProfessionalAppointmentNotificationService"]
    NotificationService -->|POST| Bot["Bot WhatsApp Interno"]
    Bot -->|sendMessage| WhatsApp["WhatsApp Profissional"]
    Backend -->|GET| Queue["/api/professionals/queue-status"]
```

---

### 5. Dependency Tree (Fases)

```mermaid
graph TD
    START["🚀 START: Pre-requisites"]
    
    START --> SECRETS["🔐 Phase 0: Secrets Rotation"]
    SECRETS -->|Remove from Git| GIT["Clear Git History"]
    
    GIT --> PHASE1["Phase 1: Auth & Secrets"]
    PHASE1 -->|1.1| JWT["1.1: JWT Auth Service"]
    PHASE1 -->|1.2| DBSEC["1.2: Remove Hardcoded Pass"]
    PHASE1 -->|1.3| VAULT["1.3: Secrets Vault Setup"]
    
    JWT --> PHASE2["Phase 2: SQL Security"]
    DBSEC --> PHASE2
    VAULT --> PHASE2
    
    PHASE2 -->|2.1| ZOD["2.1: Zod Validation"]
    PHASE2 -->|2.2| SQL["2.2: Parameterized Queries"]
    
    ZOD --> PHASE3["Phase 3: LLM Security"]
    SQL --> PHASE3
    
    PHASE3 -->|3.1| PROMPT["3.1: PromptGuard"]
    PHASE3 -->|3.2| HANDLER["3.2: Integrate Bot Handler"]
    
    PROMPT --> PHASE4["Phase 4: Session"]
    HANDLER --> PHASE4
    
    PHASE4 -->|4.1| DOCKER["4.1: Volume Setup"]
    PHASE4 -->|4.2| ENCRYPT["4.2: Session Encryption"]
    
    DOCKER --> PHASE5["Phase 5: Testing"]
    ENCRYPT --> PHASE5
    
    PHASE5 -->|5.1| SAST["5.1: SAST Scan"]
    PHASE5 -->|5.2| E2E["5.2: E2E Tests"]
    
    SAST --> DEPLOY["✅ DEPLOY TO PRODUCTION"]
    E2E --> DEPLOY
    
    style START fill:#4af
    style SECRETS fill:#f44
    style DEPLOY fill:#4f4
    style PHASE1 fill:#4af
    style PHASE2 fill:#4af
    style PHASE3 fill:#4af
    style PHASE4 fill:#4af
    style PHASE5 fill:#4af
```

---

### 5. Risk Reduction Over Time

```mermaid
graph LR
    A["Day 0<br/>Risk: 95%<br/>Secrets Exposed"]
    B["Day 2<br/>Risk: 80%<br/>Pre-req Done"]
    C["Day 6<br/>Risk: 60%<br/>Auth Fixed"]
    D["Day 11<br/>Risk: 40%<br/>SQL Secure"]
    E["Day 15<br/>Risk: 20%<br/>LLM Guard"]
    F["Day 18<br/>Risk: 5%<br/>Session Fixed"]
    G["Day 20<br/>Risk: <1%<br/>Tested & Secure"]
    
    A -->|Secrets Rotated| B
    B -->|JWT Added| C
    C -->|Parameterized SQL| D
    D -->|Prompt Guard| E
    E -->|Session Encryption| F
    F -->|Full Testing| G
    
    style A fill:#ff4444
    style B fill:#ff6644
    style C fill:#ff8844
    style D fill:#ffaa44
    style E fill:#ffcc44
    style F fill:#ffff44
    style G fill:#44ff44
```

---

### 6. Guards & Validation Checkpoints

```mermaid
graph TB
    subgraph PRECOMMIT["🚔 Pre-Commit Guard (Local)"]
        P1["Secretlint"]
        P2["ESLint Security"]
        P3["Git Secrets"]
        P1 --> BLOCK1{"Any Violation?"}
        P2 --> BLOCK1
        P3 --> BLOCK1
        BLOCK1 -->|YES| REJECT["❌ REJECT COMMIT"]
        BLOCK1 -->|NO| ALLOW["✅ ALLOW COMMIT"]
    end
    
    subgraph CICD["🤖 CI/CD Pipeline (Remote)"]
        C1["SAST Scan"]
        C2["Dependency Audit"]
        C3["Security Tests"]
        C1 --> BLOCK2{"Pass All?"}
        C2 --> BLOCK2
        C3 --> BLOCK2
        BLOCK2 -->|NO| FAIL["❌ FAIL PR"]
        BLOCK2 -->|YES| MERGE["✅ ALLOW MERGE"]
    end
    
    subgraph RUNTIME["🛡️ Runtime Security"]
        R1["Input Validation"]
        R2["Prompt Inspection"]
        R3["Rate Limiting"]
        R1 --> CHECK["Check Violations"]
        R2 --> CHECK
        R3 --> CHECK
        CHECK -->|Detected| LOG["Log & Alert"]
        CHECK -->|Safe| PROCESS["Process Request"]
    end
    
    ALLOW --> CICD
    MERGE --> RUNTIME
    
    style REJECT fill:#ff4444
    style FAIL fill:#ff4444
    style ALLOW fill:#44ff44
    style MERGE fill:#44ff44
    style PROCESS fill:#44ff44
```

---

### 7. Attack Surface Before & After

```mermaid
graph TB
    subgraph ATTACK_BEFORE["🎯 Attack Surface (BEFORE - 14 vulnerabilities)"]
        V1["Credential Theft<br/>.env exposed"]
        V2["SQL Injection<br/>Dynamic queries"]
        V3["Prompt Injection<br/>Weak detection"]
        V4["Session Hijack<br/>Unencrypted .wwebjs_auth"]
        V5["RCE<br/>exec() unsanitized"]
        V6["XSS<br/>No input validation"]
        
        V1 -.-> BREACH["📊 Data Breach"]
        V2 -.-> BREACH
        V3 -.-> POISON["🤖 Bot Poisoned"]
        V4 -.-> TAKEOVER["👤 Account Takeover"]
        V5 -.-> HOST["🖥️ Host Compromise"]
        V6 -.-> STEAL["🔓 Session Theft"]
    end
    
    subgraph ATTACK_AFTER["🛡️ Attack Surface (AFTER - Mitigated)"]
        M1["✅ Vault Secrets"]
        M2["✅ Parameterized SQL"]
        M3["✅ PromptGuard"]
        M4["✅ Encrypted Sessions"]
        M5["✅ Array exec()"]
        M6["✅ Zod Validation"]
        
        M1 -.X-> BLOCK1["Blocked"]
        M2 -.X-> BLOCK2["Blocked"]
        M3 -.X-> BLOCK3["Blocked"]
        M4 -.X-> BLOCK4["Blocked"]
        M5 -.X-> BLOCK5["Blocked"]
        M6 -.X-> BLOCK6["Blocked"]
    end
    
    style BREACH fill:#ff4444
    style POISON fill:#ff4444
    style TAKEOVER fill:#ff4444
    style HOST fill:#ff4444
    style STEAL fill:#ff4444
    
    style BLOCK1 fill:#44ff44
    style BLOCK2 fill:#44ff44
    style BLOCK3 fill:#44ff44
    style BLOCK4 fill:#44ff44
    style BLOCK5 fill:#44ff44
    style BLOCK6 fill:#44ff44
```

---

### 8. Decision Tree (Qual vulnerabilidade corrigir primeiro?)

```mermaid
graph TD
    START["🔍 Vulnerabilidade Encontrada"]
    
    START --> Q1{"É Credential<br/>Exposure?"}
    Q1 -->|YES| A1["🔴 CRÍTICO<br/>Rotacionar HOJE"]
    Q1 -->|NO| Q2
    
    Q2{"É Injection<br/>Vulnerability?"}
    Q2 -->|YES| A2["🟠 HIGH<br/>Implementar Validação<br/>Fase 1-2"]
    Q2 -->|NO| Q3
    
    Q3{"É Session<br/>Exposure?"}
    Q3 -->|YES| A3["🟠 HIGH<br/>Mover & Encriptar<br/>Fase 4"]
    Q3 -->|NO| Q4
    
    Q4{"É Best Practice<br/>Issue?"}
    Q4 -->|YES| A4["🟡 MEDIUM<br/>Agenda para Sprint 2"]
    Q4 -->|NO| A5["🔵 LOW<br/>Backlog de melhorias"]
```

---

### 9. Git Workflow (Commits & Branches)

```mermaid
gitGraph
    commit id: "Initial state (14 vulns)"
    
    branch security/pre-audit
    commit id: "Add .sec/reports/security-audit-report.md"
    
    branch security/phase-1
    checkout security/phase-1
    commit id: "feat(auth): Add JWT service"
    commit id: "refactor(frontend): Remove VITE_API_KEY"
    commit id: "security(db): Add env validation"
    commit id: "test(auth): Add unit tests"
    
    branch security/phase-2
    checkout security/phase-2
    commit id: "feat(validation): Add Zod schemas"
    commit id: "security(sql): Parameterize all queries"
    commit id: "test(sql): Add injection tests"
    
    branch security/phase-3
    checkout security/phase-3
    commit id: "feat(llm): Add PromptGuard"
    commit id: "security(bot): Integrate guard"
    commit id: "test(prompt): Add bypass tests"
    
    checkout main
    merge security/phase-1
    merge security/phase-2
    merge security/phase-3
    
    commit id: "🎉 Production deployment ready"
```

---

## Como Usar Estes Diagramas

1. **Timeline (Gantt)** - Entender duração e sequência
2. **Before/After** - Ver transformação arquitetural
3. **Fluxo de Dados** - Entender onde vulnerabilidades vivem
4. **Dependency Tree** - Saber em qual ordem implementar
5. **Risk Reduction** - Motivação visual do progresso
6. **Guards & Validation** - Múltiplas camadas de proteção
7. **Attack Surface** - Compreender cobertura de mitigação
8. **Decision Tree** - Priorizar vulnerabilidades
9. **Git Workflow** - Estratégia de commits e branches

---

## Renderizar no VSCode

Para visualizar Mermaid no VSCode:

1. Instalar extensão: `Markdown Preview Mermaid Support`
2. Abrir este arquivo em Preview
3. Ctrl+Shift+V → Ver diagramas

Ou em markdown editor online:
- https://mermaid.live/

