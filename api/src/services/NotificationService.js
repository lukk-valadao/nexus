// NotificationService.js - Gerencia conexões SSE (Server-Sent Events) multi-tenant isoladas
class NotificationService {
    constructor() {
        // Map<companyId: string, Set<Client>>
        this.clientsByTenant = new Map();
    }

    /**
     * Extrai e valida o companyId a partir do contexto da requisição autenticada.
     */
    extractCompanyId(req, explicitCompanyId = null) {
        const rawCompanyId = explicitCompanyId
            || req?.tenant?.companyId
            || req?.user?.company_id
            || req?.user?.companyId;

        if (typeof rawCompanyId === 'string' && rawCompanyId.trim()) {
            return rawCompanyId.trim();
        }
        return null;
    }

    /**
     * Adiciona um novo cliente SSE associado exclusivamente ao tenant autenticado.
     */
    addClient(req, res, explicitCompanyId = null) {
        const companyId = this.extractCompanyId(req, explicitCompanyId);

        if (!companyId) {
            console.warn('[SSE] Connection rejected: Missing or invalid companyId in authenticated tenant context');
            if (res && !res.headersSent && typeof res.status === 'function') {
                res.status(403).json({ error: 'Tenant context is required for SSE connection' });
            }
            return null;
        }

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        res.setHeader('Surrogate-Control', 'no-store');
        res.setHeader('X-Accel-Buffering', 'no');
        res.setHeader('Connection', 'keep-alive');
        if (typeof res.flushHeaders === 'function') {
            res.flushHeaders();
        }

        const clientId = `${companyId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const newClient = {
            id: clientId,
            companyId,
            res,
            req,
            heartbeat: null,
            connectedAt: new Date(),
        };

        if (!this.clientsByTenant.has(companyId)) {
            this.clientsByTenant.set(companyId, new Set());
        }
        const tenantSet = this.clientsByTenant.get(companyId);
        tenantSet.add(newClient);

        // Heartbeat (Ping) a cada 30 segundos por conexão para evitar timeout de proxy
        newClient.heartbeat = setInterval(() => {
            try {
                res.write(': keepalive\n\n');
            } catch (err) {
                console.error(`[SSE] Heartbeat failed for client ${clientId}:`, err.message);
                this.removeClient(newClient);
            }
        }, 30000);

        // Limpeza de conexão no encerramento ou erro de socket
        const cleanup = () => {
            this.removeClient(newClient);
        };

        if (req && typeof req.on === 'function') {
            req.on('close', cleanup);
            req.on('error', cleanup);
        }
        if (res && typeof res.on === 'function') {
            res.on('error', cleanup);
        }

        console.log(`[SSE] Client ${clientId} connected for tenant ${companyId}. Active in tenant: ${tenantSet.size}, Total tenants: ${this.clientsByTenant.size}`);

        // Envia confirmação inicial com escopo do tenant
        this.sendToClient(newClient, { type: 'CONNECTED', message: 'SSE connection established' });
        return newClient;
    }

    /**
     * Remove com segurança uma conexão SSE do tenant e descarta a chave do Map se vazia.
     */
    removeClient(client) {
        if (!client) return;

        if (client.heartbeat) {
            clearInterval(client.heartbeat);
            client.heartbeat = null;
        }

        const { companyId, id } = client;
        if (companyId && this.clientsByTenant.has(companyId)) {
            const tenantSet = this.clientsByTenant.get(companyId);
            tenantSet.delete(client);
            console.log(`[SSE] Client ${id} disconnected from tenant ${companyId}. Remaining: ${tenantSet.size}`);

            if (tenantSet.size === 0) {
                this.clientsByTenant.delete(companyId);
                console.log(`[SSE] Tenant ${companyId} has no active connections; cleaned up map key.`);
            }
        }
    }

    /**
     * Envia evento para um cliente específico de forma segura.
     */
    sendToClient(client, data) {
        if (!client?.res) return;
        try {
            client.res.write(`data: ${JSON.stringify(data)}\n\n`);
        } catch (err) {
            console.error(`[SSE] Error sending to client ${client.id}:`, err.message);
            this.removeClient(client);
        }
    }

    /**
     * Envia evento exclusivamente para as conexões ativas do tenant especificado.
     */
    broadcastToTenant(companyId, data) {
        const normalized = typeof companyId === 'string' ? companyId.trim() : null;
        if (!normalized) {
            console.warn('[SSE] broadcastToTenant called without valid companyId. Event dropped to prevent cross-tenant leak.');
            return false;
        }

        const tenantSet = this.clientsByTenant.get(normalized);
        if (!tenantSet || tenantSet.size === 0) {
            return false;
        }

        tenantSet.forEach((client) => {
            this.sendToClient(client, data);
        });
        return true;
    }

    /**
     * Método de broadcast compatível com roteamento estrito por tenant.
     * Rejeita e descarta eventos sem tenant para impedir vazamento global.
     */
    broadcast(arg1, arg2) {
        // Formato broadcast(companyId, data)
        if (typeof arg1 === 'string' && arg2 !== undefined) {
            return this.broadcastToTenant(arg1, arg2);
        }

        // Formato broadcast(eventObject)
        if (typeof arg1 === 'object' && arg1 !== null) {
            const dataObj = arg1;
            const companyId = dataObj.companyId
                || dataObj.company_id
                || dataObj.data?.companyId
                || dataObj.data?.company_id;

            if (companyId) {
                return this.broadcastToTenant(companyId, dataObj);
            }
            console.warn('[SSE] broadcast(object) called without identifiable companyId. Event dropped to prevent cross-tenant leak.');
            return false;
        }

        console.warn('[SSE] Invalid arguments to broadcast(). Event dropped.');
        return false;
    }

    /**
     * Retorna a quantidade de clientes ativos (por tenant ou global).
     */
    getClientCount(companyId = null) {
        if (companyId) {
            const tenantSet = this.clientsByTenant.get(String(companyId).trim());
            return tenantSet ? tenantSet.size : 0;
        }
        let total = 0;
        for (const set of this.clientsByTenant.values()) {
            total += set.size;
        }
        return total;
    }

    /**
     * Retorna a quantidade de tenants com conexões ativas.
     */
    getTenantCount() {
        return this.clientsByTenant.size;
    }

    /**
     * Limpa todas as conexões e timers (utilizado para resets em testes).
     */
    reset() {
        for (const tenantSet of this.clientsByTenant.values()) {
            for (const client of tenantSet) {
                if (client.heartbeat) {
                    clearInterval(client.heartbeat);
                    client.heartbeat = null;
                }
            }
            tenantSet.clear();
        }
        this.clientsByTenant.clear();
    }
}

const serviceInstance = new NotificationService();
serviceInstance.NotificationService = NotificationService;
module.exports = serviceInstance;
