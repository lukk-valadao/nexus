/**
 * messageRouter.js
 * Ponto de entrada lógico para mensagens recebidas.
 * Gerencia o enfileiramento linear por usuário e executa a pipeline de processamento.
 */

const MessagePipeline = require('./messagePipeline');
const { ProtectedStages } = require('../state/stateTypes');
const CommandHandler = require('../commands/commandHandler');
const NotificationBridge = require('../services/NotificationBridge');
const db = require('../services/DatabaseService');
const { BotTenantContext } = require('../tenant/BotTenantContext');

class MessageRouter {
  /**
   * @param {SessionManager} sessionManager
   * @param {ConversationStateMachine} stateMachine
   * @param {PromptGuardWrapper} promptGuard
   * @param {NotificationBridge} [notificationBridge]
   */
  constructor(sessionManager, stateMachine, promptGuard, notificationBridge, options = {}) {
    this.sessionManager = sessionManager;
    this.stateMachine = stateMachine;
    this.promptGuard = promptGuard;
    this.notificationBridge = notificationBridge || new NotificationBridge();
    this.commandHandler = new CommandHandler(this.notificationBridge);
    this.filas_processamento = new Map();
    this.loader = options.loader || null;
    this.tenantContext = options.tenantContext || new BotTenantContext({ loader: this.loader });
    this.dbService = options.dbService || sessionManager?.dbService || db;
  }

  /**
   * Processa uma mensagem de forma linearizada por usuário.
   * @param {Object} msg - Mensagem recebida do WhatsApp.
   * @param {Object} client - Cliente WhatsApp.
   * @returns {Promise<Object>} Resposta final gerada pelo processamento da pipeline.
   */
  async process(msg, client) {
    if (!msg || !msg.from) return;
    const tenant = await this.tenantContext.create({ phone: msg.from });
    const userId = tenant.sessionKey;

    // Garante que o processamento para este usuário seja sequencial (anti race conditions)
    if (!this.filas_processamento.has(userId)) {
      this.filas_processamento.set(userId, Promise.resolve());
    }

    const task = async () => {
      try {
        return await this._executePipeline(msg, client, tenant);
      } catch (err) {
        console.error(`[MessageRouter] Erro ao processar mensagem do usuário ${userId}:`, err);
        throw err;
      }
    };

    const nextPromise = this.filas_processamento.get(userId).then(task, task);
    this.filas_processamento.set(userId, nextPromise);

    return nextPromise;
  }

  /**
   * Monta e executa a pipeline de processamento para a mensagem.
   * @private
   */
  async _executePipeline(msg, client, tenant) {
    const pipeline = new MessagePipeline();
    const configs = tenant.configs || (this.loader
      ? await this.loader.loadAll({ companyId: tenant.companyId })
      : { __tenant: { companyId: tenant.companyId, source: 'router-runtime' } });
    const context = {
      message: {
        body: msg.body || '',
        from: msg.from,
        raw: msg
      },
      client,
      sessionManager: this.sessionManager,
      stateMachine: this.stateMachine,
      promptGuard: this.promptGuard,
      tenant,
      configs,
      services: {
        db: this.dbService,
      },
      session: null,
      response: null
    };

    // 1. Middleware de Sanitização/Normalização básica
    pipeline.use(async (ctx, next) => {
      ctx.message.body = ctx.message.body.trim();
      return await next();
    });

    // 2. Middleware do PromptGuard (Segurança de IA contra injeções)
    pipeline.use(async (ctx, next) => {
      if (ctx.promptGuard) {
        const check = ctx.promptGuard.check(ctx.message.body, ctx.message.from);
        if (check.isInjection) {
          ctx.response = {
            responseText: 'Não consegui processar essa mensagem por segurança. Reenvie de forma simples.',
            aborted: true
          };
          return ctx.response;
        }
      }
      return await next();
    });

    // 3. Middleware de Carregamento e Persistência de Sessão
    pipeline.use(async (ctx, next) => {
      ctx.session = await ctx.sessionManager.loadSession({
        phone: ctx.message.from,
        companyId: ctx.tenant.companyId,
        botInstanceId: ctx.tenant.botInstanceId,
      });
      const res = await next();
      await ctx.sessionManager.saveSession({
        phone: ctx.message.from,
        companyId: ctx.tenant.companyId,
        botInstanceId: ctx.tenant.botInstanceId,
      }, ctx.session);
      return res || ctx.response;
    });

    // 4. Middleware Interceptor de Comandos Globais (CommandHandler)
    pipeline.use(async (ctx, next) => {
      return await this.commandHandler.handle(ctx, next);
    });

    // 5. Middleware de Roteamento da Máquina de Estados
    pipeline.use(async (ctx, next) => {
      ctx.response = await ctx.stateMachine.dispatch(ctx.session, ctx.message, {
        client: ctx.client,
        promptGuard: ctx.promptGuard,
        configs: ctx.configs,
        services: ctx.services,
        tenant: ctx.tenant,
      });
      return await next();
    });

    return await pipeline.execute(context);
  }
}

module.exports = MessageRouter;
