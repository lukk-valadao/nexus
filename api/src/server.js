const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { Pool } = require('pg');
const PDFDocument = require('pdfkit');
const nodemailer = require('nodemailer');
const Docker = require('dockerode');
const docker = new Docker({ socketPath: '/var/run/docker.sock' });
const fs = require('fs-extra');
const path = require('path');
const { exec } = require('child_process');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { observability } = require('../../packages/shadowsec');
const { validateBody, validateParams } = require('./middleware/validationMiddleware');
const {
    createTenantAuthMiddleware,
    requireInternalScope,
    requireTenantContext,
    buildTenantClause,
    buildDashboardTokenPayload,
} = require('./middleware/tenantContext');
const {
    authLoginSchema,
    companyRegistrationRequestSchema,
    registrationApprovalSchema,
    registrationRejectionSchema,
    internalNotifySchema,
    appointmentStatusSchema,
    appointmentRescheduleSchema,
    appointmentItemSchema,
    userCreateSchema,
    userUpdateSchema,
    passwordUpdateSchema,
    professionalSchema,
    serviceSchema,
    productSchema,
    settingsParamsSchema,
    settingBodySchema,
    galleryCortesSchema,
    voucherGenerateSchema,
    containerControlSchema,
    systemControlSchema,
    exportRecipientSchema,
    leadExportSchema,
    dbTableParamSchema,
    dbRowParamSchema,
    dbRowBodySchema,
    intelligenceAnalyzeSchema,
    idParamSchema,
    uuidParamSchema,
} = require('./schemas/validations');

const {
  appointmentWithFinancialsSelect,
  fetchAppointmentWithFinancials,
  addAppointmentItem,
  completeAppointment,
  getFinanceStats,
  getProfessionalFinanceSnapshot,
} = require('./services/appointmentFinanceApiService');
const { ProfessionalAppointmentNotificationService } = require('./services/ProfessionalAppointmentNotificationService');
const { createGetAppointmentReceiptHandler } = require('./controllers/appointmentReceiptController');
const { createGetDailyReportHandler, createGetDailyReportPdfHandler, createSendDailyReportHandler } = require('./controllers/dailyReportController');
const { createDailyReportAutomationScheduler } = require('./services/dailyReportAutomationService');
const { normalizeBotStatusRow } = require('./services/botStatusService');
const { buildSettingsService, logSettingsFallback } = require('./services/settingsService');
const { enqueueDailyReportEmailJob } = require('./jobs/dailyReportJobs');
const { enqueueDocumentExportJob } = require('./jobs/documentExportJobs');
const { getDailyReportEmailQueue, getDocumentExportQueue } = require('./jobs/queueRegistry');
const {
    assertAdminRole,
    listRegistrationRequests,
    approveRegistrationRequest,
    rejectRegistrationRequest,
} = require('./services/registrationRequestAdminService');
const metricsService = require('./services/metricsService');
const financeStatsService = require('./services/financeStatsService');



const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
    throw new Error('Missing required environment variable: JWT_SECRET');
}

const app = express();
app.set('trust proxy', 1); // Essencial para Nginx Proxy no compose
app.set('etag', false);
const port = process.env.PORT || 3001;
const frontendPort = process.env.HOST_PORT_FRONTEND || '8000';

// === SECURITY HEADERS (Helmet) ===
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:"],
            connectSrc: ["'self'"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
        }
    },
    crossOriginEmbedderPolicy: false,
}));

// === CORS RESTRITIVO ===
const allowedOrigins = [
    'http://localhost:8000',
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
        try {
            const parsedUrl = new URL(origin);
            const port = parsedUrl.port || (parsedUrl.protocol === 'https:' ? '443' : '80');
            if (['8000', '8100', '80', '443'].includes(port)) {
                return callback(null, true);
            }
        } catch (err) {
            // Ignora erro de parsing
        }
        return callback(new Error('CORS: Origin não permitida'), false);
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
    allowedHeaders: ['Content-Type', 'x-api-key', 'x-internal-api-key', 'x-tenant-id', 'x-company-id', 'x-bot-instance-id', 'Authorization'],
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

const databaseRouter = require('./db/databaseRouter');
const pool = databaseRouter.getWritePool();
app.locals.pool = pool;
const { BotDiscoveryService } = require('./services/botDiscoveryService');
const botDiscoveryService = new BotDiscoveryService(pool);
const { BotLifecycleService } = require('./services/botLifecycleService');
const botLifecycleService = new BotLifecycleService({ pool, docker });
const migrationsTableName = process.env.MIGRATIONS_TABLE || 'nexus_schema_migrations';
const securityEventStore = observability.createPostgresEventStore(pool);
const professionalAppointmentNotificationService = new ProfessionalAppointmentNotificationService({ pool });
const dailyReportAutomationScheduler = createDailyReportAutomationScheduler({ pool });
const settingsService = buildSettingsService(pool, {
    logger: (metadata) => {
        if (metadata?.companyId) {
            console.log('[SETTINGS] Saved tenant-scoped setting', metadata);
        }
    },
    fallbackLogger: (payload) => {
        logSettingsFallback({
            logger: console.warn,
            route: 'api',
            source: 'settings_service',
        }, payload);
    },
});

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

function slugifyRegistrationCompanyName(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 160);
}

function normalizeRegistrationRequest(row) {
    if (!row) return null;

    return {
        id: row.id,
        companyName: row.company_name,
        companySlug: row.company_slug,
        contactName: row.contact_name,
        contactEmail: row.contact_email,
        contactPhone: row.contact_phone,
        whatsappNumber: row.whatsapp_number,
        requestedPlan: row.requested_plan,
        status: row.status,
        notes: row.notes,
        metadata: row.metadata || {},
        reviewedBy: row.reviewed_by || null,
        reviewedAt: row.reviewed_at || null,
        reviewNotes: row.review_notes || null,
        approvedBy: row.approved_by || null,
        approvedAt: row.approved_at || null,
        rejectedBy: row.rejected_by || null,
        rejectedAt: row.rejected_at || null,
        rejectionReason: row.rejection_reason || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    };
}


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
        CREATE TABLE IF NOT EXISTS daily_report_dispatches (
            report_date DATE PRIMARY KEY,
            status VARCHAR(20) NOT NULL DEFAULT 'sending',
            scheduled_time VARCHAR(5) NOT NULL,
            timezone VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo',
            recipients TEXT NOT NULL DEFAULT '',
            claimed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            sent_at TIMESTAMP,
            error_message TEXT,
            metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        );
    `);

    await pool.query(`
        CREATE INDEX IF NOT EXISTS idx_daily_report_dispatches_status
            ON daily_report_dispatches(status, report_date DESC);
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS job_logs (
            id SERIAL PRIMARY KEY,
            company_id VARCHAR(50),
            queue_name VARCHAR(80) NOT NULL,
            job_name VARCHAR(120) NOT NULL,
            job_id VARCHAR(120) NOT NULL,
            status VARCHAR(20) NOT NULL DEFAULT 'queued',
            attempts INT NOT NULL DEFAULT 0,
            payload_summary TEXT NOT NULL DEFAULT '{}',
            error_message TEXT,
            request_id VARCHAR(120),
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            started_at TIMESTAMP,
            finished_at TIMESTAMP,
            CONSTRAINT job_logs_status_check CHECK (status IN ('queued', 'active', 'completed', 'failed', 'dead_letter'))
        );
    `);

    await pool.query(`CREATE INDEX IF NOT EXISTS idx_job_logs_company_id ON job_logs(company_id);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_job_logs_queue_name ON job_logs(queue_name);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_job_logs_status ON job_logs(status);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_job_logs_created_at ON job_logs(created_at DESC);`);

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
        { name: 'items', type: "JSONB NOT NULL DEFAULT '[]'::jsonb" },
        { name: 'total_price', type: 'NUMERIC(10,2) DEFAULT 0.0' },
        { name: 'origin', type: "VARCHAR(30) DEFAULT 'whatsapp'" },
        { name: 'arrived_at', type: "TIMESTAMP" },
        { name: 'started_at', type: "TIMESTAMP" },
        { name: 'finished_at', type: "TIMESTAMP" },
        { name: 'queue_position', type: "INT DEFAULT 0" },
        { name: 'professional_preference', type: "VARCHAR(20) DEFAULT 'explicit'" }
    ];

    for (const col of columnsToAdd) {
        await pool.query(`
            DO $$ 
            BEGIN 
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='appointments' AND column_name='${col.name}') THEN
                    ALTER TABLE appointments ADD COLUMN ${col.name} ${col.type};
                END IF;
            END $$;
        `);
    }

    // Atualiza a restrição de status para incluir os novos status de fila
    await pool.query(`
        DO $$
        BEGIN
            IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_status_check') THEN
                ALTER TABLE appointments DROP CONSTRAINT appointments_status_check;
            END IF;
            ALTER TABLE appointments ADD CONSTRAINT appointments_status_check 
                CHECK (status IN ('scheduled', 'confirmed', 'cancelled', 'completed', 'no_show', 'waiting', 'calling', 'in_progress'));
        END $$;
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS appointment_financial_items (
            id                  SERIAL PRIMARY KEY,
            appointment_id      UUID NOT NULL REFERENCES appointments(id),
            professional_id     VARCHAR(50) NOT NULL REFERENCES professionals(id),
            item_type           VARCHAR(20) NOT NULL,
            item_id             VARCHAR(50),
            description         TEXT NOT NULL,
            quantity            INT NOT NULL DEFAULT 1,
            unit_price          NUMERIC(10,2) NOT NULL DEFAULT 0.0,
            gross_amount        NUMERIC(10,2) NOT NULL DEFAULT 0.0,
            commission_percent  NUMERIC(5,2) NOT NULL DEFAULT 0.0,
            commission_amount   NUMERIC(10,2) NOT NULL DEFAULT 0.0,
            company_net_amount  NUMERIC(10,2) NOT NULL DEFAULT 0.0,
            created_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at          TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            CONSTRAINT appointment_financial_items_item_type_check CHECK (item_type IN ('service', 'product')),
            CONSTRAINT appointment_financial_items_quantity_check CHECK (quantity > 0),
            CONSTRAINT appointment_financial_items_unit_price_check CHECK (unit_price >= 0),
            CONSTRAINT appointment_financial_items_gross_amount_check CHECK (gross_amount >= 0),
            CONSTRAINT appointment_financial_items_commission_percent_check CHECK (commission_percent >= 0 AND commission_percent <= 100),
            CONSTRAINT appointment_financial_items_commission_amount_check CHECK (commission_amount >= 0),
            CONSTRAINT appointment_financial_items_company_net_amount_check CHECK (company_net_amount >= 0)
        );

        CREATE INDEX IF NOT EXISTS idx_appointment_financial_items_appointment_id ON appointment_financial_items (appointment_id);
        CREATE INDEX IF NOT EXISTS idx_appointment_financial_items_professional_id ON appointment_financial_items (professional_id);
        CREATE INDEX IF NOT EXISTS idx_appointment_financial_items_item_type ON appointment_financial_items (item_type);
    `);

    // Fila 'Tanto faz' (persistente, rounds): meta + assignments
    await pool.query(`
        CREATE TABLE IF NOT EXISTS tanto_faz_meta (
            id INT PRIMARY KEY DEFAULT 1,
            current_round BIGINT NOT NULL DEFAULT 1
        );

        INSERT INTO tanto_faz_meta (id, current_round) VALUES (1, 1) ON CONFLICT DO NOTHING;

        CREATE TABLE IF NOT EXISTS tanto_faz_assignments (
            id SERIAL PRIMARY KEY,
            round BIGINT NOT NULL,
            professional_id VARCHAR(50) NOT NULL REFERENCES professionals(id) ON DELETE CASCADE,
            company_id VARCHAR(50),
            assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_tanto_faz_assignments_round ON tanto_faz_assignments (round);
        CREATE INDEX IF NOT EXISTS idx_tanto_faz_assignments_professional ON tanto_faz_assignments (professional_id);
    `);

    await pool.query(`
        CREATE TABLE IF NOT EXISTS appointment_notifications (
            id SERIAL PRIMARY KEY,
            appointment_id UUID NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
            professional_id VARCHAR(50) REFERENCES professionals(id) ON DELETE SET NULL,
            type VARCHAR(50) NOT NULL,
            channel VARCHAR(30) NOT NULL DEFAULT 'whatsapp',
            recipient TEXT,
            status VARCHAR(20) NOT NULL DEFAULT 'pending',
            payload JSONB NOT NULL DEFAULT '{}'::jsonb,
            error_message TEXT,
            sent_at TIMESTAMP,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await pool.query(`DROP INDEX IF EXISTS idx_appointment_notifications_unique_type;`);
    await pool.query(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_appointment_notifications_unique_new_appointment
            ON appointment_notifications (appointment_id, professional_id, type)
            WHERE type = 'new_appointment';

        CREATE UNIQUE INDEX IF NOT EXISTS idx_appointment_notifications_reminders_unique
            ON appointment_notifications (company_id, appointment_id, type)
            WHERE type IN ('reminder_24h', 'reminder_2h');
    `);

    // Garante colunas na tabela products
    const productColumns = [
        { name: 'selling_price', type: 'NUMERIC(10,2) DEFAULT 0.0' },
        { name: 'stock_quantity', type: 'INT DEFAULT 0' },
        { name: 'active', type: 'BOOLEAN DEFAULT true' },
        { name: 'metadata', type: "JSONB NOT NULL DEFAULT '{}'::jsonb" }
    ];

    for (const col of productColumns) {
        await pool.query(`
            DO $$ 
            BEGIN 
                IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='products' AND column_name='${col.name}') THEN
                    ALTER TABLE products ADD COLUMN ${col.name} ${col.type};
                END IF;
            END $$;
        `);
    }

    // Migração automática de dados legados (settings JSON -> Tabelas Dedicadas)
    try {
        const profsRes = await pool.query('SELECT COUNT(*) FROM professionals');
        if (parseInt(profsRes.rows[0].count) === 0) {
            console.log('🔄 Migrando profissionais do settings JSON para tabela dedicada...');
            const staffData = await pool.query("SELECT value FROM settings WHERE category='company' AND key='staff'");
            if (staffData.rows.length > 0 && Array.isArray(staffData.rows[0].value)) {
                for (const p of staffData.rows[0].value) {
                    await pool.query(
                        'INSERT INTO professionals (id, name, role, specialties, active) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
                        [p.id, p.nome, p.cargo || 'barbeiro', JSON.stringify(p.especialidades || []), p.ativo !== false]
                    );
                }
            }
        }

        const servsRes = await pool.query('SELECT COUNT(*) FROM services');
        if (parseInt(servsRes.rows[0].count) === 0) {
            console.log('🔄 Migrando serviços do settings JSON para tabela dedicada...');
            const servsData = await pool.query("SELECT value FROM settings WHERE category='services' AND key='lista'");
            if (servsData.rows.length > 0 && Array.isArray(servsData.rows[0].value)) {
                for (const s of servsData.rows[0].value) {
                    await pool.query(
                        'INSERT INTO services (name, description, price, duration_min, active) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
                        [s.nome, s.descricao || '', s.valor || 0, s.duracao_min || 30, s.ativo !== false]
                    );
                }
            }
        }
    // Triggers para updated_at automático
    await pool.query(`
        CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
        BEGIN
            NEW.updated_at = CURRENT_TIMESTAMP;
            RETURN NEW;
        END;
        $$ LANGUAGE plpgsql;
    `);

    const tables = ['professionals', 'services', 'appointments', 'products', 'appointment_financial_items'];
    for (const table of tables) {
        await pool.query(`
            DO $$
            BEGIN
                IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_${table}_updated_at') THEN
                    CREATE TRIGGER trg_${table}_updated_at
                    BEFORE UPDATE ON ${table}
                    FOR EACH ROW
                    EXECUTE FUNCTION set_updated_at();
                END IF;
            END $$;
        `);
    }
  } catch (err) {
    console.error('[DATABASE MIGRATION ERROR]', err.message);
  }
}

async function hasFormalMigrationsTable() {
    const result = await pool.query(
        `SELECT 1
           FROM information_schema.tables
          WHERE table_schema = 'public'
            AND table_name = $1
          LIMIT 1`,
        [migrationsTableName]
    );

    return result.rowCount > 0;
}

async function initializeDatabaseSchema() {
    const hasMigrations = await hasFormalMigrationsTable();

    if (hasMigrations) {
        console.log(`[DB] Formal migrations detected in public.${migrationsTableName}. Skipping legacy runtime DDL bootstrap.`);
        return;
    }

    const allowRuntimeFallback = process.env.ALLOW_RUNTIME_DDL_FALLBACK !== 'false';
    if (!allowRuntimeFallback) {
        throw new Error(
            `Formal migrations table public.${migrationsTableName} not found. Run migrations first or temporarily set ALLOW_RUNTIME_DDL_FALLBACK=true.`
        );
    }

    console.warn(
        `[DB] Formal migrations table public.${migrationsTableName} not found. Running deprecated runtime DDL fallback via ensureLegacyTables().`
    );
    await ensureLegacyTables();
    console.warn(
        `[DB] Runtime DDL fallback completed. Mark the baseline migration and disable ALLOW_RUNTIME_DDL_FALLBACK when the environment is aligned.`
    );
}

async function getComposeContainer(serviceName) {
    const projectName = process.env.PROJECT_NAME;
    const containers = await docker.listContainers({ all: true });
    const candidates = containers.filter(
        (container) => container.Labels?.['com.docker.compose.service'] === serviceName
    );

    const selected =
        candidates.find(
            (container) => !projectName || container.Labels?.['com.docker.compose.project'] === projectName
        ) || candidates[0];

    if (!selected) {
        const error = new Error(`Container for service "${serviceName}" not found`);
        error.statusCode = 404;
        throw error;
    }

    return docker.getContainer(selected.Id);
}

// === INPUT VALIDATION HELPERS ===
const VALID_CATEGORIES = ['company', 'menu', 'services', 'intents', 'flows', 'triggers', 'messages', 'ai'];
const VALID_KEY_PATTERN = /^[a-zA-Z0-9_\-\.]{1,100}$/;

function validateCategory(category) {
    return VALID_CATEGORIES.includes(category);
}

function validateKey(key) {
    return VALID_KEY_PATTERN.test(key);
}

function validateId(id) {
    return /^\d+$/.test(id);
}

function validateTableName(tableName) {
    return /^[a-z0-9_]{1,64}$/.test(tableName);
}

function quoteIdentifier(identifier) {
    if (!validateTableName(identifier)) {
        throw new Error(`Invalid database identifier: ${identifier}`);
    }
    return `"${identifier}"`;
}

function normalizePhoneDigits(value) {
    return String(value || '').replace(/\D/g, '');
}

function normalizeProfessionalContactInput(input = {}) {
    const trimmedPhone = typeof input.phone === 'string' ? input.phone.trim() : '';
    const phone = trimmedPhone || null;
    const whatsappDigits = normalizePhoneDigits(input.whatsapp_number || input.phone || '');

    if (whatsappDigits && (whatsappDigits.length < 10 || whatsappDigits.length > 15)) {
        const error = new Error('WhatsApp number must have between 10 and 15 digits.');
        error.statusCode = 400;
        throw error;
    }

    return {
        phone,
        whatsappNumber: whatsappDigits || null,
        notifyNewAppointments: input.notify_new_appointments !== false,
    };
}

function buildPhoneCandidates(value) {
    const digits = normalizePhoneDigits(value);
    if (!digits) return [];

    const candidates = new Set([digits]);
    if (digits.startsWith('55') && digits.length > 11) {
        candidates.add(digits.slice(2));
    }
    if (!digits.startsWith('55') && (digits.length === 10 || digits.length === 11)) {
        candidates.add(`55${digits}`);
    }

    const localDigits = digits.startsWith('55') ? digits.slice(2) : digits;
    if (localDigits.length === 10) {
        candidates.add(`${localDigits.slice(0, 2)}9${localDigits.slice(2)}`);
    }
    if (localDigits.length === 11 && localDigits[2] === '9') {
        candidates.add(`${localDigits.slice(0, 2)}${localDigits.slice(3)}`);
    }
    if (digits.startsWith('55')) {
        if (digits.length === 12) {
            candidates.add(`55${localDigits.slice(0, 2)}9${localDigits.slice(2)}`);
        }
        if (digits.length === 13 && digits[4] === '9') {
            candidates.add(`55${localDigits.slice(0, 2)}${localDigits.slice(3)}`);
        }
    }
    return Array.from(candidates);
}

async function findPhoneOwner(poolOrClient, phoneValue, { excludeProfessionalId = null, excludeCustomerPhoneId = null } = {}) {
    const candidates = buildPhoneCandidates(phoneValue);
    if (!candidates.length) return null;

    const professionalRes = await poolOrClient.query(
        `SELECT
            'professional' AS owner_type,
            p.id AS owner_id,
            p.name AS owner_name
         FROM professionals p
         WHERE regexp_replace(COALESCE(NULLIF(p.whatsapp_number, ''), NULLIF(p.phone, ''), ''), '\\D', '', 'g') = ANY($1::text[])
           AND ($2::text IS NULL OR p.id <> $2)
         LIMIT 1`,
        [candidates, excludeProfessionalId]
    );
    if (professionalRes.rowCount > 0) {
        return professionalRes.rows[0];
    }

    const customerRes = await poolOrClient.query(
        `SELECT
            'customer' AS owner_type,
            c.phone_id AS owner_id,
            c.name AS owner_name
         FROM customers c
         WHERE (
            regexp_replace(COALESCE(c.whatsapp, ''), '\\D', '', 'g') = ANY($1::text[])
            OR (
                c.phone_id LIKE '%@c.us'
                AND regexp_replace(c.phone_id, '\\D', '', 'g') = ANY($1::text[])
            )
         )
           AND ($2::text IS NULL OR c.phone_id <> $2)
         LIMIT 1`,
        [candidates, excludeCustomerPhoneId]
    );
    return customerRes.rows[0] || null;
}

async function assertPhoneAvailable(poolOrClient, phoneValue, options = {}) {
    const owner = await findPhoneOwner(poolOrClient, phoneValue, options);
    if (!owner) return true;

    const error = new Error('This WhatsApp/phone number is already linked to another record.');
    error.statusCode = 409;
    error.code = 'PHONE_ALREADY_IN_USE';
    error.owner = owner;
    throw error;
}

const NotificationService = require('./services/NotificationService');

async function recordSecurityEvent(req, eventInput) {
    try {
        const event = observability.serializeEvent({
            source: 'API',
            ...eventInput,
            metadata: {
                method: req.method,
                path: req.originalUrl || req.path,
                ip: req.ip,
                userAgent: req.get('user-agent'),
                companyId: req.tenant?.companyId || null,
                company_id: req.tenant?.companyId || null,
                externalCompanyId: req.tenant?.externalCompanyId || null,
                tenantSource: req.tenant?.source || null,
                isInternal: req.auth?.isInternal || false,
                internalScopes: req.auth?.scopes || [],
                authSource: req.auth?.source || null,
                userId: req.user?.id || null,
                user_id: req.user?.id || null,
                requestId: req.headers?.['x-request-id'] || req.id || null,
                ...eventInput.metadata,
            },
        });

        await securityEventStore.append(event);
        const companyId = req.tenant?.companyId || req.user?.company_id || event.metadata?.companyId || null;
        if (companyId) {
            NotificationService.broadcastToTenant(companyId, {
                type: 'SHADOWSEC_EVENT',
                data: event,
                timestamp: new Date(),
            });
        }
        return event;
    } catch (err) {
        console.error('[SHADOWSEC] Failed to record security event:', err.message);
        return null;
    }
}

function trackSecurityEvent(req, eventInput) {
    recordSecurityEvent(req, eventInput).catch((err) => {
        console.error('[SHADOWSEC] Failed to track security event:', err.message);
    });
}

function buildSettingsRouteLogger(req, source) {
    return (payload) => {
        logSettingsFallback({
            logger: console.warn,
            route: req.originalUrl || req.path,
            source,
        }, payload);
    };
}

async function getTenantSettings(req, options = {}) {
    const companyId = requireTenantCompanyId(req, options.res, options);
    if (!companyId) return null;

    return settingsService.loadAll({
        companyId,
        allowGlobalFallback: options.allowGlobalFallback !== false,
    });
}

async function invalidateBotSettingsCache(companyId, requestId = null) {
    const apiKey = process.env.INTERNAL_API_KEY || process.env.ADMIN_API_KEY;
    if (!apiKey) return;

    let targetUrl;
    let fallbackUsed = false;
    let resolvedInstance = null;

    try {
        resolvedInstance = await botDiscoveryService.resolveInstance(companyId, null, { enabledOnly: false });
        
        if (resolvedInstance) {
            if (!resolvedInstance.enabled) {
                console.error('[ROUTING FAILURE] Target bot instance is disabled', {
                    companyId,
                    botInstanceId: resolvedInstance.botInstanceId,
                    requestId,
                });
                return;
            }
            if (resolvedInstance.stale) {
                console.error('[ROUTING FAILURE] Target bot instance is stale', {
                    companyId,
                    botInstanceId: resolvedInstance.botInstanceId,
                    lastHeartbeatAt: resolvedInstance.lastHeartbeatAt,
                    requestId,
                });
                return;
            }
            if (!resolvedInstance.internalHost || !resolvedInstance.internalPort) {
                console.error('[ROUTING FAILURE] Target bot instance registry has invalid network config', {
                    companyId,
                    botInstanceId: resolvedInstance.botInstanceId,
                    internalHost: resolvedInstance.internalHost,
                    internalPort: resolvedInstance.internalPort,
                    requestId,
                });
                return;
            }
            targetUrl = `${resolvedInstance.internalBaseUrl}/internal/settings/cache/invalidate`;
            console.log('[ROUTING SUCCESS] Resolved bot instance route dynamically', {
                companyId,
                botInstanceId: resolvedInstance.botInstanceId,
                internalHost: resolvedInstance.internalHost,
                internalPort: resolvedInstance.internalPort,
                targetUrl,
                requestId,
            });
        } else {
            console.error('[ROUTING FAILURE] No tenant-aware bot instance is available for settings cache invalidation', {
                companyId,
                requestId,
            });
            return;
        }
    } catch (discoveryError) {
        console.error('[ROUTING FAILURE] Discovery error during settings invalidation resolution', {
            companyId,
            error: discoveryError.message,
            requestId,
        });
        return;
    }

    try {
        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'x-internal-api-key': apiKey,
                'x-company-id': companyId,
                'x-bot-instance-id': resolvedInstance ? resolvedInstance.botInstanceId : (process.env.BOT_INSTANCE_ID || 'bot-primary'),
            },
            body: JSON.stringify({ companyId }),
        });

        if (!response.ok) {
            console.warn('[SETTINGS CACHE] Bot cache invalidation returned non-OK status', {
                companyId,
                status: response.status,
                targetUrl,
                fallbackUsed,
                requestId,
            });
        }
    } catch (error) {
        console.warn('[SETTINGS CACHE] Failed to notify bot cache invalidation', {
            companyId,
            error: error.message,
            targetUrl,
            fallbackUsed,
            requestId,
        });
    }
}

function requireTenantCompanyId(req, res, options = {}) {
    return requireTenantContext(req, res, options);
}

function buildQualifiedTenantClause(companyId, qualifiedColumn, options = {}) {
    return buildTenantClause(companyId, {
        startIndex: options.startIndex || 1,
        qualifiedColumn,
        includeLegacyGlobal: options.includeLegacyGlobal === true,
    });
}

function broadcastNewAppointmentEvent(appointment) {
    if (!appointment?.id) return;
    const companyId = appointment.company_id || appointment.companyId || null;
    if (!companyId) {
        console.warn('[SSE] broadcastNewAppointmentEvent: missing company_id on appointment:', appointment.id);
        return;
    }

    NotificationService.broadcastToTenant(companyId, {
        type: 'NEW_APPOINTMENT',
        data: {
            id: appointment.id,
            company_id: companyId,
            cliente: appointment.customer_name || null,
            servico: appointment.service_name || null,
            data: appointment.appointment_date || null,
            hora: String(appointment.appointment_time || '').slice(0, 5) || null,
            profissional: appointment.professional_name || null,
            profissional_id: appointment.professional_id || null,
            valor: appointment.total_price ?? appointment.price ?? null,
            origem: appointment.origin || appointment.source || null,
            source: appointment.source || null,
        },
        timestamp: new Date(),
    });
}

// === MIDDLEWARE DE SEGURANÇA ===
const authMiddleware = createTenantAuthMiddleware({
    jwtSecret: JWT_SECRET,
    env: process.env,
    publicPaths: ['/health'],
    onSecurityEvent: trackSecurityEvent,
});

// === ROTAS PÚBLICAS (SEM AUTH) ===
app.get('/api/public/platform-entry', (req, res) => {
    res.json({
        product: {
            name: 'Nexus',
            headline: 'AI-Powered WhatsApp Business Automation Platform',
            phase: '8.5',
        },
        onboarding: {
            signupEnabled: true,
            provisioningMode: 'manual_review',
            automationEnabled: false,
            registrationStates: ['pending_activation', 'approved', 'rejected'],
        },
        validationLab: {
            tenantTargets: ['tenant-a', 'tenant-b', 'tenant-c'],
            observationMode: 'controlled',
        },
    });
});

app.post('/api/public/signup', validateBody(companyRegistrationRequestSchema), async (req, res) => {
    const {
        companyName,
        contactName,
        contactEmail,
        contactPhone,
        whatsappNumber,
        requestedPlan,
        notes,
    } = req.body;

    const companySlug = slugifyRegistrationCompanyName(companyName);
    if (!companySlug) {
        return res.status(400).json({
            error: 'Não foi possível gerar um identificador válido para a empresa.',
            code: 'INVALID_COMPANY_SLUG',
        });
    }

    try {
        const duplicate = await pool.query(
            `SELECT *
               FROM company_registration_requests
              WHERE status IN ('pending_activation', 'approved')
                AND (
                  lower(contact_email) = lower($1)
                  OR company_slug = $2
                )
              ORDER BY created_at DESC
              LIMIT 1`,
            [contactEmail, companySlug]
        );

        if (duplicate.rowCount > 0) {
            const existing = normalizeRegistrationRequest(duplicate.rows[0]);
            return res.status(409).json({
                error: 'Já existe uma solicitação ativa para este e-mail ou identificador de empresa.',
                code: 'REGISTRATION_REQUEST_ALREADY_EXISTS',
                request: existing,
            });
        }

        const requestId = crypto.randomUUID();
        const metadata = {
            source: 'public_signup',
            entryLayer: 'phase_8_5',
            requestedAt: new Date().toISOString(),
        };

        const insertRes = await pool.query(
            `INSERT INTO company_registration_requests (
                id,
                company_name,
                company_slug,
                contact_name,
                contact_email,
                contact_phone,
                whatsapp_number,
                requested_plan,
                status,
                notes,
                metadata
            ) VALUES (
                $1, $2, $3, $4, $5, $6, $7, $8, 'pending_activation', $9, $10::jsonb
            )
            RETURNING *`,
            [
                requestId,
                companyName,
                companySlug,
                contactName,
                contactEmail,
                contactPhone || null,
                whatsappNumber || null,
                requestedPlan || 'manual_review',
                notes || null,
                JSON.stringify(metadata),
            ]
        );

        return res.status(201).json({
            success: true,
            request: normalizeRegistrationRequest(insertRes.rows[0]),
            nextStep: 'Solicitação registrada com status pending_activation. O provisionamento continua manual nesta fase.',
        });
    } catch (err) {
        if (err.code === '23505') {
            return res.status(409).json({
                error: 'Já existe uma solicitação ativa com este e-mail ou empresa.',
                code: 'REGISTRATION_REQUEST_ALREADY_EXISTS',
            });
        }

        console.error('[PUBLIC SIGNUP] Failed to create registration request:', err.message);
        return res.status(500).json({ error: 'Erro interno ao criar solicitação de cadastro.' });
    }
});

app.post('/api/auth/login', validateBody(authLoginSchema), async (req, res) => {
    const { login, password } = req.body;

    try {
        // Busca por e-mail ou nome (apenas Superadmins e Managers podem logar)
        const result = await pool.query(
            'SELECT * FROM users WHERE (email = $1 OR name = $1) AND active = true AND role != $2',
            [login, 'professional']
        );

        if (result.rowCount === 0) {
            await recordSecurityEvent(req, {
                type: 'LOGIN_FAILED',
                severity: 'high',
                metadata: {
                    code: 'INVALID_CREDENTIALS',
                    login,
                    reason: 'User not found or not allowed',
                },
            });
            return res.status(401).json({ error: 'Usuário não encontrado ou sem permissão de acesso.' });
        }

        const user = result.rows[0];
        const isMatch = await bcrypt.compare(password, user.password_hash);
        
        if (!isMatch) {
            await recordSecurityEvent(req, {
                type: 'LOGIN_FAILED',
                severity: 'high',
                metadata: {
                    code: 'INVALID_CREDENTIALS',
                    login,
                    userId: user.id,
                    reason: 'Invalid password',
                },
            });
            return res.status(401).json({ error: 'Senha incorreta.' });
        }

        if (!user.company_id) {
            await recordSecurityEvent(req, {
                type: 'LOGIN_CONFLICT',
                severity: 'high',
                metadata: {
                    code: 'USER_WITHOUT_COMPANY_ID',
                    login,
                    userId: user.id,
                },
            });
            return res.status(409).json({
                error: 'Usuário sem company_id. Vincule a empresa antes de concluir o login.',
                code: 'USER_WITHOUT_COMPANY_ID',
            });
        }

        const tokenPayload = buildDashboardTokenPayload(user);
        const token = jwt.sign(tokenPayload, JWT_SECRET, { expiresIn: '8h' });

        res.json({
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                company_id: user.company_id,
            },
            tenant: {
                companyId: user.company_id,
                source: 'jwt',
                isInternal: false,
                scopes: [],
            },
            expiresIn: '8h',
        });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Erro interno ao realizar login.' });
    }
});

app.use(authMiddleware);

// === ROTAS PROTEGIDAS (COM AUTH) ===
app.get('/api/auth/me', (req, res) => {
    // Retorna os dados do usuário extraídos do token pelo middleware
    res.json({ ...req.user, tenant: req.tenant });
});

function ensureAdminAccess(req, res) {
    try {
        assertAdminRole(req.user);
        return true;
    } catch (error) {
        return res.status(error.statusCode || 403).json({
            error: error.message,
            code: error.code || 'ADMIN_REQUIRED',
        });
    }
}

app.get('/api/admin/registration-requests', async (req, res) => {
    if (!ensureAdminAccess(req, res)) return;

    try {
        const requests = await listRegistrationRequests(pool);
        return res.json({ requests });
    } catch (err) {
        console.error('[ADMIN REGISTRATION REQUESTS] Failed to list requests:', err.message);
        return res.status(500).json({ error: 'Erro interno ao listar solicitações.' });
    }
});

app.post(
    '/api/admin/registration-requests/:id/approve',
    validateParams(uuidParamSchema),
    validateBody(registrationApprovalSchema),
    async (req, res) => {
        if (!ensureAdminAccess(req, res)) return;

        try {
            const result = await approveRegistrationRequest(pool, req.params.id, req.user, req.body);
            return res.json({
                success: true,
                request: result.request,
                company: result.company,
                user: result.user,
                temporaryPassword: result.temporaryPassword,
                generatedPassword: result.generatedPassword,
            });
        } catch (err) {
            if (err.statusCode) {
                return res.status(err.statusCode).json({
                    error: err.message,
                    code: err.code,
                    request: err.request || null,
                    company: err.company || null,
                    existingUser: err.existingUser || null,
                });
            }

            console.error('[ADMIN REGISTRATION REQUESTS] Failed to approve request:', err.message);
            return res.status(500).json({ error: 'Erro interno ao aprovar solicitação.' });
        }
    }
);

app.post(
    '/api/admin/registration-requests/:id/reject',
    validateParams(uuidParamSchema),
    validateBody(registrationRejectionSchema),
    async (req, res) => {
        if (!ensureAdminAccess(req, res)) return;

        try {
            const result = await rejectRegistrationRequest(pool, req.params.id, req.user, req.body);
            return res.json({
                success: true,
                request: result.request,
            });
        } catch (err) {
            if (err.statusCode) {
                return res.status(err.statusCode).json({
                    error: err.message,
                    code: err.code,
                    request: err.request || null,
                });
            }

            console.error('[ADMIN REGISTRATION REQUESTS] Failed to reject request:', err.message);
            return res.status(500).json({ error: 'Erro interno ao rejeitar solicitação.' });
        }
    }
);

// === ROTAS DE EVENTOS EM TEMPO REAL (SSE) ===
// Endpoint para o Frontend ouvir eventos
app.get('/api/events/stream', (req, res) => {
    const companyId = req.tenant?.companyId || req.user?.company_id || req.user?.companyId;
    if (!companyId) {
        return res.status(403).json({ error: 'Tenant context is required for SSE connection' });
    }
    NotificationService.addClient(req, res);
});

// Endpoint INTERNO para o Bot notificar o Dashboard
app.post('/api/internal/notify', validateBody(internalNotifySchema), async (req, res) => {
    if (!requireInternalScope(req, res, 'internal.notify')) return;
    const { type, data } = req.body;
    if (!type) return res.status(400).json({ error: 'Type is required' });

    const companyId = req.tenant?.companyId || data?.companyId || data?.company_id || null;
    if (!companyId) {
        return res.status(400).json({ error: 'Tenant company_id is required for notification' });
    }

    if (type === 'SHADOWSEC_EVENT') {
        try {
            const event = observability.serializeEvent(data);
            await securityEventStore.append(event);
            NotificationService.broadcastToTenant(companyId, { type, data: event, timestamp: new Date() });
            return res.json({ success: true, eventId: event.id });
        } catch (err) {
            console.error('[SHADOWSEC] Failed to persist event:', err.message);
            return res.status(500).json({ error: 'Failed to persist security event' });
        }
    }
    
    NotificationService.broadcastToTenant(companyId, { type, data, timestamp: new Date() });
    res.json({ success: true });
});

app.post('/api/internal/professionals/authenticate', async (req, res) => {
    if (!requireInternalScope(req, res, 'internal.professionals.authenticate')) return;
    const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required to authenticate professionals.',
        code: 'PROFESSIONAL_AUTH_TENANT_REQUIRED',
    });
    if (!companyId) return;

    if (!phone || !password) {
        return res.status(400).json({ error: 'phone_and_password_required' });
    }

    try {
        const candidates = buildPhoneCandidates(phone);
        if (!candidates.length) {
            return res.status(400).json({ error: 'invalid_phone' });
        }

        const result = await pool.query(
            `SELECT
                p.id AS professional_id,
                p.name AS professional_name,
                p.role AS professional_role,
                p.whatsapp_number,
                p.phone,
                p.company_id AS professional_company_id,
                p.active AS professional_active,
                u.id AS user_id,
                u.name AS user_name,
                u.role AS user_role,
                u.company_id AS user_company_id,
                u.password_hash,
                u.active AS user_active
             FROM professionals p
             INNER JOIN users u ON u.professional_id = p.id
             WHERE p.active = true
               AND u.active = true
               AND u.role = 'professional'
               AND p.company_id = $2
               AND u.company_id = $2
               AND regexp_replace(COALESCE(NULLIF(p.whatsapp_number, ''), NULLIF(p.phone, ''), ''), '\\D', '', 'g') = ANY($1::text[])
             ORDER BY p.updated_at DESC NULLS LAST, p.created_at DESC NULLS LAST
             LIMIT 1`,
            [candidates, companyId]
        );

        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'professional_not_found' });
        }

        const professional = result.rows[0];
        const passwordMatches = professional.password_hash
            ? await bcrypt.compare(password, professional.password_hash)
            : false;

        if (!passwordMatches) {
            return res.status(401).json({ error: 'invalid_password' });
        }

        return res.json({
            ok: true,
            professional_id: professional.professional_id,
            professional_name: professional.professional_name,
            professional_role: professional.professional_role,
            user_id: professional.user_id,
            user_name: professional.user_name,
            whatsapp_number: professional.whatsapp_number,
            phone: professional.phone,
            company_id: professional.user_company_id || professional.professional_company_id || null,
        });
    } catch (err) {
        console.error('[API] Failed to authenticate professional via internal endpoint', err.message);
        return res.status(500).json({ error: 'failed_to_authenticate_professional' });
    }
});

app.get('/api/internal/professionals/:professionalId/finance-summary', async (req, res) => {
    if (!requireInternalScope(req, res, 'internal.professionals.finance.read')) return;
    const professionalId = typeof req.params?.professionalId === 'string' ? req.params.professionalId.trim() : '';
    const startDate = typeof req.query?.startDate === 'string' ? req.query.startDate.trim() : '';
    const endDate = typeof req.query?.endDate === 'string' ? req.query.endDate.trim() : '';
    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required for finance summary.',
        code: 'FINANCE_SUMMARY_TENANT_REQUIRED',
    });
    if (!companyId) return;

    if (!professionalId || !startDate || !endDate) {
        return res.status(400).json({ error: 'professional_id_and_period_required' });
    }

    try {
        const finance = await getProfessionalFinanceSnapshot(pool, {
            professionalId,
            startDate,
            endDate,
            companyId,
        });

        return res.json({
            professional_id: professionalId,
            start_date: startDate,
            end_date: endDate,
            company_id: companyId,
            ...finance,
        });
    } catch (err) {
        console.error('[API] Failed to fetch professional finance summary', err.message);
        return res.status(500).json({ error: 'failed_to_fetch_professional_finance_summary' });
    }
});

// === SHADOWSEC SECURITY OBSERVABILITY ===
async function getSecurityEvents(req, res) {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;
        const events = await securityEventStore.list({ limit: req.query.limit, companyId });
        res.json(events);
    } catch (err) {
        console.error('[SHADOWSEC] Failed to fetch events:', err.message);
        res.status(500).json({ error: 'Failed to fetch security events' });
    }
}

async function getSecuritySummary(req, res) {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;
        const summary = await securityEventStore.summary({ companyId });
        res.json(summary);
    } catch (err) {
        console.error('[SHADOWSEC] Failed to fetch summary:', err.message);
        res.status(500).json({ error: 'Failed to fetch security summary' });
    }
}

async function getSecurityIncidents(req, res) {
    try {
        const result = await pool.query(
            `SELECT id, title, severity, status, created_at, updated_at
             FROM security_incidents
             ORDER BY updated_at DESC
             LIMIT 100`
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[SHADOWSEC] Failed to fetch incidents:', err.message);
        res.status(500).json({ error: 'Failed to fetch security incidents' });
    }
}

function getSecurityModules(req, res) {
    res.json([
        { name: 'PromptGuard', status: 'online' },
        { name: 'JWT Layer', status: 'online' },
        { name: 'Policies', status: 'online' },
        { name: 'Validation', status: 'online' },
        { name: 'Encryption', status: process.env.SESSION_ENCRYPTION_KEY ? 'online' : 'degraded' },
        { name: 'Event Store', status: 'online' },
    ]);
}

async function getSecurityHealth(req, res) {
    try {
        await pool.query('SELECT 1 FROM security_events LIMIT 1');
        res.json({
            status: 'online',
            eventStore: 'online',
            timestamp: new Date().toISOString(),
        });
    } catch (err) {
        res.status(503).json({
            status: 'degraded',
            eventStore: 'offline',
            error: err.message,
            timestamp: new Date().toISOString(),
        });
    }
}

app.get(['/api/security/events', '/api/shadowsec/events'], getSecurityEvents);
app.get(['/api/security/summary', '/api/shadowsec/summary'], getSecuritySummary);
app.get(['/api/security/incidents', '/api/shadowsec/incidents'], getSecurityIncidents);
app.get(['/api/security/modules', '/api/shadowsec/modules'], getSecurityModules);
app.get(['/api/security/health', '/api/shadowsec/health'], getSecurityHealth);

// === ROUTES FOR LEADS (COM FILTROS E PAGINAÇÃO) ===
app.get('/api/leads', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list leads.',
            code: 'LEADS_TENANT_REQUIRED',
        });
        if (!companyId) return;
        const { name, startDate, endDate } = req.query;
        const page = Math.max(1, parseInt(req.query.page) || 1);
        let limit = req.query.limit === 'all' ? 1000 : Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
        const offset = (page - 1) * limit;

        let query = 'WHERE l.oculto = false AND l.company_id = $1';
        const params = [companyId];

        if (name) {
            params.push(`%${name}%`);
            query += ` AND l.nome ILIKE $${params.length}`;
        }

        if (startDate && endDate) {
            params.push(`${startDate} 00:00:00`);
            query += ` AND l.salvo_em >= $${params.length}`;
            params.push(`${endDate} 23:59:59`);
            query += ` AND l.salvo_em <= $${params.length}`;
        }

        // Busca total para paginação com filtros aplicados
        const countResult = await pool.query(`SELECT COUNT(*) FROM leads l ${query}`, params);
        const total = parseInt(countResult.rows[0].count);

        // Busca paginada com JOIN para obter os pedidos (requests) de cada lead
        const mainQuery = `
            SELECT 
                l.*, 
                COALESCE(jsonb_agg(
                    jsonb_build_object(
                        'id', r.id, 
                        'tipo_fluxo', r.tipo_fluxo, 
                        'protocolo', r.protocolo, 
                        'detalhes', r.detalhes, 
                        'historico_resumo', r.historico_resumo,
                        'criado_em', r.criado_em,
                        'status', r.status
                    ) ORDER BY r.criado_em DESC
                ) FILTER (WHERE r.id IS NOT NULL), '[]') as requests
            FROM leads l
            LEFT JOIN requests r ON l.id = r.lead_id AND r.company_id = l.company_id
            ${query}
            GROUP BY l.id
            ORDER BY l.salvo_em DESC 
            LIMIT $${params.length + 1} OFFSET $${params.length + 2}
        `;

        const result = await pool.query(mainQuery, [...params, limit, offset]);

        res.json({
            data: result.rows,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            }
        });
    } catch (err) {
        console.error('[DATABASE ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch leads' });
    }
});

app.patch('/api/leads/:id/hide', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to hide leads.',
            code: 'LEAD_HIDE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        await pool.query('UPDATE leads SET oculto = true WHERE id = $1 AND company_id = $2', [req.params.id, companyId]);
        res.json({ success: true, message: 'Lead hidden' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to hide lead' });
    }
});

// === ROUTES FOR APPOINTMENTS ===
app.get('/api/appointments', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list appointments.',
            code: 'APPOINTMENTS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const { status, professional_id, startDate, endDate } = req.query;
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
        const offset = (page - 1) * limit;

        let query = 'WHERE a.company_id = $1';
        const params = [companyId];

        if (status) {
            params.push(status);
            query += ` AND a.status = $${params.length}`;
        }

        if (professional_id) {
            params.push(professional_id);
            query += ` AND a.professional_id = $${params.length}`;
        }

        if (startDate && endDate) {
            params.push(startDate);
            query += ` AND a.appointment_date >= $${params.length}`;
            params.push(endDate);
            query += ` AND a.appointment_date <= $${params.length}`;
        }

        const countQuery = `SELECT COUNT(*) FROM appointments a ${query}`;
        const countResult = await pool.query(countQuery, params);
        const total = parseInt(countResult.rows[0].count);

        const mainQuery = `
            ${appointmentWithFinancialsSelect}
            ${query}
            ORDER BY a.appointment_date DESC, a.appointment_time DESC
            LIMIT $${params.length + 1} OFFSET $${params.length + 2}
        `;

        const result = await pool.query(mainQuery, [...params, limit, offset]);

        res.json({
            data: result.rows,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit),
            }
        });
    } catch (err) {
        console.error('[DATABASE ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch appointments' });
    }
});

app.get('/api/appointments/:id', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to read appointments.',
            code: 'APPOINTMENT_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const appointment = await fetchAppointmentWithFinancials(pool, req.params.id, { companyId });
        if (!appointment) {
            return res.status(404).json({ error: 'Appointment not found' });
        }

        return res.json(appointment);
    } catch (err) {
        console.error('[DATABASE ERROR]', err.message);
        return res.status(500).json({ error: 'Failed to fetch appointment' });
    }
});

app.get('/api/appointments/:id/receipt', createGetAppointmentReceiptHandler({
    enqueueJob: (args) => enqueueDocumentExportJob({
        ...args,
        queue: getDocumentExportQueue(process.env),
        env: process.env,
        logger: console,
    }),
    shouldEnqueue: ({ req }) => req.query?.async === 'true' || String(process.env.ASYNC_DOCUMENT_EXPORT_ENABLED || 'false').toLowerCase() === 'true',
}));
app.get('/api/reports/daily/pdf', createGetDailyReportPdfHandler({
    enqueueJob: (args) => enqueueDocumentExportJob({
        ...args,
        queue: getDocumentExportQueue(process.env),
        env: process.env,
        logger: console,
    }),
    shouldEnqueue: ({ req }) => req.query?.async === 'true' || String(process.env.ASYNC_DOCUMENT_EXPORT_ENABLED || 'false').toLowerCase() === 'true',
}));
app.get('/api/reports/daily', createGetDailyReportHandler());
app.post('/api/reports/daily/send', createSendDailyReportHandler({
    enqueueJob: (args) => enqueueDailyReportEmailJob({
        ...args,
        queue: getDailyReportEmailQueue(process.env),
        env: process.env,
        logger: console,
    }),
    shouldEnqueue: () => String(process.env.ASYNC_DAILY_REPORT_EMAIL_ENABLED || 'true').toLowerCase() !== 'false',
}));

app.patch('/api/appointments/:id/status', validateBody(appointmentStatusSchema), async (req, res) => {
    const { id } = req.params;
    const { status } = req.body;
    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required to update appointment status.',
        code: 'APPOINTMENT_STATUS_TENANT_REQUIRED',
    });
    if (!companyId) return;

    const VALID_STATUSES = ['scheduled', 'confirmed', 'cancelled', 'completed', 'no_show', 'waiting', 'calling', 'in_progress'];
    if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({ error: 'Invalid status' });
    }

    if (status !== 'completed') {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const appointmentRes = await client.query(
                'SELECT 1 FROM appointments WHERE id = $1 AND company_id = $2 FOR UPDATE',
                [id, companyId]
            );
            if (appointmentRes.rowCount === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Appointment not found' });
            }

            // Exclui lançamentos financeiros de comissão se sair de completed (evita registros órfãos)
            await client.query('DELETE FROM appointment_financial_items WHERE appointment_id = $1', [id]);

            // Atualiza carimbos de tempo conforme o status operacional
            let query = 'UPDATE appointments SET status = $1, updated_at = CURRENT_TIMESTAMP';

            if (status === 'waiting') {
                query += `, arrived_at = CURRENT_TIMESTAMP`;
            } else if (status === 'in_progress') {
                query += `, started_at = CURRENT_TIMESTAMP`;
            } else if (status === 'cancelled' || status === 'no_show') {
                query += `, finished_at = CURRENT_TIMESTAMP`;
            }

            query += ' WHERE id = $2 AND company_id = $3 RETURNING *';

            const result = await client.query(query, [status, id, companyId]);

            if (result.rowCount === 0) {
                await client.query('ROLLBACK');
                return res.status(404).json({ error: 'Appointment not found' });
            }

            await client.query('COMMIT');
            const appointment = await fetchAppointmentWithFinancials(pool, id, { companyId });

            const metricsInvalidationService = require('./services/metricsInvalidationService');
            await metricsInvalidationService.invalidateMetrics(pool, {
                companyId,
                date: appointment.appointment_date,
                requestId: req.requestId || req.headers?.['x-request-id'] || null,
            }).catch((err) => {
                console.error('[METRICS_INVALIDATION] Failed to invalidate status change:', err.message);
            });

            return res.json(appointment);
        } catch (err) {
            await client.query('ROLLBACK');
            console.error('[DATABASE ERROR]', err.message);
            return res.status(500).json({ error: 'Failed to update appointment status' });
        } finally {
            client.release();
        }
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const existsRes = await client.query(
            'SELECT 1 FROM appointments WHERE id = $1 AND company_id = $2 FOR UPDATE',
            [id, companyId]
        );
        if (existsRes.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Appointment not found' });
        }

        const { appointment, financials } = await completeAppointment(client, id, companyId);
        await client.query('COMMIT');

        const metricsInvalidationService = require('./services/metricsInvalidationService');
        await metricsInvalidationService.invalidateMetrics(pool, {
            companyId,
            date: appointment.appointment_date,
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
        }).catch((err) => {
            console.error('[METRICS_INVALIDATION] Failed to invalidate completion:', err.message);
        });

        console.info('[FINANCE] Appointment completed', id, 'gross_total=', financials.total_gross_amount);
        return res.json(appointment);
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === 'APPOINTMENT_NOT_FOUND') {
            return res.status(404).json({ error: 'Appointment not found' });
        }
        console.error('[DATABASE ERROR]', err.message);
        return res.status(500).json({ error: 'Failed to complete appointment' });
    } finally {
        client.release();
    }
});

app.patch('/api/appointments/:id', validateBody(appointmentRescheduleSchema), async (req, res) => {
    const { id } = req.params;
    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required to reschedule appointments.',
        code: 'APPOINTMENT_RESCHEDULE_TENANT_REQUIRED',
    });
    if (!companyId) return;
    const {
        appointment_date,
        appointment_time,
        end_time,
        duration_min,
        professional_id,
    } = req.body || {};

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        const existingRes = await client.query(
            'SELECT * FROM appointments WHERE id = $1 AND company_id = $2 FOR UPDATE',
            [id, companyId]
        );
        if (existingRes.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Appointment not found' });
        }

        const existing = existingRes.rows[0];
        let nextProfessionalId = professional_id === undefined ? existing.professional_id : professional_id;
        let nextProfessionalName = existing.professional_name;

        if (professional_id !== undefined) {
            if (!professional_id) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'professional_id cannot be empty for reschedule updates' });
            }

            const professionalRes = await client.query(
                'SELECT id, name FROM professionals WHERE id = $1 AND active = true AND company_id = $2',
                [professional_id, companyId]
            );
            if (professionalRes.rowCount === 0) {
                await client.query('ROLLBACK');
                return res.status(400).json({ error: 'Professional not found or inactive' });
            }

            nextProfessionalId = professionalRes.rows[0].id;
            nextProfessionalName = professionalRes.rows[0].name;
        }

        const nextDate = appointment_date || existing.appointment_date;
        const nextTime = appointment_time || existing.appointment_time;
        const nextDuration = duration_min || existing.duration_min;
        let nextEndTime = end_time || existing.end_time;

        if (!end_time && (appointment_time || duration_min)) {
            const [hours, minutes] = String(nextTime).slice(0, 5).split(':').map(Number);
            const totalMinutes = hours * 60 + minutes + Number(nextDuration || 0);
            const endHours = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
            const endMinutes = String(totalMinutes % 60).padStart(2, '0');
            nextEndTime = `${endHours}:${endMinutes}:00`;
        }

        const result = await client.query(
            `UPDATE appointments
             SET appointment_date = $1,
                 appointment_time = $2,
                 end_time = $3,
                 duration_min = $4,
                 professional_id = $5,
                 professional_name = $6,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $7 AND company_id = $8
             RETURNING *`,
            [nextDate, nextTime, nextEndTime, nextDuration, nextProfessionalId, nextProfessionalName, id, companyId]
        );

        await client.query('COMMIT');

        const updatedAppointment = result.rows[0];

        const metricsInvalidationService = require('./services/metricsInvalidationService');
        await metricsInvalidationService.invalidateMetrics(pool, {
            companyId,
            date: existing.appointment_date,
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
        }).catch((err) => {
            console.error('[METRICS_INVALIDATION] Failed to invalidate old date after reschedule:', err.message);
        });

        if (String(existing.appointment_date) !== String(updatedAppointment.appointment_date)) {
            await metricsInvalidationService.invalidateMetrics(pool, {
                companyId,
                date: updatedAppointment.appointment_date,
                requestId: req.requestId || req.headers?.['x-request-id'] || null,
            }).catch((err) => {
                console.error('[METRICS_INVALIDATION] Failed to invalidate new date after reschedule:', err.message);
            });
        }

        const changedSchedule =
            String(existing.appointment_date) !== String(updatedAppointment.appointment_date) ||
            String(existing.appointment_time) !== String(updatedAppointment.appointment_time) ||
            String(existing.professional_id || '') !== String(updatedAppointment.professional_id || '');

        if (changedSchedule) {
            professionalAppointmentNotificationService.enqueueRescheduledAppointmentNotification(updatedAppointment, {
                requestId: req.requestId || req.headers?.['x-request-id'] || null,
                requestedBy: 'api',
            }).catch((notifyErr) => {
                console.error('[NOTIFY] Failed after appointment reschedule:', notifyErr.message);
            });
        }

        return res.json(updatedAppointment);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[API] Failed to update appointment', err.message);
        return res.status(500).json({ error: 'Failed to update appointment' });
    } finally {
        client.release();
    }
});

app.post('/api/appointments/:id/items', validateBody(appointmentItemSchema), async (req, res) => {
    const { id } = req.params;
    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required to add appointment items.',
        code: 'APPOINTMENT_ITEM_TENANT_REQUIRED',
    });
    if (!companyId) return;
    const client = await pool.connect();

    try {
        await client.query('BEGIN');
        const appointmentRes = await client.query(
            'SELECT 1 FROM appointments WHERE id = $1 AND company_id = $2 FOR UPDATE',
            [id, companyId]
        );
        if (appointmentRes.rowCount === 0) {
            await client.query('ROLLBACK');
            return res.status(404).json({ error: 'Appointment not found' });
        }

        const updatedAppointment = await addAppointmentItem(client, id, req.body, companyId);
        await client.query('COMMIT');

        const metricsInvalidationService = require('./services/metricsInvalidationService');
        await metricsInvalidationService.invalidateMetrics(pool, {
            companyId,
            date: updatedAppointment.appointment_date,
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
        }).catch((err) => {
            console.error('[METRICS_INVALIDATION] Failed after adding items:', err.message);
        });

        console.info('[FINANCE] Added financial item for appointment', id);
        return res.json(updatedAppointment);
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === 'APPOINTMENT_NOT_FOUND') {
            return res.status(404).json({ error: 'Appointment not found' });
        }
        console.error('[DATABASE ERROR]', err.message);
        return res.status(500).json({ error: 'Failed to add item to ticket' });
    } finally {
        client.release();
    }
});

app.get('/api/finance/stats', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to fetch finance stats.',
            code: 'FINANCE_STATS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const stats = await financeStatsService.getFinanceStats(pool, {
            ...req.query,
            companyId,
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
        });
        res.json(stats);
    } catch (err) {
        console.error('[DATABASE ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch financial stats' });
    }
});

// === ROUTES FOR USERS (AUTH) ===
app.get('/api/users', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list users.',
            code: 'USERS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query(
            'SELECT id, name, email, role, active, company_id, professional_id, cargo, created_at FROM users WHERE company_id = $1 ORDER BY name ASC',
            [companyId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch users' });
    }
});

app.post('/api/users', validateBody(userCreateSchema), async (req, res) => {
    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required to create users.',
        code: 'USER_CREATE_TENANT_REQUIRED',
    });
    if (!companyId) return;

    const { name, email, password, role, professional_id, cargo } = req.body;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        // Todo novo usuário, inclusive profissional, precisa de senha explícita.
        const password_hash = await bcrypt.hash(password, 10);

        let final_professional_id = professional_id || null;
        let final_company_id = companyId;

        // Se não for profissional, não deve ter professional_id vinculado
        if (role !== 'professional') {
            final_professional_id = null;
        }

        // Se for profissional e tiver cargo, mas não tiver ID de profissional vinculado, cria um novo
        if (role === 'professional' && cargo && !final_professional_id) {
            const slug = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, '_');
            const checkProf = await client.query('SELECT id FROM professionals WHERE id = $1 AND company_id = $2', [slug, final_company_id]);
            final_professional_id = checkProf.rowCount > 0 ? `${slug}_${Date.now()}` : slug;

            await client.query(
                `INSERT INTO professionals (id, name, role, active, company_id, specialties, working_hours) 
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [final_professional_id, name, cargo, true, final_company_id, '[]', JSON.stringify({
                    seg: ["09:00-12:00", "13:00-19:00"], ter: ["09:00-12:00", "13:00-19:00"],
                    qua: ["09:00-12:00", "13:00-19:00"], qui: ["09:00-12:00", "13:00-19:00"],
                    sex: ["09:00-12:00", "13:00-20:00"], sab: ["09:00-12:00", "13:00-18:00"], dom: []
                })]
            );
        }

        const result = await client.query(
            'INSERT INTO users (name, email, password_hash, role, company_id, professional_id, cargo) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, email, role, cargo',
            [name, email || null, password_hash, role || 'manager', final_company_id, final_professional_id, cargo]
        );

        await client.query('COMMIT');
        res.status(201).json(result.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        if (err.code === '23505') return res.status(400).json({ error: 'Email already exists' });
        console.error(err);
        res.status(500).json({ error: 'Failed to create user' });
    } finally {
        client.release();
    }
});

// Create appointment from frontend (supports professional_preference: 'any')
app.post('/api/appointments', async (req, res) => {
    const payload = req.body || {};
    if (req.auth?.isInternal && !requireInternalScope(req, res, 'appointments.write')) return;

    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required to create appointments.',
        code: 'APPOINTMENT_CREATE_TENANT_REQUIRED',
    });
    if (!companyId) return;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        let {
            phone_id, customer_name, customer_phone, customer_email,
            service_id, service_name, professional_id, professional_name,
            appointment_date, appointment_time, end_time, duration_min,
            source = 'web', notes = {}, price, items, total_price, professional_preference
        } = payload;

        // Normalize optional fields
        price = price || 0;
        items = items || [];
        total_price = total_price || price;

        // If preference set to any or professional_id is falsy, select next professional from queue
        if (!professional_id && professional_preference === 'any') {
            const { selectNextProfessional } = require('./services/queueService');
            const chosen = await selectNextProfessional(client, companyId, appointment_date);
            if (chosen) {
                professional_id = chosen.id;
                professional_name = chosen.name;
            }
        }

        const pref = professional_preference || (professional_id ? 'explicit' : 'any');
        const orig = payload.origin || source || 'web';

        const insertRes = await client.query(
            `INSERT INTO appointments (
                phone_id, customer_name, customer_phone, customer_email,
                service_id, service_name, professional_id, professional_name,
                appointment_date, appointment_time, end_time, duration_min, source, notes,
                price, items, total_price, origin, professional_preference, company_id, created_at, updated_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING *`,
            [phone_id, customer_name, customer_phone, customer_email, service_id, service_name, professional_id, professional_name, appointment_date, appointment_time, end_time, duration_min, source, JSON.stringify(notes || {}), price, JSON.stringify(items || []), total_price, orig, pref, companyId]
        );

        await client.query('COMMIT');
        broadcastNewAppointmentEvent(insertRes.rows[0]);

        const metricsInvalidationService = require('./services/metricsInvalidationService');
        await metricsInvalidationService.invalidateMetrics(pool, {
            companyId: insertRes.rows[0].company_id,
            date: insertRes.rows[0].appointment_date,
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
        }).catch((err) => {
            console.error('[METRICS_INVALIDATION] Failed after appointment creation:', err.message);
        });

        professionalAppointmentNotificationService.enqueueNewAppointmentNotification(insertRes.rows[0], {
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
            requestedBy: 'api',
        }).catch((notifyErr) => {
            console.error('[NOTIFY] Failed after appointment creation:', notifyErr.message);
        });
        return res.status(201).json(insertRes.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[API] Failed to create appointment', err.message);
        return res.status(500).json({ error: 'Failed to create appointment' });
    } finally {
        client.release();
    }
});

function getSaoPauloToday() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Sao_Paulo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date());
}

function isValidDateParam(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// GET active/today's queue ordered chronologically
app.get('/api/attendance-queue/today', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to read the attendance queue.',
            code: 'ATTENDANCE_QUEUE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const requestedDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
        if (requestedDate && !isValidDateParam(requestedDate)) {
            return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD.' });
        }

        const targetDate = requestedDate || getSaoPauloToday();
        const result = await pool.query(
            `SELECT a.*, p.name as professional_name 
             FROM appointments a 
             LEFT JOIN professionals p ON a.professional_id = p.id
             WHERE a.company_id = $1
               AND a.appointment_date = $2
               AND a.status IN ('scheduled', 'confirmed', 'waiting', 'calling', 'in_progress')
             ORDER BY a.appointment_time ASC`,
            [companyId, targetDate]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[API] Failed to fetch today queue', err.message);
        res.status(500).json({ error: 'Failed to fetch today queue' });
    }
});

// POST walk-in customer into operational queue
app.post('/api/attendance-queue/walk-in', async (req, res) => {
    const payload = req.body || {};
    const companyId = requireTenantCompanyId(req, res, {
        message: 'Tenant context is required to create a walk-in appointment.',
        code: 'WALK_IN_TENANT_REQUIRED',
    });
    if (!companyId) return;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');

        let {
            customer_name, customer_phone, service_id, professional_id, notes = {}
        } = payload;

        if (!customer_name || typeof customer_name !== 'string' || !customer_name.trim()) {
            return res.status(400).json({ error: 'Customer name is required' });
        }
        if (!service_id) {
            return res.status(400).json({ error: 'Service ID is required' });
        }
        const uuidV4LikeRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
        if (typeof service_id !== 'string' || !uuidV4LikeRegex.test(service_id)) {
            return res.status(400).json({ error: 'Invalid service_id. UUID expected' });
        }

        const serviceRes = await client.query(
            'SELECT name, price, duration_min FROM services WHERE id = $1 AND (company_id = $2 OR company_id IS NULL)',
            [service_id, companyId]
        );
        if (serviceRes.rowCount === 0) {
            return res.status(400).json({ error: 'Service not found' });
        }
        const service = serviceRes.rows[0];

        let professional_preference = 'explicit';
        let professional_name = null;

        if (!professional_id || professional_id === 'any') {
            professional_preference = 'any';
            professional_id = null;
            const { selectNextProfessional } = require('./services/queueService');
            const todayStr = new Date().toLocaleDateString('en-CA');
            const chosen = await selectNextProfessional(client, companyId, todayStr);
            if (chosen) {
                professional_id = chosen.id;
                professional_name = chosen.name;
            } else {
                return res.status(400).json({ error: 'No active professionals available to assign' });
            }
        } else {
            if (typeof professional_id !== 'string') {
                return res.status(400).json({ error: 'Invalid professional_id' });
            }
            const profRes = await client.query(
                'SELECT name FROM professionals WHERE id = $1 AND company_id = $2',
                [professional_id, companyId]
            );
            if (profRes.rowCount > 0) {
                professional_name = profRes.rows[0].name;
            } else {
                return res.status(400).json({ error: 'Professional not found' });
            }
        }

        const now = new Date();
        const arrived_at = now;
        const appointment_date = now.toLocaleDateString('en-CA');
        const appointment_time = now.toTimeString().split(' ')[0];
        
        const duration_min = service.duration_min || 30;
        const endTimeDate = new Date(now.getTime() + duration_min * 60000);
        const end_time = endTimeDate.toTimeString().split(' ')[0];

        const insertRes = await client.query(
            `INSERT INTO appointments (
                phone_id, customer_name, customer_phone, customer_email,
                service_id, service_name, professional_id, professional_name,
                appointment_date, appointment_time, end_time, duration_min, source, origin, notes,
                price, items, total_price, status, arrived_at, professional_preference, company_id, created_at, updated_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP) RETURNING *`,
            [
                'walk_in_phone', customer_name.trim(), customer_phone || null, null,
                String(service_id), service.name, professional_id, professional_name,
                appointment_date, appointment_time, end_time, duration_min, 'walk_in', 'walk_in', JSON.stringify(notes || {}),
                service.price || 0, JSON.stringify([]), service.price || 0, 'waiting', arrived_at, professional_preference, companyId
            ]
        );

        await client.query('COMMIT');
        broadcastNewAppointmentEvent(insertRes.rows[0]);

        const metricsInvalidationService = require('./services/metricsInvalidationService');
        await metricsInvalidationService.invalidateMetrics(pool, {
            companyId: insertRes.rows[0].company_id,
            date: insertRes.rows[0].appointment_date,
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
        }).catch((err) => {
            console.error('[METRICS_INVALIDATION] Failed after walk-in creation:', err.message);
        });

        professionalAppointmentNotificationService.enqueueNewAppointmentNotification(insertRes.rows[0], {
            requestId: req.requestId || req.headers?.['x-request-id'] || null,
            requestedBy: 'api',
        }).catch((notifyErr) => {
            console.error('[NOTIFY] Failed after walk-in creation:', notifyErr.message);
        });
        return res.status(201).json(insertRes.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        console.error('[API] Failed to create walk-in appointment', err.message);
        return res.status(500).json({ error: 'Failed to create walk-in appointment: ' + err.message });
    } finally {
        client.release();
    }
});

app.put('/api/users/:id', validateBody(userUpdateSchema), async (req, res) => {
    const { name, email, role, active, professional_id, cargo } = req.body;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to update users.',
            code: 'USER_UPDATE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const existingResult = await pool.query(
            'SELECT id, name, email, role, active, professional_id, cargo FROM users WHERE id = $1 AND company_id = $2',
            [req.params.id, companyId]
        );
        if (existingResult.rowCount === 0) return res.status(404).json({ error: 'User not found' });

        const existingUser = existingResult.rows[0];
        const nextActive = active === undefined ? existingUser.active : active;
        const nextProfessionalId = professional_id === undefined ? existingUser.professional_id : (professional_id || null);

        const result = await pool.query(
            'UPDATE users SET name = $1, email = $2, role = $3, active = $4, professional_id = $5, cargo = $6, updated_at = CURRENT_TIMESTAMP WHERE id = $7 AND company_id = $8 RETURNING id, name, email, role, active, cargo, professional_id',
            [
                name ?? existingUser.name,
                email === undefined ? existingUser.email : (email || null),
                role ?? existingUser.role,
                nextActive,
                nextProfessionalId,
                cargo ?? existingUser.cargo,
                req.params.id,
                companyId,
            ]
        );

        // Sincroniza os dados principais com o profissional vinculado
        if (nextProfessionalId) {
            await pool.query(
                'UPDATE professionals SET name = $1, role = $2, active = $3, updated_at = CURRENT_TIMESTAMP WHERE id = $4 AND company_id = $5',
                [
                    name ?? existingUser.name,
                    (cargo ?? existingUser.cargo) || 'barbeiro',
                    nextActive,
                    nextProfessionalId,
                    companyId,
                ]
            );
        }

        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update user' });
    }
});

app.patch('/api/users/:id/password', validateBody(passwordUpdateSchema), async (req, res) => {
    const { password } = req.body;
    const targetUserId = req.params.id;
    const requester = req.user; // Definido pelo authMiddleware

    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to update passwords.',
            code: 'USER_PASSWORD_TENANT_REQUIRED',
        });
        if (!companyId) return;

        // 1. Busca dados do alvo para verificar a role
        const targetResult = await pool.query(
            'SELECT id, name, role FROM users WHERE id = $1 AND company_id = $2',
            [targetUserId, companyId]
        );
        if (targetResult.rowCount === 0) return res.status(404).json({ error: 'Usuário alvo não encontrado.' });
        
        const targetUser = targetResult.rows[0];

        // 2. Validação de Hierarquia
        let canChange = false;

        // Se o requisitante for Superadmin, pode tudo
        if (requester.role === 'superadmin') {
            canChange = true;
        } 
        // Se for Manager, pode mudar outros managers e profissionais
        else if (requester.role === 'manager' && (targetUser.role === 'professional' || targetUser.role === 'manager')) {
            canChange = true;
        }

        if (!canChange) {
            return res.status(403).json({ 
                error: `Ops! Você (${requester.role}) não tem permissão para alterar a senha de um ${targetUser.role}.` 
            });
        }

        // 3. Executa a alteração
        const password_hash = await bcrypt.hash(password, 10);
        await pool.query(
            'UPDATE users SET password_hash = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND company_id = $3',
            [password_hash, targetUserId, companyId]
        );

        res.json({ success: true, message: 'Senha atualizada com sucesso!' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Erro ao processar alteração de senha.' });
    }
});

async function deleteOrSoftDeleteProfessional(clientOrPool, professionalId, companyId = null) {
    const apptCheck = companyId
        ? await clientOrPool.query('SELECT 1 FROM appointments WHERE professional_id = $1 AND company_id = $2 LIMIT 1', [professionalId, companyId])
        : { rowCount: 0 };
    const finCheck = companyId
        ? await clientOrPool.query('SELECT 1 FROM appointment_financial_items WHERE professional_id = $1 AND company_id = $2 LIMIT 1', [professionalId, companyId])
        : { rowCount: 0 };
    
    if (apptCheck.rowCount > 0 || finCheck.rowCount > 0) {
        await clientOrPool.query('UPDATE professionals SET active = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND company_id = $2', [professionalId, companyId]);
        return { softDeleted: true };
    } else {
        const result = await clientOrPool.query('DELETE FROM professionals WHERE id = $1 AND company_id = $2', [professionalId, companyId]);
        return { softDeleted: false, deletedCount: result.rowCount };
    }
}

app.delete('/api/users/:id', async (req, res) => {
    const { id } = req.params;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to delete users.',
            code: 'USER_DELETE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        // Verificar se o usuário existe e qual seu papel
        const userRes = await pool.query(
            'SELECT role, professional_id FROM users WHERE id = $1 AND company_id = $2',
            [id, companyId]
        );
        if (userRes.rowCount === 0) return res.status(404).json({ error: 'User not found' });
        
        const userRole = userRes.rows[0].role;
        const professionalId = userRes.rows[0].professional_id;

        // Se for superadmin, verificar se existem outros
        if (userRole === 'superadmin') {
            const countRes = await pool.query('SELECT COUNT(*) FROM users WHERE role = $1', ['superadmin']);
            if (parseInt(countRes.rows[0].count) <= 1) {
                return res.status(403).json({ error: 'Não é possível remover o último Superadmin ativo do sistema.' });
            }
        }

        await pool.query('DELETE FROM users WHERE id = $1 AND company_id = $2', [id, companyId]);
        
        // Excluir também a ficha do profissional órfão (ou inativar se tiver histórico)
        if (professionalId) {
            await deleteOrSoftDeleteProfessional(pool, professionalId, companyId);
        }

        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete user' });
    }
});

// === ROUTES FOR PROFESSIONALS ===
app.get('/api/professionals', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list professionals.',
            code: 'PROFESSIONALS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query(
            'SELECT p.* FROM professionals p WHERE p.active = true AND p.company_id = $1 ORDER BY p.name ASC',
            [companyId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch professionals' });
    }
});

app.get('/api/professionals/queue-status', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to read queue status.',
            code: 'QUEUE_STATUS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const targetDate = getSaoPauloToday();
        const { getQueueSnapshot } = require('./services/queueService');
        const snapshot = await getQueueSnapshot(pool, companyId, targetDate);
        res.json(snapshot);
    } catch (err) {
        console.error('[QUEUE] Failed to fetch queue status', err.message);
        res.status(500).json({ error: 'Failed to fetch queue status' });
    }
});

app.post('/api/professionals', validateBody(professionalSchema.required({ id: true })), async (req, res) => {
    const { id, name, role, specialties, active, working_hours, metadata, default_service_commission_percent, default_product_commission_percent } = req.body;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to create professionals.',
            code: 'PROFESSIONAL_CREATE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const contact = normalizeProfessionalContactInput(req.body);
        if (contact.whatsappNumber) {
            await assertPhoneAvailable(pool, contact.whatsappNumber, { excludeProfessionalId: id });
        }
        const result = await pool.query(
            'INSERT INTO professionals (id, name, role, phone, whatsapp_number, notify_new_appointments, specialties, active, working_hours, default_service_commission_percent, default_product_commission_percent, metadata, company_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING *',
            [
                id,
                name,
                role || 'barbeiro',
                contact.phone,
                contact.whatsappNumber,
                contact.notifyNewAppointments,
                JSON.stringify(specialties || []),
                active !== false,
                JSON.stringify(working_hours || {}),
                default_service_commission_percent,
                default_product_commission_percent,
                JSON.stringify(metadata || {}),
                companyId,
            ]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Failed to create professional' });
    }
});

app.put('/api/professionals/:id', validateBody(professionalSchema.omit({ id: true })), async (req, res) => {
    const { name, role, specialties, active, working_hours, metadata, default_service_commission_percent, default_product_commission_percent } = req.body;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to update professionals.',
            code: 'PROFESSIONAL_UPDATE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const contact = normalizeProfessionalContactInput(req.body);
        if (contact.whatsappNumber) {
            await assertPhoneAvailable(pool, contact.whatsappNumber, { excludeProfessionalId: req.params.id });
        }
        const result = await pool.query(
            'UPDATE professionals SET name = $1, role = $2, phone = $3, whatsapp_number = $4, notify_new_appointments = $5, specialties = $6, active = $7, working_hours = $8, default_service_commission_percent = $9, default_product_commission_percent = $10, metadata = $11, updated_at = CURRENT_TIMESTAMP WHERE id = $12 AND company_id = $13 RETURNING *',
            [
                name,
                role,
                contact.phone,
                contact.whatsappNumber,
                contact.notifyNewAppointments,
                JSON.stringify(specialties || []),
                active,
                JSON.stringify(working_hours || {}),
                default_service_commission_percent,
                default_product_commission_percent,
                JSON.stringify(metadata || {}),
                req.params.id,
                companyId,
            ]
        );
        if (result.rowCount === 0) return res.status(404).json({ error: 'Professional not found' });
        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(err.statusCode || 500).json({ error: err.statusCode ? err.message : 'Failed to update professional' });
    }
});

app.delete('/api/professionals/:id', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to delete professionals.',
            code: 'PROFESSIONAL_DELETE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const existCheck = await pool.query(
            'SELECT 1 FROM professionals WHERE id = $1 AND company_id = $2',
            [req.params.id, companyId]
        );
        if (existCheck.rowCount === 0) {
            return res.status(404).json({ error: 'Professional not found' });
        }
        const result = await deleteOrSoftDeleteProfessional(pool, req.params.id, companyId);
        res.json({ success: true, softDeleted: result.softDeleted });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete professional' });
    }
});

// === ROUTES FOR SERVICES ===
app.get('/api/services', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list services.',
            code: 'SERVICES_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const { activeOnly } = req.query;
        let query = 'SELECT * FROM services WHERE (company_id = $1 OR company_id IS NULL)';
        if (activeOnly === 'true') query += ' AND active = true';
        query += ' ORDER BY category ASC, name ASC';
        const result = await pool.query(query, [companyId]);
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch services' });
    }
});

app.post('/api/services', validateBody(serviceSchema), async (req, res) => {
    const { name, description, price, duration_min, category, active, metadata, commission_percent } = req.body;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to create services.',
            code: 'SERVICE_CREATE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query(
            'INSERT INTO services (name, description, price, duration_min, category, active, commission_percent, metadata, company_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *',
            [name, description, price || 0, duration_min || 30, category || 'serviço', active !== false, commission_percent, JSON.stringify(metadata || {}), companyId]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to create service' });
    }
});

app.put('/api/services/:id', validateBody(serviceSchema), async (req, res) => {
    const { name, description, price, duration_min, category, active, metadata, commission_percent } = req.body;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to update services.',
            code: 'SERVICE_UPDATE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query(
            'UPDATE services SET name = $1, description = $2, price = $3, duration_min = $4, category = $5, active = $6, commission_percent = $7, metadata = $8, updated_at = CURRENT_TIMESTAMP WHERE id = $9 AND (company_id = $10 OR company_id IS NULL) RETURNING *',
            [name, description, price, duration_min, category, active, commission_percent, JSON.stringify(metadata || {}), req.params.id, companyId]
        );
        if (result.rowCount === 0) return res.status(404).json({ error: 'Service not found' });
        res.json(result.rows[0]);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update service' });
    }
});

app.delete('/api/services/:id', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to delete services.',
            code: 'SERVICE_DELETE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query(
            'DELETE FROM services WHERE id = $1 AND (company_id = $2 OR company_id IS NULL)',
            [req.params.id, companyId]
        );
        if (result.rowCount === 0) return res.status(404).json({ error: 'Service not found' });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete service' });
    }
});

// === ROUTES FOR PRODUCTS ===
app.get('/api/products', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list products.',
            code: 'PRODUCTS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query(
            'SELECT *, selling_price as price, stock_quantity as stock FROM products WHERE (company_id = $1 OR company_id IS NULL) ORDER BY name ASC',
            [companyId]
        );
        res.json(result.rows);
    } catch (err) {
        console.error('[PRODUCTS ERROR] Failed to fetch products:', err);
        res.status(500).json({ error: 'Failed to fetch products.' });
    }
});

app.post('/api/products', validateBody(productSchema), async (req, res) => {
    const { name, description, selling_price, price, stock_quantity, stock, commission_percent, show_in_bot, active, metadata } = req.body;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to create products.',
            code: 'PRODUCT_CREATE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const finalPrice = selling_price !== undefined ? selling_price : (price || 0);
        const finalStock = stock_quantity !== undefined ? stock_quantity : (stock || 0);
        const result = await pool.query(
            'INSERT INTO products (name, description, selling_price, stock_quantity, commission_percent, show_in_bot, active, metadata, company_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *, selling_price as price, stock_quantity as stock',
            [name, description, finalPrice, finalStock, commission_percent, show_in_bot || false, active !== false, JSON.stringify(metadata || {}), companyId]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        console.error('[PRODUCTS ERROR] Failed to create product:', err);
        res.status(500).json({ error: 'Failed to create product.' });
    }
});

app.put('/api/products/:id', validateBody(productSchema), async (req, res) => {
    const { id } = req.params;
    const { name, description, selling_price, price, stock_quantity, stock, commission_percent, show_in_bot, active, metadata } = req.body;
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to update products.',
            code: 'PRODUCT_UPDATE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const finalPrice = selling_price !== undefined ? selling_price : price;
        const finalStock = stock_quantity !== undefined ? stock_quantity : stock;
        const result = await pool.query(
            'UPDATE products SET name = $1, description = $2, selling_price = $3, stock_quantity = $4, commission_percent = $5, show_in_bot = $6, active = $7, metadata = $8, updated_at = CURRENT_TIMESTAMP WHERE id = $9 AND (company_id = $10 OR company_id IS NULL) RETURNING *, selling_price as price, stock_quantity as stock',
            [name, description, finalPrice, finalStock, commission_percent, show_in_bot, active, JSON.stringify(metadata || {}), id, companyId]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Product not found.' });
        res.json(result.rows[0]);
    } catch (err) {
        console.error('[PRODUCTS ERROR] Failed to update product:', err);
        res.status(500).json({ error: 'Failed to update product.' });
    }
});

app.delete('/api/products/:id', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to delete products.',
            code: 'PRODUCT_DELETE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query(
            'DELETE FROM products WHERE id = $1 AND (company_id = $2 OR company_id IS NULL)',
            [req.params.id, companyId]
        );
        if (result.rowCount === 0) return res.status(404).json({ error: 'Product not found' });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete product' });
    }
});

app.delete('/api/leads/:id', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to delete leads.',
            code: 'LEAD_DELETE_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const result = await pool.query('DELETE FROM leads WHERE id = $1 AND company_id = $2', [req.params.id, companyId]);
        if (result.rowCount === 0) return res.status(404).json({ error: 'Lead not found' });
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete lead' });
    }
});


// === ROUTES FOR METRICS (COM PAGINAÇÃO) ===
app.get('/api/metrics', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to list metrics.',
            code: 'METRICS_TENANT_REQUIRED',
        });
        if (!companyId) return;

        const days = Math.min(90, Math.max(1, parseInt(req.query.days) || 30));
        const requestId = req.requestId || req.headers?.['x-request-id'] || null;

        const results = await metricsService.getMetricsSummary(pool, {
            companyId,
            limit: days,
            requestId,
            logger: console,
        });

        res.json(results);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch metrics' });
    }
});

// === ROUTES FOR SETTINGS ===
app.get('/api/settings', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;

        const tenantSettingsService = buildSettingsService(pool, {
            fallbackLogger: buildSettingsRouteLogger(req, 'settings_read'),
        });
        const result = await tenantSettingsService.loadAll({
            companyId,
            allowGlobalFallback: true,
        });
        res.json(result.configs);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch settings' });
    }
});

// Atualiza uma configuração específica (COM VALIDAÇÃO)
app.put('/api/settings/:category/:key', validateParams(settingsParamsSchema), validateBody(settingBodySchema), async (req, res) => {
    const { category, key } = req.params;
    let { value } = req.body;

    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;

        // Suporte a upload de Logo customizada no Dashboard
        if (category === 'company' && (key === 'empresa' || key === 'principal') && value?.newLogoBase64) {
            const fileName = `logo_${Date.now()}.png`;
            const dir = '/app/bot_assets/logo';
            await fs.ensureDir(dir);
            const filePath = path.join(dir, fileName);
            
            const base64Data = value.newLogoBase64.replace(/^data:image\/\w+;base64,/, "");
            await fs.writeFile(filePath, base64Data, 'base64');
            
            value.dash_logo_url = `/bot_assets/logo/${fileName}`;

            delete value.newLogoBase64;
            console.log(`[LOGO UPLOAD] Logo salva com sucesso: ${value.dash_logo_url}`);
        }

        await settingsService.upsertSetting({
            companyId,
            category,
            key,
            value,
        });
        await invalidateBotSettingsCache(companyId);
        res.json({ success: true, message: 'Settings updated successfully', value });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to update settings' });
    }
});

// === GALLERY ENDPOINTS ===
// Listar cortes
app.get('/api/gallery/cortes', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;

        const tenantSettingsService = buildSettingsService(pool, {
            fallbackLogger: buildSettingsRouteLogger(req, 'gallery_read'),
        });
        const result = await tenantSettingsService.getSetting({
            companyId,
            category: 'gallery',
            key: 'cortes',
            allowGlobalFallback: true,
        });
        res.json(result.value || []);
    } catch (err) {
        console.error('Error fetching gallery:', err);
        res.status(500).json({ error: 'Failed to fetch gallery.' });
    }
});

// Salvar/Editar galeria completa (inclui processamento de imagem base64)
app.post('/api/gallery/cortes', validateBody(galleryCortesSchema), async (req, res) => {
    const { cortes } = req.body; 

    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;

        // Processa imagens base64 se houver
        const processedCortes = await Promise.all(cortes.map(async (corte) => {
            if (corte.newImageBase64) {
                const fileName = `corte_${Date.now()}_${Math.random().toString(36).substr(2, 5)}.jpg`;
                const dir = '/app/bot_assets/cortes';
                await fs.ensureDir(dir);
                const filePath = path.join(dir, fileName);
                
                // Remove header base64 (ex: data:image/jpeg;base64,)
                const base64Data = corte.newImageBase64.replace(/^data:image\/\w+;base64,/, "");
                await fs.writeFile(filePath, base64Data, 'base64');
                
                corte.imagem_url = `/bot_assets/cortes/${fileName}`;

                delete corte.newImageBase64;
            }
            return corte;
        }));

        await settingsService.upsertSetting({
            companyId,
            category: 'gallery',
            key: 'cortes',
            value: processedCortes,
        });
        await invalidateBotSettingsCache(companyId);
        res.json({ success: true, cortes: processedCortes });
    } catch (err) {
        console.error('Error saving gallery:', err);
        res.status(500).json({ error: 'Failed to save gallery.' });
    }
});

// === ROUTES FOR LICENSES (VOUCHERS) ===
const VOUCHERS_PATH = '/app/keygen/vouchers.json';

app.get('/api/vouchers', async (req, res) => {
    try {
        if (!await fs.pathExists(VOUCHERS_PATH)) {
            return res.json({});
        }
        const vouchers = await fs.readJson(VOUCHERS_PATH);
        res.json(vouchers);
    } catch (err) {
        console.error('[VOUCHER ERROR]', err);
        res.status(500).json({ error: 'Failed to fetch vouchers' });
    }
});

app.post('/api/vouchers/generate', validateBody(voucherGenerateSchema), async (req, res) => {
    const { count, days } = req.body;
    try {
        let vouchers = {};
        if (await fs.pathExists(VOUCHERS_PATH)) {
            vouchers = await fs.readJson(VOUCHERS_PATH);
        }

        const prefix = days >= 365 ? 'WB365' : days >= 180 ? 'WB180' : 'WB30';
        const newKeys = [];

        for (let i = 0; i < count; i++) {
            const randomPart = crypto.randomBytes(4).toString('hex').toUpperCase();
            const key = `${prefix}-${randomPart}`;
            vouchers[key] = {
                dias: parseInt(days),
                usada: false,
                hwid: null,
                criado_em: new Date().toISOString()
            };
            newKeys.push(key);
        }

        await fs.writeJson(VOUCHERS_PATH, vouchers, { spaces: 2 });
        res.json({ success: true, count: newKeys.length, keys: newKeys });
    } catch (err) {
        console.error('[VOUCHER ERROR]', err);
        res.status(500).json({ error: 'Failed to generate vouchers' });
    }
});

app.delete('/api/vouchers/:key', async (req, res) => {
    const { key } = req.params;
    try {
        if (!await fs.pathExists(VOUCHERS_PATH)) return res.status(404).json({ error: 'No vouchers found' });
        const vouchers = await fs.readJson(VOUCHERS_PATH);
        if (!vouchers[key]) return res.status(404).json({ error: 'Voucher not found' });
        
        delete vouchers[key];
        await fs.writeJson(VOUCHERS_PATH, vouchers, { spaces: 2 });
        res.json({ success: true });
    } catch (err) {
        console.error('[VOUCHER ERROR]', err);
        res.status(500).json({ error: 'Failed to delete voucher' });
    }
});

// === ROUTES FOR BOT STATUS ===
async function resolveRegistryBackedBotStatus(req) {
    const requestedCompanyId = req.query.companyId || req.tenant?.companyId || req.headers['x-company-id'] || req.headers['x-tenant-id'] || null;
    const requestedBotInstanceId = req.query.botInstanceId || req.headers['x-bot-instance-id'] || null;
    const allowGlobalFallback = req.user?.role === 'superadmin';

    const lifecycleStatus = await botLifecycleService.getStatus(
        requestedCompanyId,
        requestedBotInstanceId,
        { allowGlobalFallback }
    );

    if (!lifecycleStatus.registered) {
        return {
            id: null,
            companyId: requestedCompanyId,
            botInstanceId: requestedBotInstanceId,
            status: 'not_configured',
            connected: false,
            connectionState: 'not_configured',
            qrRequired: false,
            health: 'unknown',
            readiness: 'not_ready',
            operationalStatus: 'not_configured',
            message: lifecycleStatus.message || 'Bot não configurado para este tenant',
            since: null,
            lastSeen: null,
            lastHeartbeatAt: null,
            lastUpdate: null,
            runtime: 'registry',
            sessionPath: null,
            internalPort: null,
            internalHost: null,
            qrCode: null,
            qrAvailable: false,
            registered: false,
            running: false,
            containerStatus: 'not_registered',
            containerName: null,
            stale: false,
            enabled: false,
            availableInstances: [],
            source: lifecycleStatus.source || 'tenant_registry',
            isFallback: lifecycleStatus.isFallback === true,
            requestedCompanyId: lifecycleStatus.requestedCompanyId || requestedCompanyId || null,
            resolvedCompanyId: lifecycleStatus.resolvedCompanyId || null,
            tenantRegistered: lifecycleStatus.tenantRegistered === true,
        };
    }

    const availableInstances = await botDiscoveryService.listInstances(
        lifecycleStatus.companyId
            ? { companyId: lifecycleStatus.companyId, enabledOnly: false }
            : { enabledOnly: false }
    );

    const result = await pool.query(
        `SELECT *
           FROM bot_status
          WHERE company_id = $1
            AND bot_instance_id = $2
          ORDER BY last_update DESC
          LIMIT 1`,
        [lifecycleStatus.companyId, lifecycleStatus.botInstanceId]
    );

    const row = normalizeBotStatusRow(result.rows[0]);
    if (!row) {
        return {
            ...lifecycleStatus,
            qrCode: null,
            qrAvailable: false,
            availableInstances,
        };
    }

    const merged = {
        ...row,
        companyId: lifecycleStatus.companyId,
        botInstanceId: lifecycleStatus.botInstanceId,
        connectionState: lifecycleStatus.connectionState || row.connectionState,
        readiness: lifecycleStatus.readiness || row.readiness,
        health: lifecycleStatus.health || row.health,
        lastHeartbeatAt: lifecycleStatus.lastHeartbeatAt || row.lastHeartbeatAt,
        internalHost: lifecycleStatus.internalHost || row.internalHost,
        internalPort: lifecycleStatus.internalPort || row.internalPort,
        connected: lifecycleStatus.connectionState === 'ready',
        registered: true,
        running: lifecycleStatus.running,
        containerStatus: lifecycleStatus.status,
        containerName: lifecycleStatus.containerName,
        stale: lifecycleStatus.stale,
        enabled: lifecycleStatus.enabled,
        availableInstances,
        source: lifecycleStatus.source || 'tenant_registry',
        isFallback: lifecycleStatus.isFallback === true,
        requestedCompanyId: lifecycleStatus.requestedCompanyId || requestedCompanyId || null,
        resolvedCompanyId: lifecycleStatus.resolvedCompanyId || lifecycleStatus.companyId || row.companyId || null,
        tenantRegistered: lifecycleStatus.tenantRegistered !== false,
        message: lifecycleStatus.message || row.message || null,
    };

    if (merged.connectionState === 'waiting_qr' && merged.internalHost && merged.internalPort) {
        try {
            const internalUrl = `http://${merged.internalHost}:${merged.internalPort}/internal/bot/qr`;
            const qrResponse = await fetch(internalUrl, {
                headers: {
                    'x-internal-api-key': process.env.INTERNAL_API_KEY || process.env.ADMIN_API_KEY || ''
                },
                signal: AbortSignal.timeout(2000),
            });

            if (!qrResponse.ok) {
                throw new Error(`internal_qr_status_${qrResponse.status}`);
            }

            const qrPayload = await qrResponse.json();
            if (qrPayload?.available) {
                merged.qrCode = qrPayload.qrCode || null;
                merged.qrAvailable = true;
                merged.qrExpiresAt = qrPayload.expiresAt || null;
                merged.qrRemainingSeconds = qrPayload.remainingSeconds ?? 0;
            } else {
                merged.qrCode = null;
                merged.qrAvailable = false;
            }
        } catch (err) {
            console.error('[API BOT STATUS] Failed to query dynamic QR from bot:', err.message);
            merged.qrCode = null;
            merged.qrAvailable = false;
        }
    } else {
        merged.qrAvailable = Boolean(merged.qrCode);
    }

    return merged;
}

app.get('/api/bot/status', async (req, res) => {
    try {
        const status = await resolveRegistryBackedBotStatus(req);
        res.json(status);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch bot status' });
    }
});

app.post('/api/bot/qr/refresh', async (req, res) => {
    const requestedCompanyId = req.user?.role === 'superadmin'
        ? (req.body?.companyId || req.query.companyId || req.tenant?.companyId || req.user?.company_id || null)
        : (req.tenant?.companyId || req.user?.company_id || null);
    const requestedBotInstanceId = req.body?.botInstanceId || req.query.botInstanceId || req.headers['x-bot-instance-id'] || null;
    const allowGlobalFallback = req.user?.role === 'superadmin';

    if (!requestedCompanyId && !allowGlobalFallback) {
        return res.status(409).json({ error: 'Tenant context is required to refresh QR.' });
    }

    try {
        const lifecycleStatus = await botLifecycleService.getStatus(
            requestedCompanyId,
            requestedBotInstanceId,
            { allowGlobalFallback }
        );

        if (!lifecycleStatus.registered) {
            return res.status(404).json({ error: 'Bot tenant-aware não registrado para este tenant.' });
        }

        if (lifecycleStatus.connectionState !== 'waiting_qr') {
            return res.status(409).json({
                error: 'QR só pode ser renovado quando o bot estiver em waiting_qr.',
                connectionState: lifecycleStatus.connectionState,
            });
        }

        if (!lifecycleStatus.internalHost || !lifecycleStatus.internalPort) {
            return res.status(503).json({ error: 'Runtime interno do bot indisponível para renovação de QR.' });
        }

        const internalApiKey = process.env.INTERNAL_API_KEY || process.env.ADMIN_API_KEY || '';
        if (!internalApiKey) {
            return res.status(500).json({ error: 'Internal API key is not configured.' });
        }

        const internalUrl = `http://${lifecycleStatus.internalHost}:${lifecycleStatus.internalPort}/internal/bot/qr/refresh`;
        const qrResponse = await fetch(internalUrl, {
            method: 'POST',
            headers: {
                'x-internal-api-key': internalApiKey,
            },
            signal: AbortSignal.timeout(12000),
        });

        const qrPayload = await qrResponse.json().catch(() => ({}));
        if (!qrResponse.ok) {
            return res.status(qrResponse.status || 502).json({
                error: qrPayload?.error || 'Falha ao renovar QR no runtime do bot.',
            });
        }

        return res.json({
            ...qrPayload,
            companyId: lifecycleStatus.companyId,
            botInstanceId: lifecycleStatus.botInstanceId,
            connectionState: lifecycleStatus.connectionState,
        });
    } catch (err) {
        console.error('[API BOT QR] Failed to refresh QR:', err.message);
        return res.status(500).json({ error: 'Failed to refresh QR' });
    }
});

// === ROUTES FOR BOT CONTAINER CONTROL ===
app.get('/api/bot/container-status', async (req, res) => {
    try {
        const companyId = req.query.companyId || req.tenant?.companyId || req.headers['x-company-id'] || req.headers['x-tenant-id'] || null;
        const botInstanceId = req.query.botInstanceId || req.headers['x-bot-instance-id'] || null;
        const allowGlobalFallback = req.user?.role === 'superadmin';
        const status = await botLifecycleService.getStatus(companyId, botInstanceId, { allowGlobalFallback });
        res.json(status);
    } catch (err) {
        if (err.code === 'BOT_INSTANCE_NOT_FOUND' || err.code === 'CONTAINER_NOT_FOUND') {
            return res.status(err.statusCode || 404).json({ error: err.message });
        }
        console.error('[DOCKER ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch container status' });
    }
});

app.post('/api/bot/control', validateBody(containerControlSchema), async (req, res) => {
    const { action, companyId, botInstanceId } = req.body;
    
    try {
        await botLifecycleService.controlAction(companyId, botInstanceId, action);
        console.log(`[DOCKER AUDIT] Action ${action} performed on bot service (companyId: ${companyId || 'legacy'}, instanceId: ${botInstanceId || 'legacy'}) by IP: ${req.ip}`);
        res.json({ success: true, message: `Container ${action}ed successfully` });
    } catch (err) {
        if (err.code === 'BOT_INSTANCE_NOT_FOUND' || err.code === 'BOT_INSTANCE_DISABLED' || err.code === 'CONTAINER_NOT_FOUND' || err.code === 'BOT_INSTANCE_REQUIRED') {
            return res.status(err.statusCode || 400).json({ error: err.message });
        }
        console.error(`[DOCKER ERROR] Action ${action} failed:`, err.message);
        res.status(500).json({ error: `Failed to ${action} container: ${err.reason || err.message}` });
    }
});

app.get('/api/bot/inventory', async (req, res) => {
    try {
        const inventory = await botLifecycleService.getInventory();
        res.json(inventory);
    } catch (err) {
        console.error('[INVENTORY ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch bot inventory' });
    }
});

app.get('/api/bot/logs', async (req, res) => {
    const companyId = req.query.companyId || req.tenant?.companyId || req.headers['x-company-id'] || req.headers['x-tenant-id'] || null;
    const botInstanceId = req.query.botInstanceId || req.headers['x-bot-instance-id'] || null;
    const tailParam = req.query.tail ? parseInt(req.query.tail, 10) : 100;

    if (Number.isNaN(tailParam) || tailParam < 1 || tailParam > 1000) {
        return res.status(400).json({ error: 'Parameter tail must be an integer between 1 and 1000' });
    }

    try {
        const logs = await botLifecycleService.getLogs(companyId, botInstanceId, tailParam);
        res.type('text/plain').send(logs);
    } catch (err) {
        if (err.code === 'BOT_INSTANCE_NOT_FOUND' || err.code === 'CONTAINER_NOT_FOUND') {
            return res.status(err.statusCode || 404).json({ error: err.message });
        }
        console.error('[LOGS ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch logs' });
    }
});

// === ROUTES FOR SYSTEM CONTROL (MASTER CORE) ===
app.post('/api/system/control', validateBody(systemControlSchema), async (req, res) => {
    const { action } = req.body; // wipe, export, restart_all
    
    try {
        const scriptPath = path.join(__dirname, '../host_project/util.sh');
        
        if (action === 'restart_all') {
            exec(`bash ${scriptPath} restart`, (error, stdout, stderr) => {
                if (error) return res.status(500).json({ error: stderr });
                res.json({ success: true, output: stdout });
            });
        } else if (action === 'wipe') {
             // Wipe utiliza psql no container db
             const dbContainer = await getComposeContainer('db');
             const exec = await dbContainer.exec({
                 Cmd: ['psql', '-U', process.env.DB_USER || 'whatabotz', '-d', process.env.DB_NAME || 'whatabotz_data', '-c', 'TRUNCATE TABLE leads, sessions, metrics, requests, fallback_logs, ai_suggestions RESTART IDENTITY CASCADE;'],
                 AttachStdout: true,
                 AttachStderr: true
             });
             const stream = await exec.start();
             await new Promise((resolve, reject) => {
                 stream.on('end', resolve);
                 stream.on('error', reject);
             });
             
             // Reinicia o bot após o wipe para limpar cache em memória
             const botContainer = await getComposeContainer('bot');
             await botContainer.restart();
             
             res.json({ success: true, message: 'Sistema zerado (Leads, Sessões, Métricas e Inteligência) e Bot reiniciado' });
        } else if (action === 'wipe_users') {
             // Limpa apenas Leads e Sessões (Preserva Métricas)
             console.log(`[SYSTEM AUDIT] USER DATA WIPE requested by IP: ${req.ip}`);
             const dbContainer = await getComposeContainer('db');
             const exec = await dbContainer.exec({
                 Cmd: ['psql', '-U', process.env.DB_USER || 'whatabotz', '-d', process.env.DB_NAME || 'whatabotz_data', '-c', 'TRUNCATE TABLE leads, sessions, requests, fallback_logs, ai_suggestions RESTART IDENTITY CASCADE;'],
                 AttachStdout: true,
                 AttachStderr: true
             });
             const stream = await exec.start();
             await new Promise((resolve, reject) => {
                stream.on('end', resolve);
                stream.on('error', reject);
             });
             
             // Reinicia o bot
             const botContainer = await getComposeContainer('bot');
             await botContainer.restart();
             
             res.json({ success: true, message: 'Dados de usuários (Leads, Sessões e Fallbacks) excluídos e Bot reiniciado' });
        } else if (action === 'export') {
            // Export é pesado, enviamos resposta de processamento iniciado
            exec(`bash ${scriptPath} export`, (error, stdout, stderr) => {
                if (error) console.error('[EXPORT ERROR]', stderr);
                console.log('[EXPORT OUTPUT]', stdout);
            });
            res.json({ success: true, message: 'Export process started. Check the root folder for the ZIP file soon.' });
        }
    } catch (err) {
        console.error('[SYSTEM ERROR]', err.message);
        res.status(500).json({ error: 'Failed to perform system action' });
    }
});

// === ROUTES FOR EXPORT RECIPIENTS ===

app.get('/api/export-recipients', async (req, res) => {
    try {
        const result = await pool.query('SELECT * FROM export_recipients ORDER BY criado_em ASC');
        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch recipients' });
    }
});

app.post('/api/export-recipients', validateBody(exportRecipientSchema), async (req, res) => {
    const { email } = req.body;
    try {
        const result = await pool.query(
            'INSERT INTO export_recipients (email) VALUES ($1) ON CONFLICT (email) DO NOTHING RETURNING *',
            [email]
        );
        res.json(result.rows[0] || { message: 'Email already exists' });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to add recipient' });
    }
});

app.delete('/api/export-recipients/:id', async (req, res) => {
    const { id } = req.params;
    
    // Validação do ID (deve ser numérico)
    if (!validateId(id)) {
        return res.status(400).json({ error: 'Invalid ID format' });
    }

    try {
        const result = await pool.query('DELETE FROM export_recipients WHERE id = $1 RETURNING id', [id]);
        if (result.rowCount === 0) {
            return res.status(404).json({ error: 'Recipient not found' });
        }
        console.log(`[AUDIT] Recipient ${id} deleted by IP: ${req.ip}`);
        res.json({ success: true });
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to delete recipient' });
    }
});

// === PDF EXPORT & EMAIL (COM RATE LIMIT DEDICADO) ===
app.post('/api/leads/export-pdf', exportLimiter, validateBody(leadExportSchema.omit({ recipients: true })), async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to export leads.',
            code: 'LEAD_EXPORT_TENANT_REQUIRED',
        });
        if (!companyId) return;
        const { startDate, endDate, name } = req.body;
        let query = 'WHERE oculto = false AND company_id = $1';
        const params = [companyId];

        if (name) {
            params.push(`%${name}%`);
            query += ` AND nome ILIKE $${params.length}`;
        }

        if (startDate && endDate) {
            params.push(`${startDate} 00:00:00`);
            query += ` AND salvo_em >= $${params.length}`;
            params.push(`${endDate} 23:59:59`);
            query += ` AND salvo_em <= $${params.length}`;
        }
        query = `SELECT * FROM leads ${query} ORDER BY salvo_em DESC`;

        // 1. Buscar Leads
        const leadsRes = await pool.query(query, params);

        // 2. Gerar PDF Minimalista
        const doc = new PDFDocument({ margin: 50 });
        
        // Define Headers para download direto no navegador
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename=leads_${new Date().toISOString().split('T')[0]}.pdf`);
        
        doc.pipe(res);

        // Cabeçalho PDF
        doc.fontSize(20).text('Relatório de Leads - Whatabotz', { align: 'center' });
        doc.moveDown();
        doc.fontSize(10).text(`Gerado em: ${new Date().toLocaleString('pt-BR')}`, { align: 'right' });
        doc.moveDown();
        doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
        doc.moveDown();

        // Conteúdo
        leadsRes.rows.forEach((lead, index) => {
            doc.fontSize(12).fillColor('#333').text(`${index + 1}. ${lead.nome || 'Sem Nome'}`, { underline: true });
            doc.fontSize(10).fillColor('#666').text(`Telefone: ${lead.telefone || 'N/A'}`);
            doc.text(`E-mail: ${lead.email || 'N/A'}`);
            doc.text(`Protocolo: ${lead.protocolo}`);
            doc.text(`Fluxo: ${lead.tipo_fluxo}`);
            doc.text(`Data: ${new Date(lead.salvo_em).toLocaleString('pt-BR')}`);
            
            if (lead.detalhes && Object.keys(lead.detalhes).length > 0) {
                doc.text('Demanda:');
                Object.entries(lead.detalhes).forEach(([k, v]) => {
                    doc.text(`  - ${k}: ${v}`, { indent: 15 });
                });
            }
            doc.moveDown();
        });

        doc.end();
        console.log(`[AUDIT] PDF report generated (${leadsRes.rows.length} leads) by IP: ${req.ip}`);
    } catch (err) {
        console.error('Error generating PDF:', err);
        if (!res.headersSent) {
            res.status(500).json({ error: 'Failed to generate PDF.' });
        }
    }
});

// === CSV EXPORT ===
app.post('/api/leads/export-csv', exportLimiter, validateBody(leadExportSchema.omit({ recipients: true })), async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to export leads.',
            code: 'LEAD_EXPORT_TENANT_REQUIRED',
        });
        if (!companyId) return;
        const { startDate, endDate, name } = req.body;
        let query = 'WHERE oculto = false AND company_id = $1';
        const params = [companyId];

        if (name) {
            params.push(`%${name}%`);
            query += ` AND nome ILIKE $${params.length}`;
        }

        if (startDate && endDate) {
            params.push(`${startDate} 00:00:00`);
            query += ` AND salvo_em >= $${params.length}`;
            params.push(`${endDate} 23:59:59`);
            query += ` AND salvo_em <= $${params.length}`;
        }
        query = `SELECT * FROM leads ${query} ORDER BY salvo_em DESC`;

        const result = await pool.query(query, params);
        
        let csvContent = "Data,Nome,Contato,Email,Protocolo,Fluxo\n";
        result.rows.forEach(lead => {
            const data = new Date(lead.salvo_em).toLocaleString('pt-BR').replace(/,/g, '');
            const nome = lead.nome ? lead.nome.replace(/,/g, '') : 'N/A';
            const contato = lead.telefone || 'N/A';
            const email = lead.email || 'N/A';
            csvContent += `${data},${nome},${contato},${email},${lead.protocolo},${lead.tipo_fluxo}\n`;
        });

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename=leads_export_${new Date().toISOString().split('T')[0]}.csv`);
        res.send(csvContent);
        
        console.log(`[AUDIT] CSV report generated (${result.rows.length} leads) by IP: ${req.ip}`);
    } catch (err) {
        console.error('Error generating CSV:', err);
        res.status(500).json({ error: 'Failed to generate CSV.' });
    }
});

// === EXPORT VIA EMAIL ===
app.post('/api/leads/export-email', exportLimiter, validateBody(leadExportSchema.required({ recipients: true })), async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res, {
            message: 'Tenant context is required to export leads.',
            code: 'LEAD_EXPORT_TENANT_REQUIRED',
        });
        if (!companyId) return;
        const { startDate, endDate, name, recipients } = req.body;
        if (!recipients || !Array.isArray(recipients) || recipients.length === 0) {
            return res.status(400).json({ error: 'At least one recipient is required' });
        }

        // 1. Buscar dados
        let queryStr = 'WHERE oculto = false AND company_id = $1';
        const params = [companyId];
        if (name) {
            params.push(`%${name}%`);
            queryStr += ` AND nome ILIKE $${params.length}`;
        }
        if (startDate && endDate) {
            params.push(`${startDate} 00:00:00`);
            queryStr += ` AND salvo_em >= $${params.length}`;
            params.push(`${endDate} 23:59:59`);
            queryStr += ` AND salvo_em <= $${params.length}`;
        }
        const leadsRes = await pool.query(`SELECT * FROM leads ${queryStr} ORDER BY salvo_em DESC`, params);
        
        // 2. Gerar PDF em buffer
        const doc = new PDFDocument({ margin: 50 });
        const buffers = [];
        doc.on('data', buffers.push.bind(buffers));
        
        const promise = new Promise((resolve) => {
            doc.on('end', () => {
                const pdfData = Buffer.concat(buffers);
                resolve(pdfData);
            });
        });

        doc.fontSize(20).text('Relatório de Leads - Whatabotz', { align: 'center' });
        doc.moveDown();
        doc.fontSize(10).text(`Gerado em: ${new Date().toLocaleString('pt-BR')}`, { align: 'right' });
        doc.moveDown();
        doc.moveTo(50, doc.y).lineTo(550, doc.y).stroke();
        doc.moveDown();

        leadsRes.rows.forEach((lead, index) => {
            doc.fontSize(12).fillColor('#333').text(`${index + 1}. ${lead.nome || 'Sem Nome'}`, { underline: true });
            doc.fontSize(10).fillColor('#666').text(`Telefone: ${lead.telefone || 'N/A'}`);
            doc.text(`E-mail: ${lead.email || 'N/A'}`);
            doc.text(`Protocolo: ${lead.protocolo}`);
            doc.text(`Fluxo: ${lead.tipo_fluxo}`);
            doc.text(`Data: ${new Date(lead.salvo_em).toLocaleString('pt-BR')}`);
            if (lead.detalhes && Object.keys(lead.detalhes).length > 0) {
                doc.text('Demanda:');
                Object.entries(lead.detalhes).forEach(([k, v]) => doc.text(`  - ${k}: ${v}`, { indent: 15 }));
            }
            doc.moveDown();
        });
        doc.end();

        const pdfBuffer = await promise;

        // 3. Configurar Transportador SMTP
        const transporter = nodemailer.createTransport({
            host: process.env.SMTP_HOST,
            port: parseInt(process.env.SMTP_PORT),
            secure: process.env.SMTP_PORT === '465', // true para 465, false para outras
            auth: {
                user: process.env.SMTP_USER,
                pass: process.env.SMTP_PASS,
            },
        });

        // 4. Enviar
        const mailOptions = {
            from: `"WhataBotz Reports" <${process.env.SMTP_USER}>`,
            to: recipients.join(', '),
            subject: `Relatório de Leads - ${new Date().toLocaleDateString('pt-BR')}`,
            text: `Olá,\n\nSegue em anexo o relatório de leads solicitado via Dashboard.\nFiltros aplicados: ${name ? `Nome: ${name}` : 'Sem filtro de nome'} | Período: ${startDate || 'Início'} até ${endDate || 'Fim'}.\n\nAtenciosamente,\nEquipe WhataBotz`,
            attachments: [
                {
                    filename: `leads_report_${new Date().toISOString().split('T')[0]}.pdf`,
                    content: pdfBuffer
                }
            ]
        };

        await transporter.sendMail(mailOptions);
        console.log(`[SMTP] Relatório enviado para ${recipients.join(', ')}`);
        res.json({ success: true, message: 'Relatório enviado com sucesso!' });

    } catch (err) {
        console.error('[SMTP ERROR]', err);
        res.status(500).json({ error: 'Erro ao enviar e-mail. Verifique as configurações SMTP.' });
    }
});

// === GENERIC DATABASE CRUD ROUTES ===

const ALLOWED_TABLES = [
    'appointments',
    'customers',
    'appointment_financial_items',
    'professionals',
    'services',
    'products',
    'leads',
    'settings'
];

const dbExplorerGuard = (req, res, next) => {
    // 1. Bloquear em produção
    if (process.env.NODE_ENV === 'production') {
        console.warn(`[DB EXPLORER SECURITY] Denied - ACCESS_BLOCKED_IN_PRODUCTION path=${req.path} userId=${req.user?.id || 'unknown'} requestId=${req.requestId || 'unknown'}`);
        recordSecurityEvent(req, {
            type: 'DB_EXPLORER_PROD_ACCESS',
            severity: 'high',
            metadata: {
                code: 'DB_EXPLORER_BLOCKED_IN_PRODUCTION',
                path: req.path,
                userId: req.user?.id || null,
            },
        }).catch(() => {});
        return res.status(403).json({ error: 'DB Explorer is disabled in production environment.' });
    }

    // 2. Exigir superadmin
    if (req.user?.role !== 'superadmin') {
        console.warn(`[DB EXPLORER SECURITY] Denied - SUPERADMIN_REQUIRED path=${req.path} userId=${req.user?.id || 'unknown'} userRole=${req.user?.role || 'unknown'} requestId=${req.requestId || 'unknown'}`);
        recordSecurityEvent(req, {
            type: 'DB_EXPLORER_UNAUTHORIZED',
            severity: 'high',
            metadata: {
                code: 'DB_EXPLORER_SUPERADMIN_REQUIRED',
                path: req.path,
                userId: req.user?.id || null,
                userRole: req.user?.role || null,
            },
        }).catch(() => {});
        return res.status(403).json({ error: 'DB Explorer is restricted to Superadmins only.' });
    }

    next();
};

const dbTableGuard = (req, res, next) => {
    const table = req.params.table;
    if (!table) return next();

    if (!validateTableName(table)) {
        return res.status(400).json({ error: 'Invalid table name' });
    }

    // 1. Verificar se a tabela está na allowlist
    if (!ALLOWED_TABLES.includes(table)) {
        console.warn(`[DB EXPLORER SECURITY] Denied - TABLE_BLOCKED table=${table} companyId=${req.tenant?.companyId || 'unknown'} userId=${req.user?.id || 'unknown'} requestId=${req.requestId || 'unknown'}`);
        recordSecurityEvent(req, {
            type: 'DB_EXPLORER_TABLE_BLOCKED',
            severity: 'high',
            metadata: {
                code: 'TABLE_NOT_IN_ALLOWLIST',
                table,
                userId: req.user?.id || null,
            },
        }).catch(() => {});
        return res.status(403).json({ error: `Table '${table}' is not accessible via DB Explorer.` });
    }

    // 2. Exigir tenant context
    const companyId = requireTenantCompanyId(req, res);
    if (!companyId) return;

    next();
};

function getTenantQueryParts(table, companyId) {
    const safeTable = quoteIdentifier(table);
    let whereClause = 'WHERE company_id = $1';
    let params = [companyId];

    if (table === 'settings') {
        whereClause += ' AND company_id IS NOT NULL';
    }

    return {
        safeTable,
        whereClause,
        params
    };
}

app.get('/api/db/tables', dbExplorerGuard, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT table_name 
            FROM information_schema.tables 
            WHERE table_schema = 'public' 
            AND table_type = 'BASE TABLE'
            ORDER BY table_name;
        `);
        const dbTables = result.rows.map(row => row.table_name);
        const filteredTables = dbTables.filter(t => ALLOWED_TABLES.includes(t));
        res.json(filteredTables);
    } catch (err) {
        console.error('[DB EXPLORER ERROR]', err.message);
        res.status(500).json({ error: 'Failed to list tables' });
    }
});

app.get('/api/db/tables/:table/columns', dbExplorerGuard, dbTableGuard, validateParams(dbTableParamSchema), async (req, res) => {
    const { table } = req.params;
    try {
        const columnsResult = await pool.query(`
            SELECT column_name, data_type, is_nullable, column_default
            FROM information_schema.columns
            WHERE table_name = $1 AND table_schema = 'public'
            ORDER BY ordinal_position;
        `, [table]);

        const pkResult = await pool.query(`
            SELECT kcu.column_name
            FROM information_schema.table_constraints tco
            JOIN information_schema.key_column_usage kcu 
              ON kcu.constraint_name = tco.constraint_name
              AND kcu.table_schema = tco.table_schema
              AND kcu.table_name = tco.table_name
            WHERE tco.constraint_type = 'PRIMARY KEY' 
              AND tco.table_name = $1 
              AND tco.table_schema = 'public';
        `, [table]);

        res.json({
            columns: columnsResult.rows,
            primaryKeys: pkResult.rows.map(r => r.column_name)
        });
    } catch (err) {
        console.error('[DB EXPLORER ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch table schema' });
    }
});

app.get('/api/db/tables/:table/rows', dbExplorerGuard, dbTableGuard, validateParams(dbTableParamSchema), async (req, res) => {
    const { table } = req.params;
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
    const offset = (page - 1) * limit;
    const companyId = req.tenant.companyId;

    try {
        const { safeTable, whereClause, params } = getTenantQueryParts(table, companyId);
        const countRes = await pool.query(`SELECT COUNT(*) FROM ${safeTable} ${whereClause}`, params);
        const total = parseInt(countRes.rows[0].count);

        const dataRes = await pool.query(
            `SELECT * FROM ${safeTable} ${whereClause} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
            [...params, limit, offset]
        );

        console.log(`[DB EXPLORER SECURITY] Allowed - GET table=${table} companyId=${companyId} userId=${req.user?.id || 'unknown'} requestId=${req.requestId || 'unknown'}`);

        res.json({
            data: dataRes.rows,
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
        });
    } catch (err) {
        console.error('[DB EXPLORER ERROR]', err.message);
        res.status(500).json({ error: 'Failed to fetch table rows' });
    }
});

app.post('/api/db/tables/:table/rows', dbExplorerGuard, dbTableGuard, validateParams(dbTableParamSchema), validateBody(dbRowBodySchema), async (req, res) => {
    const { table } = req.params;
    const companyId = req.tenant.companyId;

    try {
        const data = { ...req.body, company_id: companyId };
        const keys = Object.keys(data);
        const values = Object.values(data);
        const placeholders = keys.map((_, i) => `$${i + 1}`).join(', ');
        const safeTable = quoteIdentifier(table);
        const columns = keys.map(quoteIdentifier).join(', ');

        const query = `INSERT INTO ${safeTable} (${columns}) VALUES (${placeholders}) RETURNING *`;
        const result = await pool.query(query, values);

        console.log(`[DB EXPLORER SECURITY] Allowed - POST table=${table} companyId=${companyId} userId=${req.user?.id || 'unknown'} requestId=${req.requestId || 'unknown'}`);

        res.json(result.rows[0]);
    } catch (err) {
        console.error('[DB CRUD ERROR]', err.message);
        res.status(500).json({ error: 'Failed to create record: ' + err.message });
    }
});

app.put('/api/db/tables/:table/rows/:pk_col/:pk_val', dbExplorerGuard, dbTableGuard, validateParams(dbRowParamSchema), validateBody(dbRowBodySchema), async (req, res) => {
    const { table, pk_col, pk_val } = req.params;
    const companyId = req.tenant.companyId;

    try {
        const data = { ...req.body, company_id: companyId };
        const keys = Object.keys(data);
        const values = Object.values(data);
        const safeTable = quoteIdentifier(table);
        const safePk = quoteIdentifier(pk_col);
        const setClause = keys.map((k, i) => `${quoteIdentifier(k)} = $${i + 1}`).join(', ');

        let whereClause = `WHERE ${safePk} = $${keys.length + 1} AND company_id = $${keys.length + 2}`;
        let queryParams = [...values, pk_val, companyId];

        if (table === 'settings') {
            whereClause += ' AND company_id IS NOT NULL';
        }

        const query = `UPDATE ${safeTable} SET ${setClause} ${whereClause} RETURNING *`;
        const result = await pool.query(query, queryParams);
        
        if (result.rowCount === 0) return res.status(404).json({ error: 'Record not found' });

        console.log(`[DB EXPLORER SECURITY] Allowed - PUT table=${table} companyId=${companyId} userId=${req.user?.id || 'unknown'} requestId=${req.requestId || 'unknown'}`);

        res.json(result.rows[0]);
    } catch (err) {
        console.error('[DB CRUD ERROR]', err.message);
        res.status(500).json({ error: 'Failed to update record: ' + err.message });
    }
});

app.delete('/api/db/tables/:table/rows/:pk_col/:pk_val', dbExplorerGuard, dbTableGuard, validateParams(dbRowParamSchema), async (req, res) => {
    const { table, pk_col, pk_val } = req.params;
    const companyId = req.tenant.companyId;

    try {
        let whereClause = `WHERE ${quoteIdentifier(pk_col)} = $1 AND company_id = $2`;
        if (table === 'settings') {
            whereClause += ' AND company_id IS NOT NULL';
        }
        const query = `DELETE FROM ${quoteIdentifier(table)} ${whereClause} RETURNING *`;
        const result = await pool.query(query, [pk_val, companyId]);
        
        if (result.rowCount === 0) return res.status(404).json({ error: 'Record not found' });

        console.log(`[DB EXPLORER SECURITY] Allowed - DELETE table=${table} companyId=${companyId} userId=${req.user?.id || 'unknown'} requestId=${req.requestId || 'unknown'}`);

        res.json({ success: true, deleted: result.rows[0] });
    } catch (err) {
        console.error('[DB CRUD ERROR]', err.message);
        res.status(500).json({ error: 'Failed to delete record: ' + err.message });
    }
});

// =====================================================
// INTELIGÊNCIA: FEEDBACK LOOP DE LINGUAGEM
// =====================================================

// GET /api/intelligence/fallbacks — lista fallbacks para análise
app.get('/api/intelligence/fallbacks', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;
        const resolved = req.query.resolved === 'true' ? true : false;
        const limit = Math.min(parseInt(req.query.limit) || 50, 200);
        const offset = parseInt(req.query.offset) || 0;

        const result = await pool.query(
            `SELECT id, phone_id, nome, message, intent_guess, nivel, context, resolved, created_at
             FROM fallback_logs
             WHERE resolved = $1 AND company_id = $2
             ORDER BY created_at DESC
             LIMIT $3 OFFSET $4`,
            [resolved, companyId, limit, offset]
        );

        const counts = await pool.query(
            `SELECT
               COUNT(*) FILTER (WHERE resolved = false) AS pending,
               COUNT(*) FILTER (WHERE resolved = true)  AS resolved_count,
               (SELECT COUNT(*) FROM leads WHERE company_id = $1) AS total_leads,
               COUNT(*)                                  AS total
             FROM fallback_logs
             WHERE company_id = $1`,
            [companyId]
        );

        res.json({
            fallbacks: result.rows,
            pagination: { limit, offset },
            counts: counts.rows[0]
        });
    } catch (err) {
        console.error('[Intelligence] Fallback list error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/intelligence/analyze — agrupa + chama IA + salva sugestões
app.post('/api/intelligence/analyze', validateBody(intelligenceAnalyzeSchema), async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;
        const { fallback_ids, custom_context } = req.body;
        if (!Array.isArray(fallback_ids) || fallback_ids.length === 0) {
            return res.status(400).json({ error: 'fallback_ids must be a non-empty array' });
        }

        // 1. Busca as mensagens
        const placeholders = fallback_ids.map((_, i) => `$${i + 1}`).join(',');
        const fbResult = await pool.query(
            `SELECT id, message, intent_guess, context FROM fallback_logs WHERE id IN (${placeholders}) AND company_id = $${fallback_ids.length + 1}`,
            [...fallback_ids, companyId]
        );
        const fallbacks = fbResult.rows;

        // 2. Agrupamento simples por tokens em comum (40% threshold)
        const tokenize = str => str.toLowerCase().split(/\s+/).filter(t => t.length > 2);
        const groups = [];
        const assigned = new Set();

        for (const fb of fallbacks) {
            if (assigned.has(fb.id)) continue;
            const group = [fb];
            assigned.add(fb.id);
            const tokensA = tokenize(fb.message);

            for (const other of fallbacks) {
                if (assigned.has(other.id)) continue;
                const tokensB = tokenize(other.message);
                const common = tokensA.filter(t => tokensB.includes(t)).length;
                const similarity = common / Math.min(tokensA.length, tokensB.length);
                if (similarity >= 0.4) {
                    group.push(other);
                    assigned.add(other.id);
                }
            }
            groups.push(group);
        }

        // 3. Busca config da IA e Perfil de Negócio
        const intelligenceSettingsService = buildSettingsService(pool, {
            fallbackLogger: buildSettingsRouteLogger(req, 'intelligence_analyze'),
        });
        const settingsData = await intelligenceSettingsService.loadAll({
            companyId,
            allowGlobalFallback: true,
        });
        const aiCfg = settingsData.configs?.ai?.provider_config || {};
        const businessPrompt = settingsData.configs?.ai?.business_prompt || 'Atendimento automatizado.';
        const empresa = settingsData.configs?.company?.empresa || {};

        const apiKey = aiCfg.apiKey;
        const apiUrl = aiCfg.apiUrl || 'https://openrouter.ai/api/v1/chat/completions';
        const model  = aiCfg.model  || 'meta-llama/llama-3.1-8b-instruct';

        if (!apiKey || apiKey.includes('YOUR_KEY')) {
            return res.status(400).json({ error: 'OpenRouter API key not configured in settings' });
        }

        // 4. Busca lista de intents existentes para dar contexto à IA
        const existingIntents = Object.keys(settingsData.configs?.intents || {}).join(', ');

        // 5. Para cada grupo, chama a IA e salva sugestão
        const suggestions = [];

        for (const group of groups) {
            const msgs = group.map(fb => `- "${fb.message}" (intent_guess: ${fb.intent_guess || 'nenhuma'})`).join('\n');
            const prompt = `Você é um Analista de Inteligência para um Chatbot de WhatsApp.
SUA TAREFA: Avaliar se as mensagens abaixo devem ser ensinadas ao bot ou DESCARTADAS (off-topic).

PERFIL DO NEGÓCIO:
- Nome: ${empresa.nome || 'Empresa'}
- Segmento: ${empresa.segmento || 'Serviços'}
- Instruções Atuais: ${businessPrompt}

${custom_context ? `[CONTEXTO ADICIONAL DA ANÁLISE]:\n${custom_context}\n` : ''}

CATEGORIAS PARA "ignore":
- Assuntos completamente fora do segmento do negócio.
- Curiosidades inúteis, piadas ofensivas ou testes sem sentido ("asdasd").

REGRAS DE ANÁLISE:
1. Só use "keyword" ou "intent" se a mensagem for claramente um interesse nos serviços descritos no perfil do negócio.
2. Identifique quais os gatilhos (palavras-chave) que mais representam a intenção do usuário.
3. Se a mensagem for compatível com uma intenção existente (${existingIntents}), sugira usá-la.

MENSAGENS DO GRUPO PARA ANALISAR:
${msgs}

RESPOSTA OBRIGATÓRIA EM JSON VÁLIDO:
{
  "suggestion_type": "keyword" | "intent" | "ignore",
  "target_intent": "nome_da_intent_existente_ou_null",
  "suggestion": "Explique por que é relevante para este negócio específico ou por que deve ser ignorado.",
  "payload": { "gatilhos": ["palavra1", "palavra2"] },
  "confidence": 0.95
}`;

            try {
                const aiResp = await fetch(apiUrl, {
                    method: 'POST',
                    headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        model,
                        messages: [{ role: 'user', content: prompt }],
                        max_tokens: 400,
                        temperature: 0.1
                    })
                });

                const aiData = await aiResp.json();
                const rawContent = aiData.choices?.[0]?.message?.content || '';

                // Extrai JSON da resposta (pode vir com markdown)
                const jsonMatch = rawContent.match(/\{[\s\S]*\}/);
                if (!jsonMatch) continue;

                const parsed = JSON.parse(jsonMatch[0]);
                const groupIds = group.map(fb => fb.id);

                const insertResult = await pool.query(
                    `INSERT INTO ai_suggestions
                       (fallback_ids, suggestion_type, target_intent, suggestion, payload, confidence, company_id)
                     VALUES ($1, $2, $3, $4, $5, $6, $7)
                     RETURNING *`,
                    [
                        groupIds,
                        parsed.suggestion_type || 'keyword',
                        parsed.target_intent || null,
                        parsed.suggestion || '',
                        JSON.stringify(parsed.payload || {}),
                        parseFloat(parsed.confidence) || 0.0,
                        companyId,
                    ]
                );
                suggestions.push(insertResult.rows[0]);
            } catch (aiErr) {
                console.error('[Intelligence] AI call error:', aiErr.message);
            }
        }

        res.json({ suggestions_created: suggestions.length, suggestions });
    } catch (err) {
        console.error('[Intelligence] Analyze error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/intelligence/apply/:id — aplica sugestão aprovada nos gatilhos
app.post('/api/intelligence/apply/:id', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;
        const { id } = req.params;
        if (!validateId(id)) return res.status(400).json({ error: 'Invalid ID' });

        // 1. Busca a sugestão
        const suggResult = await pool.query(
            `SELECT * FROM ai_suggestions WHERE id = $1 AND company_id = $2`, [id, companyId]
        );
        if (suggResult.rows.length === 0) return res.status(404).json({ error: 'Suggestion not found' });
        const sugg = suggResult.rows[0];

        if (sugg.applied) return res.status(409).json({ error: 'Already applied' });

        // 2. Se for keyword, aplica no settings/intents
        let applied_count = 0;
        if (sugg.suggestion_type === 'keyword' && sugg.target_intent && sugg.payload?.gatilhos) {
            const companyId = requireTenantCompanyId(req, res);
            if (!companyId) return;

            const intentResult = await settingsService.getSetting({
                companyId,
                category: 'intents',
                key: sugg.target_intent,
                allowGlobalFallback: true,
            });

            if (intentResult.found) {
                const intentData = intentResult.value;
                const existingGatilhos = intentData.gatilhos || [];
                const newGatilhos = [...new Set([...existingGatilhos, ...sugg.payload.gatilhos])];
                intentData.gatilhos = newGatilhos;

                await settingsService.upsertSetting({
                    companyId,
                    category: 'intents',
                    key: sugg.target_intent,
                    value: intentData,
                });
                await invalidateBotSettingsCache(companyId);
                applied_count = sugg.payload.gatilhos.length;
            }
        }

        // 3. Marca sugestão como aplicada
        await pool.query(
            `UPDATE ai_suggestions SET approved = true, applied = true WHERE id = $1 AND company_id = $2`, [id, companyId]
        );

        // 4. Marca os fallbacks como resolvidos
        if (Array.isArray(sugg.fallback_ids) && sugg.fallback_ids.length > 0) {
            await pool.query(
                `UPDATE fallback_logs SET resolved = true WHERE id = ANY($1) AND company_id = $2`,
                [sugg.fallback_ids, companyId]
            );
        }

        res.json({
            success: true,
            intent: sugg.target_intent,
            new_triggers_added: applied_count,
            fallbacks_resolved: sugg.fallback_ids?.length || 0
        });
    } catch (err) {
        console.error('[Intelligence] Apply error:', err.message);
        res.status(500).json({ error: err.message });
    }
});

// POST /api/intelligence/dismiss/:id — descarta sugestão sem aplicar
app.post('/api/intelligence/dismiss/:id', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;
        const { id } = req.params;
        if (!validateId(id)) return res.status(400).json({ error: 'Invalid ID' });
        await pool.query(`UPDATE ai_suggestions SET applied = false, approved = false WHERE id = $1 AND company_id = $2`, [id, companyId]);
        // marca fallbacks como resolved para tirar da fila (foram descartados)
        const sugg = await pool.query(`SELECT fallback_ids FROM ai_suggestions WHERE id=$1 AND company_id = $2`, [id, companyId]);
        if (sugg.rows[0]?.fallback_ids?.length) {
            await pool.query(`UPDATE fallback_logs SET resolved=true WHERE id=ANY($1) AND company_id = $2`, [sugg.rows[0].fallback_ids, companyId]);
        }
        await pool.query(`DELETE FROM ai_suggestions WHERE id=$1 AND company_id = $2`, [id, companyId]);
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET /api/intelligence/suggestions — lista sugestões pendentes
app.get('/api/intelligence/suggestions', async (req, res) => {
    try {
        const companyId = requireTenantCompanyId(req, res);
        if (!companyId) return;
        const result = await pool.query(
            `SELECT * FROM ai_suggestions WHERE applied = false AND company_id = $1 ORDER BY confidence DESC, created_at DESC`,
            [companyId]
        );
        res.json({ suggestions: result.rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// === HEALTH CHECK ===

app.get('/health', (req, res) => {
    res.json({ status: 'OK', message: 'API is running' });
});

// === ERROR HANDLER GLOBAL ===
app.use((err, req, res, next) => {
    if (err.message && err.message.includes('CORS')) {
        return res.status(403).json({ error: 'CORS: Origin not allowed' });
    }
    console.error('[UNHANDLED ERROR]', err);
    res.status(500).json({ error: 'Internal Server Error' });
});

if (require.main === module) {
    initializeDatabaseSchema()
        .then(() => {
            app.listen(port, () => {
                console.log(`🚀 Whatabotz API running on http://localhost:${port}`);
                console.log(`🛡️ Security: Helmet, CORS restritivo, Rate Limiting ativados`);
                dailyReportAutomationScheduler.start();
            });
        })
        .catch((err) => {
            console.error('❌ Failed to initialize API schema:', err);
            process.exit(1);
        });
}

module.exports = {
    app,
    dbExplorerGuard,
    dbTableGuard,
    ALLOWED_TABLES
};
