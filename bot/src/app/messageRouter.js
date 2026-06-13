/**
 * messageRouter.js
 * Ponto de entrada lógico para mensagens recebidas.
 * Gerencia o enfileiramento linear por usuário e executa a pipeline de processamento.
 */

const MessagePipeline = require('./messagePipeline');
const { ProtectedStages } = require('../state/stateTypes');
const { isGlobalCommand, executeGlobalCommand } = require('../commands/globalCommands');

class MessageRouter {
  /**
   * @param {SessionManager} sessionManager
   * @param {ConversationStateMachine} stateMachine
   * @param {PromptGuardWrapper} promptGuard
   */
  constructor(sessionManager, stateMachine, promptGuard) {
    this.sessionManager = sessionManager;
    this.stateMachine = stateMachine;
    this.promptGuard = promptGuard;
    this.filas_processamento = new Map();
  }

  /**
   * Processa uma mensagem de forma linearizada por usuário.
   * @param {Object} msg - Mensagem recebida do WhatsApp.
   * @param {Object} client - Cliente WhatsApp.
   * @returns {Promise<Object>} Resposta final gerada pelo processamento da pipeline.
   */
  async process(msg, client) {
    if (!msg || !msg.from) return;
    const userId = msg.from;

    // Garante que o processamento para este usuário seja sequencial (anti race conditions)
    if (!this.filas_processamento.has(userId)) {
      this.filas_processamento.set(userId, Promise.resolve());
    }

    const task = async () => {
      try {
        return await this._executePipeline(msg, client);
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
  async _executePipeline(msg, client) {
    const pipeline = new MessagePipeline();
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

    // 3. Middleware de Carregamento de Sessão
    pipeline.use(async (ctx, next) => {
      ctx.session = await ctx.sessionManager.loadSession(ctx.message.from);
      return await next();
    });

    // 4. Middleware Interceptor de Comandos Globais
    pipeline.use(async (ctx, next) => {
      const isProtected = ProtectedStages.has(ctx.session.etapa);
      
      // Se não for um estágio protegido e for um comando global, intercepta
      if (!isProtected && isGlobalCommand(ctx.message.body)) {
        ctx.response = executeGlobalCommand(ctx.message.body, ctx.session);
        return ctx.response;
      }
      return await next();
    });

    // 5. Middleware de Roteamento da Máquina de Estados
    pipeline.use(async (ctx, next) => {
      ctx.response = await ctx.stateMachine.dispatch(ctx.session, ctx.message, {
        client: ctx.client,
        promptGuard: ctx.promptGuard
      });
      return await next();
    });

    // 6. Middleware de Persistência de Sessão (Executado no encerramento)
    pipeline.use(async (ctx, next) => {
      await ctx.sessionManager.saveSession(ctx.message.from, ctx.session);
      return ctx.response;
    });

    return await pipeline.execute(context);
  }
}

module.exports = MessageRouter;
