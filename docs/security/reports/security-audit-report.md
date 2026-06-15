# Security Audit Report

- Framework detected: react-spa
- Total findings: 61
- Critical: 51, High: 10, Medium: 0, Low: 0

## Executive summary
This report is evidence-oriented. Findings marked probable or manual-review should be validated in source context before remediation planning is finalized.

## Critical

#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: .sec/audit/scanner/scripts/security-audit.js
- Recommended fix: Use parameterized queries only
#### LLM prompt injection exposure
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: User input flows into LLM call
- Impact: undefined
- Files: .sec/audit/scanner/scripts/security-audit.js
- Recommended fix: Separate system prompt, sanitize input, enforce tool allowlist, apply prompt firewall
#### Database query injection risk
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: User input may reach DB layer directly
- Impact: undefined
- Files: .sec/audit/scanner/scripts/security-audit.js
- Recommended fix: Use ORM safe queries and strict parameter binding
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: .sec/audit/scanner/scripts/security-audit.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: .sec/reports/devsecops-summary-visual.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/__tests__/appointmentFinanceApiService.test.js
- Recommended fix: Use parameterized queries only
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: api/src/__tests__/auth.test.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### WhatsApp session exposure risk
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: WhatsApp session artifacts referenced in exposed layer
- Impact: undefined
- Files: api/src/__tests__/professionalAppointmentNotificationService.test.js
- Recommended fix: Isolate session storage outside public scope and encrypt at rest
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: api/src/__tests__/professionalAppointmentNotificationService.test.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/__tests__/queue.integration.test.js
- Recommended fix: Use parameterized queries only
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: api/src/routes/authRoutes.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/server.js
- Recommended fix: Use parameterized queries only
#### SSRF risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Unsafe URL: http://localhost:8000',
    'http://127.0.0.1:8000',
    `http://localhost:${frontendPort}`,
    `http://127.0.0.1:${frontendPort}`,
    process.env.FRONTEND_URL,
].filter(Boolean);

app.use(cors({
    origin: function (origin, callback) {
        // Permite requests sem origin (curl, mobile apps, server-to-server)
        if (!origin) return callback(null, true);
        if (allowedOrigins.includes(origin)) {
            return callback(null, true);
        }
        return callback(new Error('CORS: Origin não permitida'), false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'x-api-key', 'Authorization'],
    credentials: true,
}));

// === RATE LIMITING ===
const generalLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutos
    max: 2000,                 // Aumentado para suportar polling e atualizações do dashboard
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Try again in 15 minutes.' },
});

const exportLimiter = rateLimit({
    windowMs: 60 * 60 * 1000, // 1 hora
    max: 5,                    // 5 exports por hora (resource-intensive)
    message: { error: 'Export limit reached. Try again in 1 hour.' },
});

app.use(generalLimiter);

app.use(express.json({ limit: '50mb' })); // Aumentado para suportar upload grande de base64
app.use(express.urlencoded({ limit: '50mb', extended: true }));
// === SERVIR ARQUIVOS ESTÁTICOS (GALERIA E LOGO) ===
app.use('/bot_assets', express.static('/app/bot_assets'));


const pool = new Pool({
    user: process.env.DB_USER || '<REDACTED_SECRET>',
    host: process.env.DB_HOST || 'localhost',
    database: process.env.DB_NAME || '<REDACTED_SECRET>',
    password: process.env.DB_PASSWORD || '<REDACTED_SECRET>',
    port: process.env.DB_PORT || 5432,
});
app.locals.pool = pool;
const securityEventStore = observability.createPostgresEventStore(pool);
const professionalAppointmentNotificationService = new ProfessionalAppointmentNotificationService({ pool });

function setNoStoreHeaders(res) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    res.removeHeader('ETag');
    res.removeHeader('Last-Modified');
}

function noStoreMiddleware(req, res, next) {
    setNoStoreHeaders(res);
    next();
}

app.use(['/api/security', '/api/shadowsec', '/api/events/stream'], noStoreMiddleware);


async function ensureLegacyTables() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS requests (
            id SERIAL PRIMARY KEY,
            lead_id VARCHAR(50) NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
            tipo_fluxo VARCHAR(50),
            protocolo VARCHAR(20),
            detalhes JSONB DEFAULT '{}'::jsonb,
            historico_resumo JSONB DEFAULT '[]'::jsonb,
            status VARCHAR(30) DEFAULT 'novo',
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_requests_lead_id
            ON requests(lead_id, criado_em DESC);
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS export_recipients (
            id SERIAL PRIMARY KEY,
            email VARCHAR(100) NOT NULL UNIQUE,
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS security_events (
            id UUID PRIMARY KEY,
            type VARCHAR(100) NOT NULL,
            severity VARCHAR(20) NOT NULL,
            source VARCHAR(100) NOT NULL,
            trace_id VARCHAR(255),
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        );
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_security_events_created_at
            ON security_events(created_at DESC);
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_security_events_severity
            ON security_events(severity, created_at DESC);
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS security_incidents (
            id UUID PRIMARY KEY,
            title VARCHAR(255) NOT NULL,
            severity VARCHAR(20) NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'open',
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Feedback Loop (Fallbacks)
    await pool.query(`
        CREATE TABLE IF NOT EXISTS fallback_logs (
            id SERIAL PRIMARY KEY,
            phone_id VARCHAR(50) NOT NULL,
            nome VARCHAR(100),
            message TEXT NOT NULL,
            intent_guess VARCHAR(50),
            nivel INT DEFAULT 1,
            context JSONB DEFAULT '{}'::jsonb,
            resolved BOOLEAN DEFAULT false,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // AI Suggestions
    await pool.query(`
        CREATE TABLE IF NOT EXISTS ai_suggestions (
            id SERIAL PRIMARY KEY,
            fallback_ids INT[] NOT NULL,
            suggestion_type VARCHAR(20) DEFAULT 'keyword',
            target_intent VARCHAR(50),
            suggestion TEXT,
            payload JSONB DEFAULT '{}'::jsonb,
            confidence NUMERIC(4,3) DEFAULT 0.0,
            approved BOOLEAN DEFAULT false,
            applied BOOLEAN DEFAULT false,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Gestão Unidade: Profissionais e Serviços
    await pool.query(`
        CREATE TABLE IF NOT EXISTS professionals (
            id            VARCHAR(50) PRIMARY KEY,
            name          VARCHAR(100) NOT NULL,
            role          VARCHAR(50) DEFAULT 'barbeiro',
            phone         TEXT,
            whatsapp_number TEXT,
            notify_new_appointments BOOLEAN DEFAULT true,
            specialties   JSONB NOT NULL DEFAULT '[]'::jsonb,
            working_hours JSONB NOT NULL DEFAULT '{}'::jsonb,
            active        BOOLEAN DEFAULT true,
            metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await pool.query(`
        ALTER TABLE professionals
            ADD COLUMN IF NOT EXISTS phone TEXT,
            ADD COLUMN IF NOT EXISTS whatsapp_number TEXT,
            ADD COLUMN IF NOT EXISTS notify_new_appointments BOOLEAN DEFAULT true,
            ADD COLUMN IF NOT EXISTS default_service_commission_percent NUMERIC(5,2),
            ADD COLUMN IF NOT EXISTS default_product_commission_percent NUMERIC(5,2);
    `);

    await pool.query(`
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint
                WHERE conname = 'professionals_default_service_commission_percent_check'
            ) THEN
                ALTER TABLE professionals
                    ADD CONSTRAINT professionals_default_service_commission_percent_check
                    CHECK (
                        default_service_commission_percent IS NULL OR
                        (default_service_commission_percent >= 0 AND default_service_commission_percent <= 100)
                    );
            END IF;

            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint
                WHERE conname = 'professionals_default_product_commission_percent_check'
            ) THEN
                ALTER TABLE professionals
                    ADD CONSTRAINT professionals_default_product_commission_percent_check
                    CHECK (
                        default_product_commission_percent IS NULL OR
                        (default_product_commission_percent >= 0 AND default_product_commission_percent <= 100)
                    );
            END IF;
        END $$;
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS services (
            id            SERIAL PRIMARY KEY,
            name          VARCHAR(100) NOT NULL,
            description   TEXT,
            price         NUMERIC(10,2) DEFAULT 0.0,
            duration_min  INT DEFAULT 30,
            category      VARCHAR(50) DEFAULT 'serviço',
            active        BOOLEAN DEFAULT true,
            metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS products (
            id            SERIAL PRIMARY KEY,
            name          VARCHAR(100) NOT NULL,
            description   TEXT,
            price         NUMERIC(10,2) DEFAULT 0.0,
            stock         INT DEFAULT 0,
            show_in_bot   BOOLEAN DEFAULT false,
            active        BOOLEAN DEFAULT true,
            metadata      JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at    TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await pool.query(`
        ALTER TABLE services
            ADD COLUMN IF NOT EXISTS commission_percent NUMERIC(5,2);
    `);

    await pool.query(`
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint
                WHERE conname = 'services_commission_percent_check'
            ) THEN
                ALTER TABLE services
                    ADD CONSTRAINT services_commission_percent_check
                    CHECK (commission_percent IS NULL OR (commission_percent >= 0 AND commission_percent <= 100));
            END IF;
        END $$;
    `);

    await pool.query(`
        ALTER TABLE products
            ADD COLUMN IF NOT EXISTS commission_percent NUMERIC(5,2);
    `);

    await pool.query(`
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint
                WHERE conname = 'products_commission_percent_check'
            ) THEN
                ALTER TABLE products
                    ADD CONSTRAINT products_commission_percent_check
                    CHECK (commission_percent IS NULL OR (commission_percent >= 0 AND commission_percent <= 100));
            END IF;
        END $$;
    `);

    // Gestão Agenda: Appointments (Garante colunas financeiras)
    await pool.query(`
        CREATE TABLE IF NOT EXISTS appointments (
            id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
            phone_id          VARCHAR(50) NOT NULL,
            customer_name     VARCHAR(100),
            customer_phone    VARCHAR(20),
            customer_email    VARCHAR(100),
            service_id        VARCHAR(50) NOT NULL,
            service_name      VARCHAR(100) NOT NULL,
            professional_id   VARCHAR(50) REFERENCES professionals(id) ON DELETE SET NULL,
            professional_name VARCHAR(100),
            appointment_date  DATE NOT NULL,
            appointment_time  TIME NOT NULL,
            end_time          TIME NOT NULL,
            duration_min      INT NOT NULL,
            status            VARCHAR(20) NOT NULL DEFAULT 'scheduled',
            source            VARCHAR(30) NOT NULL DEFAULT 'whatsapp',
            notes             JSONB NOT NULL DEFAULT '{}'::jsonb,
            price             NUMERIC(10,2) DEFAULT 0.0,
            items             JSONB NOT NULL DEFAULT '[]'::jsonb,
            total_price       NUMERIC(10,2) DEFAULT 0.0,
            created_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at        TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    // Garante que colunas financeiras e operacionais existam se a tabela já foi criada anteriormente
    const columnsToAdd = [
        { name: 'price', type: 'NUMERIC(10,2) DEFAULT 0.0' },
        { name: 'items', type: 
- Impact: undefined
- Files: api/src/server.js
- Recommended fix: Allowlist external domains and block internal IP ranges
#### SSRF risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Unsafe URL: http://localhost:${port}`);
            console.log(`🛡️ Security: Helmet, CORS restritivo, Rate Limiting ativados`);
        });
    })
    .catch((err) => {
        console.error('❌ Failed to initialize API schema:', err);
        process.exit(1);
    });

- Impact: undefined
- Files: api/src/server.js
- Recommended fix: Allowlist external domains and block internal IP ranges
#### WhatsApp session exposure risk
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: WhatsApp session artifacts referenced in exposed layer
- Impact: undefined
- Files: api/src/server.js
- Recommended fix: Isolate session storage outside public scope and encrypt at rest
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: api/src/server.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/services/ProfessionalAppointmentNotificationService.js
- Recommended fix: Use parameterized queries only
#### WhatsApp session exposure risk
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: WhatsApp session artifacts referenced in exposed layer
- Impact: undefined
- Files: api/src/services/ProfessionalAppointmentNotificationService.js
- Recommended fix: Isolate session storage outside public scope and encrypt at rest
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: api/src/services/ProfessionalAppointmentNotificationService.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/services/appointmentFinanceApiService.js
- Recommended fix: Use parameterized queries only
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/services/appointmentReceiptService.js
- Recommended fix: Use parameterized queries only
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/services/dailyReportService.js
- Recommended fix: Use parameterized queries only
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: api/src/services/queueService.js
- Recommended fix: Use parameterized queries only
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: bot/index.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: bot/src/handlers/messageHandler.js
- Recommended fix: Use parameterized queries only
#### LLM prompt injection exposure
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: User input flows into LLM call
- Impact: undefined
- Files: bot/src/handlers/messageHandler.js
- Recommended fix: Separate system prompt, sanitize input, enforce tool allowlist, apply prompt firewall
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: bot/src/handlers/messageHandler.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: bot/src/scripts/migrate_configs.js
- Recommended fix: Use parameterized queries only
#### LLM prompt injection exposure
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: User input flows into LLM call
- Impact: undefined
- Files: bot/src/services/AIService.js
- Recommended fix: Separate system prompt, sanitize input, enforce tool allowlist, apply prompt firewall
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: bot/src/services/AIService.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: bot/src/services/DatabaseService.js
- Recommended fix: Use parameterized queries only
#### SSRF risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Unsafe URL: http://api:3001' : 'http://localhost:3001';
        const apiKey = process.env.ADMIN_API_KEY;

        try {
            const response = await axios.post(`${apiBaseUrl}/api/internal/professionals/authenticate`, {
                phone: String(phoneIdOrNumber || '').replace('@c.us', ''),
                password,
            }, {
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': apiKey,
                },
                timeout: 4000,
            });
            return response.data || null;
        } catch (error) {
            if (error.response?.status === 401 || error.response?.status === 404) {
                return null;
            }
            console.error('Erro ao autenticar profissional via API:', error.response?.data || error.message);
            throw error;
        }
    }

    async getProfessionalFinanceSummary(professionalId, startDate, endDate) {
        const axios = require('axios');
        const fs = require('fs');
        const isDocker = fs.existsSync('/.dockerenv') || process.env.DB_HOST === 'db';
        const apiBaseUrl = isDocker ? 'http://api:3001' : 'http://localhost:3001';
        const apiKey = process.env.ADMIN_API_KEY;

        try {
            const response = await axios.get(`${apiBaseUrl}/api/internal/professionals/${encodeURIComponent(professionalId)}/finance-summary`, {
                params: {
                    startDate,
                    endDate,
                },
                headers: {
                    'x-api-key': apiKey,
                },
                timeout: 4000,
            });
            return response.data || null;
        } catch (error) {
            console.error('Erro ao obter faturamento do profissional via API:', error.response?.data || error.message);
            throw error;
        }
    }

    async getServices(activeOnly = true) {
        try {
            const query = activeOnly
                ? 'SELECT * FROM services WHERE active = true ORDER BY category ASC, name ASC'
                : 'SELECT * FROM services ORDER BY category ASC, name ASC';
            const result = await this.pool.query(query);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter serviços do DB:', error.message);
            return [];
        }
    }

    async getProducts(activeOnly = true) {
        try {
            // Aliasing selling_price -> price para compatibilidade com o bot
            const query = activeOnly
                ? 'SELECT *, selling_price as price FROM products WHERE active = true AND show_in_bot = true AND stock_quantity > 0 ORDER BY name ASC'
                : 'SELECT *, selling_price as price FROM products ORDER BY name ASC';
            const result = await this.pool.query(query);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter produtos do DB:', error.message);
            return [];
        }
    }

    async getAppointmentsByDateRange(dateFrom, dateTo, { professionalId = null, statuses = ['scheduled', 'confirmed'] } = {}) {
        try {
            const params = [dateFrom, dateTo, statuses];
            let query = `
                SELECT *
                FROM appointments
                WHERE appointment_date BETWEEN $1 AND $2
                  AND status = ANY($3)
            `;

            if (professionalId) {
                params.push(professionalId);
                query += ` AND professional_id = $${params.length}`;
            }

            query += ' ORDER BY appointment_date ASC, appointment_time ASC';
            const result = await this.pool.query(query, params);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter agendamentos do DB:', error.message);
            return [];
        }
    }

    async getBlockedSlotsByDateRange(dateFrom, dateTo, { professionalId = null } = {}) {
        try {
            const params = [dateFrom, dateTo];
            let query = `
                SELECT *
                FROM blocked_slots
                WHERE appointment_date BETWEEN $1 AND $2
                  AND active = true
            `;

            if (professionalId) {
                params.push(professionalId);
                query += ` AND professional_id = $${params.length}`;
            }

            query += ' ORDER BY appointment_date ASC, start_time ASC';
            const result = await this.pool.query(query, params);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter bloqueios do DB:', error.message);
            return [];
        }
    }

    async countActiveAppointmentsByPhone(phoneId) {
        try {
            const result = await this.pool.query(
                `SELECT COUNT(*)::int AS total
                 FROM appointments
                 WHERE phone_id = $1
                   AND status IN ('scheduled', 'confirmed')
                   AND appointment_date >= CURRENT_DATE`,
                [phoneId]
            );
            return result.rows[0]?.total || 0;
        } catch (error) {
            console.error('Erro ao contar agendamentos ativos por telefone:', error.message);
            return 0;
        }
    }

    async createAppointment(appointment) {
        const axios = require('axios');
        
        const fs = require('fs');
        const isDocker = fs.existsSync('/.dockerenv') || process.env.DB_HOST === 'db';
        const apiBaseUrl = isDocker ? 'http://api:3001' : 'http://localhost:3001';

        const apiKey = process.env.ADMIN_API_KEY;

        const payload = {
            phone_id: appointment.phone_id,
            customer_name: appointment.customer_name,
            customer_phone: appointment.customer_phone,
            customer_email: appointment.customer_email,
            service_id: appointment.service_id,
            service_name: appointment.service_name,
            professional_id: appointment.professional_id || null,
            professional_name: appointment.professional_name || null,
            appointment_date: appointment.appointment_date,
            appointment_time: appointment.appointment_time,
            end_time: appointment.end_time,
            duration_min: appointment.duration_min,
            source: appointment.source || 'whatsapp',
            notes: appointment.notes || {},
            price: appointment.price || 0,
            items: appointment.items || [],
            total_price: appointment.total_price || appointment.price || 0,
            company_id: appointment.company_id || null
        };

        // Se não houver profissional selecionado, indica preferência 
- Impact: undefined
- Files: bot/src/services/DatabaseService.js
- Recommended fix: Allowlist external domains and block internal IP ranges
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: bot/src/services/DatabaseService.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### WhatsApp session exposure risk
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: WhatsApp session artifacts referenced in exposed layer
- Impact: undefined
- Files: frontend/src/api.js
- Recommended fix: Isolate session storage outside public scope and encrypt at rest
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: frontend/src/api.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: frontend/src/components/SoundNotification.jsx
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: frontend/src/pages/Database.jsx
- Recommended fix: Use parameterized queries only
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: frontend/src/pages/Leads.jsx
- Recommended fix: Use parameterized queries only
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: frontend/src/pages/Settings.jsx
- Recommended fix: Use parameterized queries only
#### LLM prompt injection exposure
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: User input flows into LLM call
- Impact: undefined
- Files: frontend/src/pages/Settings.jsx
- Recommended fix: Separate system prompt, sanitize input, enforce tool allowlist, apply prompt firewall
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: frontend/src/pages/ShadowSec/hooks/useSecurityStream.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: packages/shadowsec/__tests__/shadowsec.test.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: packages/shadowsec/config/envValidation.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: packages/shadowsec/core/auth/jwt.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: packages/shadowsec/devsecops/env-check/checkEnv.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### SQL injection risk detected
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: Interpolated SQL or unsafe query method
- Impact: undefined
- Files: packages/shadowsec/knowledge/agent/security-auditor-antigravity/scripts/security-audit.js
- Recommended fix: Use parameterized queries only
#### LLM prompt injection exposure
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: User input flows into LLM call
- Impact: undefined
- Files: packages/shadowsec/knowledge/agent/security-auditor-antigravity/scripts/security-audit.js
- Recommended fix: Separate system prompt, sanitize input, enforce tool allowlist, apply prompt firewall
#### Database query injection risk
- Severity: critical
- Confidence: medium
- Status: undefined
- Evidence: User input may reach DB layer directly
- Impact: undefined
- Files: packages/shadowsec/knowledge/agent/security-auditor-antigravity/scripts/security-audit.js
- Recommended fix: Use ORM safe queries and strict parameter binding
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: packages/shadowsec/knowledge/agent/security-auditor-antigravity/scripts/security-audit.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: packages/shadowsec/knowledge/sec/reports/devsecops-summary-visual.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
#### Hardcoded secret detected
- Severity: critical
- Confidence: high
- Status: undefined
- Evidence: Secret-like pattern found in source code
- Impact: undefined
- Files: packages/shadowsec/middleware/authMiddleware.js
- Recommended fix: Move secrets to secure environment variables and rotate immediately
## High

#### Unsafe HTML rendering (XSS risk)
- Severity: high
- Confidence: medium
- Status: undefined
- Evidence: dangerouslySetInnerHTML usage detected
- Impact: undefined
- Files: .sec/audit/scanner/scripts/security-audit.js
- Recommended fix: Sanitize HTML using DOMPurify or strict whitelist rendering
#### Token stored in insecure browser storage
- Severity: high
- Confidence: medium
- Status: undefined
- Evidence: localStorage/sessionStorage with auth data
- Impact: undefined
- Files: .sec/audit/scanner/scripts/security-audit.js
- Recommended fix: Use httpOnly secure cookies for sessions
#### Unvalidated user input at boundary
- Severity: high
- Confidence: low
- Status: undefined
- Evidence: User input detected without schema validation
- Impact: undefined
- Files: api/src/__tests__/auth.test.js
- Recommended fix: Validate input using schema validation (Zod/Joi)
#### Unvalidated user input at boundary
- Severity: high
- Confidence: low
- Status: undefined
- Evidence: User input detected without schema validation
- Impact: undefined
- Files: api/src/__tests__/dailyReportController.test.js
- Recommended fix: Validate input using schema validation (Zod/Joi)
#### Unvalidated user input at boundary
- Severity: high
- Confidence: low
- Status: undefined
- Evidence: User input detected without schema validation
- Impact: undefined
- Files: api/src/controllers/appointmentReceiptController.js
- Recommended fix: Validate input using schema validation (Zod/Joi)
#### Unvalidated user input at boundary
- Severity: high
- Confidence: low
- Status: undefined
- Evidence: User input detected without schema validation
- Impact: undefined
- Files: bot/src/__tests__/messageHandler.quickEntry.test.js
- Recommended fix: Validate input using schema validation (Zod/Joi)
#### Unvalidated user input at boundary
- Severity: high
- Confidence: low
- Status: undefined
- Evidence: User input detected without schema validation
- Impact: undefined
- Files: bot/src/handlers/promptGuardIntegration.js
- Recommended fix: Validate input using schema validation (Zod/Joi)
#### Token stored in insecure browser storage
- Severity: high
- Confidence: medium
- Status: undefined
- Evidence: localStorage/sessionStorage with auth data
- Impact: undefined
- Files: frontend/src/api.js
- Recommended fix: Use httpOnly secure cookies for sessions
#### Unsafe HTML rendering (XSS risk)
- Severity: high
- Confidence: medium
- Status: undefined
- Evidence: dangerouslySetInnerHTML usage detected
- Impact: undefined
- Files: packages/shadowsec/knowledge/agent/security-auditor-antigravity/scripts/security-audit.js
- Recommended fix: Sanitize HTML using DOMPurify or strict whitelist rendering
#### Token stored in insecure browser storage
- Severity: high
- Confidence: medium
- Status: undefined
- Evidence: localStorage/sessionStorage with auth data
- Impact: undefined
- Files: packages/shadowsec/knowledge/agent/security-auditor-antigravity/scripts/security-audit.js
- Recommended fix: Use httpOnly secure cookies for sessions
## Medium

_No findings._

## Low

_No findings._

## Manual review checklist

- Verify authz on admin and privileged routes.
- Verify whether raw queries are parameterized upstream.
- Verify whether shared sanitization utilities are applied before dangerous HTML or LLM calls.
- Verify token handling and public env variables in client bundles.
