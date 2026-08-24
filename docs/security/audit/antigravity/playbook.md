# Security Audit Playbook for Antigravity

## Goal
Audit the Nexus repository (Node.js 20, Express 4, Baileys WhatsApp provider, PostgreSQL 15, Redis 7, BullMQ, Dockerode) for security issues, with specific focus on multi-tenant isolation (`company_id`), licensing integrity (HWID), infrastructure isolation (Docker Socket), and AI-flow bypass risks (PromptGuard).

## Inputs
- the Nexus repository
- database schema & migrations (`infra/init.sql`, `api/migrations/`)
- container configuration (`docker-compose.yml`, `docker-compose.bot-lab.yml`)

## Outputs
Produce a markdown report with these sections:
1. Executive summary
2. Critical Surface Map (API, Bot, Keygen, DB)
3. Findings grouped by severity (Critical focus on Licensing & Infra)
4. Manual review items
5. Remediation roadmap

## Workflow

1. Detect project modules.
   - `api/`: System management and license routes.
   - `bot/`: Conversational logic and WhatsApp connection.
   - `keygen/`: License generation scripts and public/private keys.
   - `frontend/`: Management dashboard.

2. Prioritize high-risk surfaces.
   - **Infrastructure Control**: Dockerode endpoints in `api/src/server.js`.
   - **Licensing Logic**: HWID validation and JWT signing in `bot/` and `api/`.
   - **Session Security**: Storage of `.wwebjs_auth` and exposure of session secrets.
   - **Voucher Integrity**: Randomness and exposure of `vouchers.json`.

3. Run deterministic scan.
   - Execute `npm run security:audit` inside `scripts/security/scanner`.

4. Validate findings.
   - Check if Docker commands are properly sanitized/hardcoded.
   - Check if Machine-ID/HWID comparisons use strict equality and server-side verification.

## Security priorities

### Critical
- **Unauthorized Docker Control**: API endpoints allowing arbitrary container manipulation.
- **HWID Bypass**: Logic flaws allowing the bot to run with a spoofed or null Hardware ID.
- **Private Key Exposure**: Exposure of `keygen/private.pem` in the bot container or API.
- **Voucher Brute-force**: Weak voucher codes or predictable patterns.

### High
- **WhatsApp Web Hijacking**: Exposure of session files to unauthenticated users.
- **JWT Secret Weakness**: Hardcoded or identifiable JWT signing keys.
- **SQL Injection**: Raw queries in `DatabaseService.js` without parameterization.
- **Prompt Injection**: Manipulating the bot to pular (skip) the activation flow.

### Medium
- **Rate Limiting Gaps**: Lack of throttle on WhatsApp message processing or API login.
- **Admin API Key exposure**: COMMITTED `.env` files or keys in code.
- **Docker Socket permissions**: Running the API as a privileged user with host socket access.

### Low
- **Logging Hygiene**: Printing JWTs or session tokens to logs.
- **Dependency bloat**: Outdated puppeteer or whatsapp-web.js versions.

## Guardrails
- Always verify if a HWID check is done at the **entry point** of the application.
- Never assume an environment variable from `.env` is secure if the file is mapped to multiple containers.
- Check if manual terminal commands in the dashboard (Util.sh) use an absolute path for `sh`.

## Common manual review prompts
- Verify whether the bot validates the `license.jwt` signature on every startup.
- Verify whether the `keygen` scripts are restricted from the bot's production runtime.
- Verify whether the AI Bridge can be tricked into providing the activation menu without payment confirmation.

## Example agent request
"Audit this repository using ANTIGRAVITY.md. Start with API, auth, secrets, and AI integration surfaces. Run the scanner, review the top findings manually, and generate docs/security/reports/security-audit-report.md."
