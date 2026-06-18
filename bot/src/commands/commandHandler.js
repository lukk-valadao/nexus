/**
 * commandHandler.js
 * Interceptor/Middleware de comandos globais.
 */

const { findCommand } = require('./commandRegistry');
const { ProtectedStages } = require('../state/stateTypes');

class CommandHandler {
  /**
   * @param {NotificationBridge} notificationBridge - Ponte de eventos para observabilidade.
   */
  constructor(notificationBridge) {
    this.notificationBridge = notificationBridge;
  }

  /**
   * Middleware para o MessagePipeline.
   * Intercepta comandos se a etapa conversacional não for protegida.
   */
  async handle(ctx, next) {
    const text = ctx.message.body;
    const session = ctx.session;
    const cleanText = text.toLowerCase().trim();
    const isExitCommand = ['cancelar', 'sair', 'parar', 'encerrar', 'fim', 'finalizar'].includes(cleanText);

    // Se a etapa da sessão for protegida, passa direto para o fluxo ativo
    const isProtected = ProtectedStages.has(session.etapa);
    if (isProtected && !isExitCommand) {
      return await next();
    }

    if (cleanText === '/pro' || cleanText === 'pro') {
      const db = ctx.services?.db || ctx.sessionManager?.dbService || require('../services/DatabaseService');
      const companyId = ctx.configs?.__tenant?.companyId || ctx.configs?.company?.company_id || null;
      
      let professional = null;
      try {
        professional = await db.getProfessionalByWhatsApp(ctx.message.from, companyId);
      } catch (err) {
        console.error('[CommandHandler] Erro ao buscar profissional:', err.message);
      }

      if (!professional || professional.active === false || professional.user_active === false) {
        ctx.response = {
          responseText: '❌ Este número não está vinculado a nenhum profissional ativo.',
          nextStage: session.etapa,
          nextFlow: session.fluxo_atual,
          handled: true
        };
        return ctx.response;
      }

      // Inicializa candidato profissional
      session.contexto.professional_candidate = {
        professional_id: professional.id,
        professional_name: professional.name,
        user_id: professional.user_id,
        user_name: professional.user_name,
        lookup_phone: ctx.message.from,
        company_id: companyId,
      };
      
      session.fluxo_atual = 'professional';
      session.etapa = 'autenticacao_area_profissional';
      session.contexto.auth_attempts = 0; // tentativas

      ctx.response = {
        responseText: `🔐 *Acesso do Profissional*\n\nOlá, *${professional.name}*.\nDigite sua senha profissional para abrir sua agenda.\n\n0️⃣ Voltar ao menu`,
        nextStage: 'autenticacao_area_profissional',
        nextFlow: 'professional',
        handled: true
      };
      return ctx.response;
    }

    const command = findCommand(text);
    if (command) {
      const result = command.execute(session);

      // Notifica/Emite eventos na ponte de notificação
      if (this.notificationBridge && result.events) {
        for (const eventName of result.events) {
          this.notificationBridge.notify(eventName, {
            userId: ctx.message.from,
            session
          });
        }
      }

      // Preenche a resposta do contexto da pipeline
      ctx.response = {
        responseText: result.reply,
        nextStage: result.nextStage,
        nextFlow: result.nextFlow,
        clearSession: result.clearSession,
        handled: true
      };

      return ctx.response;
    }

    return await next();
  }
}

module.exports = CommandHandler;
