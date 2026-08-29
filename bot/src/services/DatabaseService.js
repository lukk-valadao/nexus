const { Pool } = require('pg');
const { SessionEncryption } = require('../security/sessionEncryption');
const { createTenantSettingsStore, normalizeCompanyId } = require('./tenantSettingsStore');
const connectionStates = require('../runtime/connectionStates');

const LEGACY_CONNECTION_STATE_BY_STATUS = {
    starting: connectionStates.STARTING,
    waiting_qr: connectionStates.WAITING_QR,
    online: connectionStates.READY,
    offline: connectionStates.DISCONNECTED,
};

function deriveReadinessFromConnectionState(state) {
    switch (state) {
        case connectionStates.STARTING:
            return 'starting';
        case connectionStates.WAITING_QR:
            return 'waiting_qr';
        case connectionStates.READY:
            return 'ready';
        case connectionStates.RECOVERING:
        case connectionStates.DEGRADED:
            return 'degraded';
        case connectionStates.AUTH_FAILURE:
        case connectionStates.DISCONNECTED:
        default:
            return 'unavailable';
    }
}

function deriveHealthFromConnectionState(state) {
    switch (state) {
        case connectionStates.STARTING:
            return 'starting';
        case connectionStates.WAITING_QR:
            return 'waiting_qr';
        case connectionStates.READY:
            return 'healthy';
        case connectionStates.RECOVERING:
        case connectionStates.DEGRADED:
            return 'degraded';
        case connectionStates.AUTH_FAILURE:
        case connectionStates.DISCONNECTED:
        default:
            return 'unavailable';
    }
}

function normalizePhoneDigits(value) {
    return String(value || '').replace(/\D/g, '');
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

function createPhoneConflictError(owner) {
    const error = new Error('phone_already_in_use');
    error.code = 'PHONE_ALREADY_IN_USE';
    error.owner = owner || null;
    return error;
}

class DatabaseService {
    constructor() {
        const dbPassword = process.env.DB_PASSWORD;
        if (!dbPassword) {
            throw new Error('Missing required environment variable: DB_PASSWORD');
        }

        this.pool = new Pool({
            user: process.env.DB_USER || 'whatabotz',
            host: process.env.DB_HOST || 'db',
            database: process.env.DB_NAME || 'whatabotz_data',
            password: dbPassword,
            port: process.env.DB_PORT || 5432,
        });
        this.sessionEncryption = this.createSessionEncryption();
        this.settingsStore = createTenantSettingsStore({
            query: (text, params) => this.pool.query(text, params),
            ttlMs: Math.max(1000, Number(process.env.SETTINGS_CACHE_TTL_MS || 60_000)),
            fallbackLogger: ({ companyId, fallbackEntries }) => {
                console.warn('[BOT SETTINGS FALLBACK] Using global fallback settings', {
                    companyId,
                    fallbackKeys: fallbackEntries.map((entry) => `${entry.category}.${entry.key}`),
                });
            },
        });
    }

    async _resolveCompanyId(companyId = null) {
        const normalized = normalizeCompanyId(companyId);
        if (normalized) return normalized;
        const contextCompanyId = normalizeCompanyId(this.currentTenantCompanyId);
        if (contextCompanyId) return contextCompanyId;
        return normalizeCompanyId(
            process.env.BOT_DEFAULT_COMPANY_ID ||
            process.env.DEFAULT_COMPANY_ID
        );
    }

    _getInternalApiBaseUrl() {
        const fs = require('fs');
        const isDocker = fs.existsSync('/.dockerenv') || process.env.DB_HOST === 'db';
        return isDocker ? 'http://api:3001' : 'http://localhost:3001';
    }

    _buildInternalApiHeaders(companyId = null, extraHeaders = {}) {
        const internalApiKey = process.env.INTERNAL_API_KEY || process.env.ADMIN_API_KEY || '';
        const headers = {
            'Content-Type': 'application/json',
            'x-api-key': internalApiKey,
            'x-internal-api-key': internalApiKey,
            ...extraHeaders,
        };

        const resolvedCompanyId = normalizeCompanyId(companyId);
        if (resolvedCompanyId) {
            headers['x-tenant-id'] = resolvedCompanyId;
            headers['x-company-id'] = resolvedCompanyId;
        }

        if (process.env.BOT_INSTANCE_ID) {
            headers['x-bot-instance-id'] = process.env.BOT_INSTANCE_ID;
        }

        return headers;
    }

    createSessionEncryption() {
        try {
            return new SessionEncryption();
        } catch (error) {
            console.warn(`[SESSION SECURITY] Criptografia de sessão desativada: ${error.message}`);
            return null;
        }
    }

    encryptSessionContext(context) {
        if (!this.sessionEncryption) return context || {};
        return this.sessionEncryption.encryptJson(context || {});
    }

    decryptSessionContext(context) {
        if (!context?.__encrypted) return context || {};
        if (!this.sessionEncryption) {
            console.warn('[SESSION SECURITY] Sessão criptografada encontrada, mas SESSION_ENCRYPTION_KEY não está configurada.');
            return {};
        }
        return this.sessionEncryption.decryptJson(context);
    }

    async resolveDefaultTenantCompanyId() {
        const explicitCompanyId = normalizeCompanyId(
            process.env.BOT_DEFAULT_COMPANY_ID ||
            process.env.DEFAULT_COMPANY_ID
        );

        if (explicitCompanyId) {
            return explicitCompanyId;
        }

        return this.settingsStore.resolveDefaultCompanyId();
    }

    invalidateSettingsCache(companyId = null) {
        this.settingsStore.invalidate(companyId);
    }

    async getSettings(options = {}) {
        const companyId = normalizeCompanyId(
            options.companyId !== undefined
                ? options.companyId
                : await this.resolveDefaultTenantCompanyId()
        );
        const allowGlobalFallback = options.allowGlobalFallback !== false;
        const result = await this.settingsStore.loadAll({
            companyId,
            allowGlobalFallback,
            useCache: options.useCache !== false,
        });

        return result.configs;
    }

    async getSettingValue(category, key, options = {}) {
        const companyId = normalizeCompanyId(
            options.companyId !== undefined
                ? options.companyId
                : await this.resolveDefaultTenantCompanyId()
        );
        const result = await this.settingsStore.getSetting({
            companyId,
            category,
            key,
            allowGlobalFallback: options.allowGlobalFallback !== false,
            required: options.required === true,
        });
        return result.value;
    }

    async saveLead(lead, companyId = null) {
        const resolvedCompanyId = await this._resolveCompanyId(companyId);
        const { nome, telefone, email, tipo_fluxo, protocolo, historico_resumo, ...detalhes } = lead;
        
        // Usamos o telefone como ID único do Lead (Perfil de Contato)
        const leadId = telefone;

        const leadQuery = `
            INSERT INTO leads (id, nome, telefone, email, company_id)
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (id, company_id) DO UPDATE SET
                nome = EXCLUDED.nome,
                email = EXCLUDED.email,
                company_id = COALESCE(EXCLUDED.company_id, leads.company_id),
                salvo_em = CURRENT_TIMESTAMP,
                oculto = false
        `;
        const leadValues = [leadId, nome, telefone, email, resolvedCompanyId];

        const requestQuery = `
            INSERT INTO requests (lead_id, tipo_fluxo, protocolo, detalhes, historico_resumo, company_id)
            VALUES ($1, $2, $3, $4, $5, $6)
        `;
        const requestValues = [
            leadId, tipo_fluxo, protocolo, 
            JSON.stringify(detalhes || {}), 
            JSON.stringify(historico_resumo || []),
            resolvedCompanyId,
        ];

        try {
            await this.pool.query(leadQuery, leadValues);
            await this.pool.query(requestQuery, requestValues);
        } catch (error) {
            console.error('Erro ao salvar lead/request no DB:', error);
        }
    }

    async updateMetrics(metrics, companyId = null) {
        const resolvedCompanyId = await this._resolveCompanyId(companyId);
        const today = new Date().toISOString().split('T')[0];
        const query = `
            INSERT INTO metrics (date, company_id, total_mensagens, respostas_corretas, fallbacks_acionados, fluxos_concluidos, comandos_globais, ia_requests, intencoes_nao_mapeadas)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            ON CONFLICT (date, company_id) DO UPDATE SET
                total_mensagens = metrics.total_mensagens + EXCLUDED.total_mensagens,
                respostas_corretas = metrics.respostas_corretas + EXCLUDED.respostas_corretas,
                fallbacks_acionados = metrics.fallbacks_acionados + EXCLUDED.fallbacks_acionados,
                fluxos_concluidos = metrics.fluxos_concluidos + EXCLUDED.fluxos_concluidos,
                comandos_globais = metrics.comandos_globais + EXCLUDED.comandos_globais,
                ia_requests = metrics.ia_requests + EXCLUDED.ia_requests,
                intencoes_nao_mapeadas = (SELECT jsonb_agg(DISTINCT elem) FROM jsonb_array_elements(metrics.intencoes_nao_mapeadas || EXCLUDED.intencoes_nao_mapeadas) elem),
                ultima_coleta = CURRENT_TIMESTAMP
        `;

        const values = [
            today,
            resolvedCompanyId,
            metrics.total_mensagens || 0,
            metrics.respostas_corretas || 0,
            metrics.fallbacks_acionados || 0,
            metrics.fluxos_concluidos || 0,
            metrics.comandos_globais || 0,
            metrics.ia_requests || 0,
            JSON.stringify(metrics.intencoes_nao_mapeadas || [])
        ];

        try {
            await this.pool.query(query, values);
        } catch (error) {
            console.error('Erro ao atualizar métricas no DB:', error);
        }
    }

    async saveSession(phone_id, estado, companyId = null, botInstanceId = null) {
         const resolvedCompanyId = await this._resolveCompanyId(companyId);
         const resolvedBotInstanceId = String(
            botInstanceId ||
            estado?.__tenant?.botInstanceId ||
            process.env.BOT_INSTANCE_ID ||
            'default'
         ).trim();
         const query = `
            INSERT INTO sessions (phone_id, company_id, bot_instance_id, nome, etapa, fluxo_atual, passo_atual, contexto, aguardando_validacao, contador_fallback, servico_selecionado, protocolo_atual)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            ON CONFLICT (phone_id, company_id, bot_instance_id) DO UPDATE SET
                nome = EXCLUDED.nome,
                etapa = EXCLUDED.etapa,
                fluxo_atual = EXCLUDED.fluxo_atual,
                passo_atual = EXCLUDED.passo_atual,
                contexto = EXCLUDED.contexto,
                aguardando_validacao = EXCLUDED.aguardando_validacao,
                contador_fallback = EXCLUDED.contador_fallback,
                servico_selecionado = EXCLUDED.servico_selecionado,
                protocolo_atual = EXCLUDED.protocolo_atual,
                updated_at = CURRENT_TIMESTAMP
         `;
         const values = [
             phone_id, resolvedCompanyId, resolvedBotInstanceId, estado.nome, estado.etapa, estado.fluxo_atual, estado.passo_atual,
             JSON.stringify(this.encryptSessionContext(estado.contexto || {})), estado.aguardando_validacao, estado.contador_fallback,
             estado.servico_selecionado, estado.protocolo_atual
         ];
         try {
             await this.pool.query(query, values);
         } catch (error) {
             console.error('Erro ao salvar sessão no DB:', error);
         }
    }

    async getSession(phone_id, companyId = null, botInstanceId = null) {
         try {
             const resolvedCompanyId = await this._resolveCompanyId(companyId);
             const resolvedBotInstanceId = String(botInstanceId || process.env.BOT_INSTANCE_ID || 'default').trim();
             if (!resolvedCompanyId) return null;
             const result = await this.pool.query(
                'SELECT * FROM sessions WHERE phone_id = $1 AND company_id = $2 AND bot_instance_id = $3',
                [phone_id, resolvedCompanyId, resolvedBotInstanceId]
             );
             if (result.rows.length > 0) {
                 const session = result.rows[0];
                 session.contexto = this.decryptSessionContext(session.contexto);
                 return session;
             }
             return null;
         } catch (error) {
             console.error('Erro ao obter sessão do DB:', error);
             return null;
         }
    }
    
    // Método para migrar configs antigas para o DB caso ele esteja vazio
    async populateSettingsIfEmpty(oldConfigs) {
        const res = await this.pool.query('SELECT count(*) FROM settings');
        if (parseInt(res.rows[0].count) === 0) {
            console.log('🔄 DB settings vazio. Inserindo configs baseados em JSON...');
            for (const category in oldConfigs) {
                if(category === "company" || category === "menu" || category === "services" || category === "intents"){
                     // These categories have flat structure mostly, or specific format.
                     for (const key in oldConfigs[category]){
                         await this.pool.query('INSERT INTO settings (category, key, value) VALUES ($1, $2, $3)', [category, key, JSON.stringify(oldConfigs[category][key])]);
                     }
                } else if (category === "flows" || category === "triggers" || category === "messages"){
                     // Nested structures
                     for (const subcategory in oldConfigs[category]){
                          await this.pool.query('INSERT INTO settings (category, key, value) VALUES ($1, $2, $3)', [category, subcategory, JSON.stringify(oldConfigs[category][subcategory])]);
                     }
                }
            }
            console.log('✅ DB seeds aplicados.');
        }
    }

    async updateBotStatus(status, qr_code = null, options = {}) {
        const companyId = await this._resolveCompanyId(options.companyId);
        const botInstanceId = String(options.botInstanceId || process.env.BOT_INSTANCE_ID || 'default').trim();
        const connectionState = String(
            options.connectionState ||
            LEGACY_CONNECTION_STATE_BY_STATUS[status] ||
            connectionStates.DISCONNECTED
        ).trim();
        const qrRequired = options.qrRequired === true || connectionState === connectionStates.WAITING_QR;
        const health = options.health || deriveHealthFromConnectionState(connectionState);
        const runtime = String(options.runtime || 'message-router').trim();
        const sessionPath = options.sessionPath ? String(options.sessionPath).trim() : null;
        const internalPort = Number.isInteger(options.internalPort) ? options.internalPort : Number.parseInt(options.internalPort, 10) || null;
        const internalHost = options.internalHost ? String(options.internalHost).trim() : null;
        const readiness = deriveReadinessFromConnectionState(connectionState);
        const stateChangedAt = options.stateChangedAt ? new Date(options.stateChangedAt) : new Date();
        const lastHeartbeatAt = options.lastHeartbeatAt ? new Date(options.lastHeartbeatAt) : new Date();
        const recoveryAttempts = Number.isInteger(options.recoveryAttempts) ? options.recoveryAttempts : 0;
        const lastRecoveryAt = options.lastRecoveryAt ? new Date(options.lastRecoveryAt) : null;
        const sessionCorrupted = options.sessionCorrupted === true;

        const values = [
            companyId,
            botInstanceId,
            status,
            qr_code,
            qrRequired,
            health,
            runtime,
            sessionPath,
            internalPort,
            internalHost,
            readiness,
            connectionState,
            stateChangedAt,
            lastHeartbeatAt,
            recoveryAttempts,
            lastRecoveryAt,
            sessionCorrupted,
        ];

        const query = `
            INSERT INTO bot_status (
                company_id,
                bot_instance_id,
                status,
                qr_code,
                qr_required,
                health,
                runtime,
                session_path,
                internal_port,
                internal_host,
                readiness,
                connection_state,
                state_changed_at,
                last_seen,
                last_heartbeat_at,
                last_update,
                recovery_attempts,
                last_recovery_at,
                session_corrupted
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, CURRENT_TIMESTAMP, $14, CURRENT_TIMESTAMP, $15, $16, $17)
            ON CONFLICT (company_id, bot_instance_id) DO UPDATE SET
                status = EXCLUDED.status,
                qr_code = EXCLUDED.qr_code,
                qr_required = EXCLUDED.qr_required,
                health = EXCLUDED.health,
                runtime = EXCLUDED.runtime,
                session_path = EXCLUDED.session_path,
                internal_port = EXCLUDED.internal_port,
                internal_host = EXCLUDED.internal_host,
                readiness = EXCLUDED.readiness,
                connection_state = EXCLUDED.connection_state,
                state_changed_at = EXCLUDED.state_changed_at,
                last_seen = CURRENT_TIMESTAMP,
                last_heartbeat_at = EXCLUDED.last_heartbeat_at,
                last_update = CURRENT_TIMESTAMP,
                recovery_attempts = EXCLUDED.recovery_attempts,
                last_recovery_at = EXCLUDED.last_recovery_at,
                session_corrupted = EXCLUDED.session_corrupted
        `;

        try {
            await this.pool.query(query, values);
        } catch (error) {
            const fallbackQuery = qr_code
                ? 'UPDATE bot_status SET status = $1, qr_code = $2, last_update = CURRENT_TIMESTAMP WHERE id = 1'
                : 'UPDATE bot_status SET status = $1, qr_code = NULL, last_update = CURRENT_TIMESTAMP WHERE id = 1';
            const fallbackValues = qr_code ? [status, qr_code] : [status];
            try {
                await this.pool.query(fallbackQuery, fallbackValues);
            } catch (fallbackError) {
                console.error('Erro ao atualizar status do bot no DB:', fallbackError);
            }
            console.warn('[BOT STATUS] Falling back to legacy bot_status shape:', error.message);
        }
    }

    async getBotStatus(options = {}) {
        try {
            const companyId = await this._resolveCompanyId(options.companyId);
            const botInstanceId = String(options.botInstanceId || process.env.BOT_INSTANCE_ID || 'default').trim();
            const result = await this.pool.query(
                `SELECT *
                   FROM bot_status
                  WHERE company_id = $1
                    AND bot_instance_id = $2
                  ORDER BY last_update DESC
                  LIMIT 1`,
                [companyId, botInstanceId]
            );
            return result.rows[0] || null;
        } catch (error) {
            try {
                const result = await this.pool.query('SELECT * FROM bot_status WHERE id = 1');
                return result.rows[0] || null;
            } catch (fallbackError) {
                console.error('Erro ao obter status do bot do DB:', fallbackError);
                return null;
            }
        }
    }

    async getProfessionals(activeOnly = true, companyId = null) {
        try {
            const normalizedCompanyId = await this._resolveCompanyId(companyId);
            const params = [];
            let query = `
                SELECT p.*
                  FROM professionals p
                  INNER JOIN users u ON u.professional_id = p.id
                 WHERE u.role = 'professional'
            `;

            if (activeOnly) {
                query += ' AND u.active = true AND p.active = true';
            }

            if (normalizedCompanyId) {
                params.push(normalizedCompanyId);
                query += ` AND p.company_id = $${params.length}`;
            } else {
                return [];
            }

            query += ' ORDER BY p.name ASC';
            const result = await this.pool.query(query, params);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter profissionais do DB:', error.message);
            return [];
        }
    }

    async getProfessionalByWhatsApp(phoneIdOrNumber, companyId = null) {
        try {
            const candidates = buildPhoneCandidates(String(phoneIdOrNumber || '').replace('@c.us', ''));
            if (!candidates.length) return null;
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return null;

            const query = `
                SELECT
                    p.id,
                    p.name,
                    p.role,
                    p.phone,
                    p.whatsapp_number,
                    p.active,
                    u.id AS user_id,
                    u.name AS user_name,
                    u.role AS user_role,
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
                LIMIT 1
            `;

            const result = await this.pool.query(query, [candidates, resolvedCompanyId]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Erro ao obter profissional pelo WhatsApp:', error.message);
            return null;
        }
    }

    async findPhoneOwner(phoneIdOrNumber, { excludeCustomerPhoneId = null, excludeProfessionalId = null, companyId = null } = {}) {
        const candidates = buildPhoneCandidates(phoneIdOrNumber);
        if (!candidates.length) return null;
        const resolvedCompanyId = await this._resolveCompanyId(companyId);
        if (!resolvedCompanyId) return null;

        try {
            const customerQuery = `
                SELECT
                    'customer' AS owner_type,
                    c.phone_id AS owner_id,
                    c.name AS owner_name,
                    c.whatsapp AS owner_phone
                FROM customers c
                WHERE (
                    regexp_replace(COALESCE(c.whatsapp, ''), '\\D', '', 'g') = ANY($1::text[])
                    OR (
                        c.phone_id LIKE '%@c.us'
                        AND regexp_replace(c.phone_id, '\\D', '', 'g') = ANY($1::text[])
                    )
                )
                  AND c.company_id = $3
                  AND ($2::text IS NULL OR c.phone_id <> $2)
                LIMIT 1
            `;
            const customerRes = await this.pool.query(customerQuery, [candidates, excludeCustomerPhoneId, resolvedCompanyId]);
            if (customerRes.rowCount > 0) {
                return customerRes.rows[0];
            }

            const professionalQuery = `
                SELECT
                    'professional' AS owner_type,
                    p.id AS owner_id,
                    p.name AS owner_name,
                    COALESCE(NULLIF(p.whatsapp_number, ''), NULLIF(p.phone, '')) AS owner_phone
                FROM professionals p
                WHERE regexp_replace(COALESCE(NULLIF(p.whatsapp_number, ''), NULLIF(p.phone, ''), ''), '\\D', '', 'g') = ANY($1::text[])
                  AND p.company_id = $3
                  AND ($2::text IS NULL OR p.id <> $2)
                LIMIT 1
            `;
            const professionalRes = await this.pool.query(professionalQuery, [candidates, excludeProfessionalId, resolvedCompanyId]);
            return professionalRes.rows[0] || null;
        } catch (error) {
            console.error('Erro ao verificar dono do telefone:', error.message);
            throw error;
        }
    }

    async assertPhoneAvailable(phoneIdOrNumber, options = {}) {
        const owner = await this.findPhoneOwner(phoneIdOrNumber, options);
        if (owner) {
            throw createPhoneConflictError(owner);
        }
        return true;
    }

    async authenticateProfessionalSession(phoneIdOrNumber, password, companyId = null) {
        const axios = require('axios');
        const resolvedCompanyId = await this._resolveCompanyId(companyId);
        const apiBaseUrl = this._getInternalApiBaseUrl();

        try {
            const response = await axios.post(`${apiBaseUrl}/api/internal/professionals/authenticate`, {
                phone: String(phoneIdOrNumber || '').replace('@c.us', ''),
                password,
            }, {
                headers: this._buildInternalApiHeaders(resolvedCompanyId),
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

    async getProfessionalFinanceSummary(professionalId, startDate, endDate, companyId = null) {
        const axios = require('axios');
        const resolvedCompanyId = await this._resolveCompanyId(companyId);
        const apiBaseUrl = this._getInternalApiBaseUrl();

        try {
            const response = await axios.get(`${apiBaseUrl}/api/internal/professionals/${encodeURIComponent(professionalId)}/finance-summary`, {
                params: {
                    startDate,
                    endDate,
                },
                headers: this._buildInternalApiHeaders(resolvedCompanyId, { Accept: 'application/json' }),
                timeout: 4000,
            });
            return response.data || null;
        } catch (error) {
            console.error('Erro ao obter faturamento do profissional via API:', error.response?.data || error.message);
            throw error;
        }
    }

    async getServices(activeOnly = true, companyId = null) {
        try {
            const normalizedCompanyId = await this._resolveCompanyId(companyId);
            const params = [];
            let query = 'SELECT * FROM services WHERE 1 = 1';

            if (activeOnly) {
                query += ' AND active = true';
            }

            if (normalizedCompanyId) {
                params.push(normalizedCompanyId);
                query += ` AND company_id = $${params.length}`;
            } else {
                return [];
            }

            query += ' ORDER BY category ASC, name ASC';
            const result = await this.pool.query(query, params);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter serviços do DB:', error.message);
            return [];
        }
    }

    async getProducts(activeOnly = true, companyId = null) {
        try {
            // Aliasing selling_price -> price para compatibilidade com o bot
            const normalizedCompanyId = await this._resolveCompanyId(companyId);
            const params = [];
            let query = 'SELECT *, selling_price as price FROM products WHERE 1 = 1';

            if (activeOnly) {
                query += ' AND active = true AND show_in_bot = true AND stock_quantity > 0';
            }

            if (normalizedCompanyId) {
                params.push(normalizedCompanyId);
                query += ` AND company_id = $${params.length}`;
            } else {
                return [];
            }

            query += ' ORDER BY name ASC';
            const result = await this.pool.query(query, params);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter produtos do DB:', error.message);
            return [];
        }
    }

    async getAppointmentsByDateRange(dateFrom, dateTo, { professionalId = null, statuses = ['scheduled', 'confirmed'], companyId = null } = {}) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return [];
            const params = [dateFrom, dateTo, statuses, resolvedCompanyId];
            let query = `
                SELECT *
                FROM appointments
                WHERE appointment_date BETWEEN $1 AND $2
                  AND status = ANY($3)
                  AND company_id = $4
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

    async getBlockedSlotsByDateRange(dateFrom, dateTo, { professionalId = null, companyId = null } = {}) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return [];
            const params = [dateFrom, dateTo, resolvedCompanyId];
            let query = `
                SELECT *
                FROM blocked_slots
                WHERE appointment_date BETWEEN $1 AND $2
                  AND active = true
                  AND company_id = $3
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

    async countActiveAppointmentsByPhone(phoneId, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return 0;
            const result = await this.pool.query(
                `SELECT COUNT(*)::int AS total
                 FROM appointments
                 WHERE phone_id = $1
                   AND company_id = $2
                   AND status IN ('scheduled', 'confirmed')
                   AND appointment_date >= CURRENT_DATE`,
                [phoneId, resolvedCompanyId]
            );
            return result.rows[0]?.total || 0;
        } catch (error) {
            console.error('Erro ao contar agendamentos ativos por telefone:', error.message);
            return 0;
        }
    }

    async createAppointment(appointment) {
        const axios = require('axios');
        const apiBaseUrl = this._getInternalApiBaseUrl();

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

        // Se não houver profissional selecionado, indica preferência "Tanto faz" para processamento no backend
        if (!payload.professional_id) {
            payload.professional_preference = 'any';
        }

        try {
            const response = await axios.post(`${apiBaseUrl}/api/appointments`, payload, {
                headers: this._buildInternalApiHeaders(payload.company_id)
            });
            return response.data;
        } catch (error) {
            console.error('Erro ao criar agendamento via API contábil:', error.response?.data || error.message);
            throw error;
        }
    }

    // ================================================
    // FEEDBACK LOOP — registra fallbacks para análise
    // ================================================
    // ================================================
    // CUSTOMERS — Gerenciamento de Clientes (Área do Cliente)
    // ================================================
    async getCustomer(phoneId, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return null;
            const result = await this.pool.query('SELECT * FROM customers WHERE phone_id = $1 AND company_id = $2', [phoneId, resolvedCompanyId]);
            return result.rows[0] || null;
        } catch (error) {
            console.error('Erro ao obter cliente do DB:', error.message);
            return null;
        }
    }

    async saveCustomer(customer, companyId = null) {
        const resolvedCompanyId = await this._resolveCompanyId(companyId || customer.company_id);
        if (!resolvedCompanyId) {
            throw new Error('Tenant context is required to save customer');
        }
        const { phone_id, name, email, password_hash, whatsapp, preferences = {}, metadata = {} } = customer;
        const query = `
            INSERT INTO customers (phone_id, company_id, name, email, password_hash, whatsapp, preferences, metadata)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
            ON CONFLICT (phone_id, company_id) DO UPDATE SET
                name = EXCLUDED.name,
                email = EXCLUDED.email,
                password_hash = COALESCE(EXCLUDED.password_hash, customers.password_hash),
                whatsapp = COALESCE(EXCLUDED.whatsapp, customers.whatsapp),
                preferences = customers.preferences || EXCLUDED.preferences,
                metadata = customers.metadata || EXCLUDED.metadata,
                updated_at = CURRENT_TIMESTAMP
            RETURNING *
        `;
        try {
            if (whatsapp) {
                await this.assertPhoneAvailable(whatsapp, { excludeCustomerPhoneId: phone_id, companyId: resolvedCompanyId });
            }
            const result = await this.pool.query(query, [phone_id, resolvedCompanyId, name, email, password_hash, whatsapp, JSON.stringify(preferences), JSON.stringify(metadata)]);
            return result.rows[0];
        } catch (error) {
            console.error('Erro ao salvar cliente no DB:', error.message);
            throw error;
        }
    }

    async updateCustomerPreference(phoneId, style, companyId = null) {
        const resolvedCompanyId = await this._resolveCompanyId(companyId);
        if (!resolvedCompanyId) return;
        const query = `
            UPDATE customers 
            SET preferences = jsonb_set(COALESCE(preferences, '{}'::jsonb), '{preferred_styles}', 
                COALESCE(preferences->'preferred_styles', '[]'::jsonb) || jsonb_build_array($2::text))
            WHERE phone_id = $1 AND company_id = $3
        `;
        try {
            await this.pool.query(query, [phoneId, style, resolvedCompanyId]);
        } catch (error) {
            console.error('Erro ao atualizar preferência do cliente:', error.message);
        }
    }

    async saveFallbackLog({ phone_id, nome, message, intent_guess = null, nivel = 1, context = {}, company_id = null }) {
        try {
            const safeContext = {
                etapa:              context.etapa || null,
                fluxo_atual:        context.fluxo_atual || null,
                ultima_intencao:    context.ultima_intencao || null,
                historico_resumido: Array.isArray(context.historico_resumido)
                                      ? context.historico_resumido.slice(-3)
                                      : []
            };

            await this.pool.query(
                `INSERT INTO fallback_logs (phone_id, company_id, nome, message, intent_guess, nivel, context)
                 VALUES ($1, $2, $3, $4, $5, $6, $7)`,
                [phone_id, await this._resolveCompanyId(company_id), nome || 'Desconhecido', message, intent_guess, nivel, JSON.stringify(safeContext)]
            );
        } catch (error) {
            // Silencioso — não deve interromper o fluxo do bot
            console.error('[FallbackLog] Erro ao registrar:', error.message);
        }
    }

    async getUserActiveAppointments(phoneId, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return [];
            const query = `
                SELECT * FROM appointments 
                WHERE phone_id = $1 
                  AND company_id = $2
                  AND status IN ('scheduled', 'confirmed') 
                  AND appointment_date >= CURRENT_DATE 
                ORDER BY appointment_date ASC, appointment_time ASC
            `;
            const result = await this.pool.query(query, [phoneId, resolvedCompanyId]);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter agendamentos ativos do cliente:', error.message);
            return [];
        }
    }

    async getProfessionalAppointmentsForDate(professionalId, date, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return [];
            const query = `
                SELECT *
                FROM appointments
                WHERE professional_id = $1
                  AND appointment_date = $2
                  AND company_id = $3
                  AND status IN ('scheduled', 'confirmed', 'waiting', 'calling', 'in_progress')
                ORDER BY appointment_time ASC
            `;
            const result = await this.pool.query(query, [professionalId, date, resolvedCompanyId]);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter agenda do profissional por data:', error.message);
            return [];
        }
    }

    async getProfessionalAppointmentsByDateRange(professionalId, startDate, endDate, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return [];
            const query = `
                SELECT *
                FROM appointments
                WHERE professional_id = $1
                  AND appointment_date BETWEEN $2 AND $3
                  AND company_id = $4
                  AND status IN ('scheduled', 'confirmed', 'waiting', 'calling', 'in_progress')
                ORDER BY appointment_date ASC, appointment_time ASC
            `;
            const result = await this.pool.query(query, [professionalId, startDate, endDate, resolvedCompanyId]);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter agenda do profissional por período:', error.message);
            return [];
        }
    }

    async getProfessionalUpcomingAppointments(professionalId, limit = 5, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return [];
            const query = `
                SELECT *
                FROM appointments
                WHERE professional_id = $1
                  AND company_id = $2
                  AND status IN ('scheduled', 'confirmed', 'waiting', 'calling', 'in_progress')
                  AND (
                    appointment_date > CURRENT_DATE OR
                    (appointment_date = CURRENT_DATE AND appointment_time >= CURRENT_TIME)
                  )
                ORDER BY appointment_date ASC, appointment_time ASC
                LIMIT $3
            `;
            const result = await this.pool.query(query, [professionalId, resolvedCompanyId, limit]);
            return result.rows;
        } catch (error) {
            console.error('Erro ao obter próximos agendamentos do profissional:', error.message);
            return [];
        }
    }

    async getLastCompletedAppointmentByPhone(phoneId, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return null;
            const query = `
                SELECT
                    a.id,
                    a.phone_id,
                    a.customer_name,
                    a.service_id,
                    a.service_name,
                    a.professional_id,
                    a.professional_name,
                    a.appointment_date,
                    a.appointment_time,
                    s.name AS last_service_name,
                    p.name AS last_professional_name,
                    COALESCE(p.active, false) AS last_professional_active
                FROM appointments a
                LEFT JOIN services s ON s.id::text = a.service_id::text
                LEFT JOIN professionals p ON p.id = a.professional_id
                WHERE a.phone_id = $1
                  AND a.company_id = $2
                  AND a.status = 'completed'
                ORDER BY a.appointment_date DESC, a.appointment_time DESC, a.created_at DESC
                LIMIT 1
            `;
            const result = await this.pool.query(query, [phoneId, resolvedCompanyId]);
            if (result.rowCount === 0) return null;

            const row = result.rows[0];
            return {
                appointment_id: row.id,
                phone_id: row.phone_id,
                customer_name: row.customer_name,
                last_service: {
                    id: row.service_id || null,
                    name: row.last_service_name || row.service_name || null,
                },
                last_professional: {
                    id: row.professional_id || null,
                    name: row.last_professional_name || row.professional_name || null,
                    active: Boolean(row.professional_id) && Boolean(row.last_professional_active),
                },
                appointment_date: row.appointment_date,
                appointment_time: row.appointment_time,
            };
        } catch (error) {
            console.error('Erro ao obter último atendimento concluído por telefone:', error.message);
            return null;
        }
    }

    async updateCustomerData(phoneId, data, companyId = null) {
        const resolvedCompanyId = await this._resolveCompanyId(companyId);
        if (!resolvedCompanyId) return null;
        const { name, email, password_hash, new_phone_id, whatsapp, late_cancellations, blocked_from_booking } = data;
        let query = 'UPDATE customers SET updated_at = CURRENT_TIMESTAMP';
        const values = [phoneId, resolvedCompanyId];
        let count = 3;

        if (name) {
            query += `, name = $${count++}`;
            values.push(name);
        }
        if (email) {
            query += `, email = $${count++}`;
            values.push(email);
        }
        if (password_hash) {
            query += `, password_hash = $${count++}`;
            values.push(password_hash);
        }
        
        if (whatsapp) {
            await this.assertPhoneAvailable(whatsapp, { excludeCustomerPhoneId: phoneId });
            query += `, whatsapp = $${count++}`;
            values.push(whatsapp);
        }

        if (late_cancellations !== undefined) {
            query += `, late_cancellations = $${count++}`;
            values.push(late_cancellations);
        }

        if (blocked_from_booking !== undefined) {
            query += `, blocked_from_booking = $${count++}`;
            values.push(blocked_from_booking);
        }

        // Se o telefone mudar, precisamos ter cuidado pois ele é a PK
        if (new_phone_id) {
            query += `, phone_id = $${count++}`;
            values.push(new_phone_id);
        }

        query += ' WHERE phone_id = $1 AND company_id = $2 RETURNING *';

        try {
            const result = await this.pool.query(query, values);
            return result.rows[0];
        } catch (error) {
            console.error('Erro ao atualizar dados do cliente:', error.message);
            throw error;
        }
    }

    async cancelAppointment(appointmentId, cancelledBy = 'sistema', companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return null;

            const axios = require('axios');
            const apiBaseUrl = this._getInternalApiBaseUrl();

            // 1. Call API to update status to cancelled (which deletes financials, invalidates cache, enqueues aggregation job)
            await axios.patch(
                `${apiBaseUrl}/api/appointments/${appointmentId}/status`,
                { status: 'cancelled' },
                {
                    headers: this._buildInternalApiHeaders(resolvedCompanyId)
                }
            );

            // 2. Update notes via raw SQL (non-metrics-impacting metadata)
            const query = `
                UPDATE appointments 
                SET notes = jsonb_set(notes, '{cancelled_by}', $2::jsonb),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = $1 
                  AND company_id = $3
                RETURNING *
            `;
            const result = await this.pool.query(query, [appointmentId, JSON.stringify(cancelledBy), resolvedCompanyId]);
            return result.rows[0];
        } catch (error) {
            console.error('Erro ao cancelar agendamento:', error.message);
            throw error;
        }
    }

    async rescheduleAppointment(appointmentId, { appointment_date, appointment_time, end_time, duration_min, professional_id }, companyId = null) {
        try {
            const resolvedCompanyId = await this._resolveCompanyId(companyId);
            if (!resolvedCompanyId) return null;

            const axios = require('axios');
            const apiBaseUrl = this._getInternalApiBaseUrl();

            const payload = {
                appointment_date,
                appointment_time,
                end_time,
                duration_min,
                professional_id
            };

            const response = await axios.patch(
                `${apiBaseUrl}/api/appointments/${appointmentId}`,
                payload,
                {
                    headers: this._buildInternalApiHeaders(resolvedCompanyId)
                }
            );

            return response.data;
        } catch (error) {
            console.error('Erro ao reagendar agendamento:', error.response?.data || error.message);
            throw error;
        }
    }
}

module.exports = new DatabaseService();
