/**
 * sessionManager.js
 * Gerenciador de ciclo de vida de sessões, inatividade e persistência.
 */

const { Flows, Stages } = require('./stateTypes');

class SessionManager {
  /**
   * @param {Object} dbService - Serviço de banco de dados injetado.
   */
  constructor(dbService) {
    if (!dbService) {
      throw new Error('dbService é obrigatório para inicializar o SessionManager.');
    }
    this.dbService = dbService;
  }

  /**
   * Carrega a sessão do banco. Executa checagem de timeout antes de retornar.
   * @param {string} userId - ID do usuário no WhatsApp.
   * @returns {Promise<Object>} Objeto de sessão ativo.
   */
  async loadSession(userId) {
    let session = await this.dbService.getSession(userId);

    if (!session) {
      // 👤 Tenta recuperar dados do cadastro (Clientes registrados)
      const customer = await this.dbService.getCustomer(userId);
      if (customer && customer.name) {
        session = {
          nome: customer.name.split(' ')[0],
          etapa: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
          fluxo_atual: Flows.CUSTOMER_RECOGNITION,
          ultima_interacao: Date.now(),
          contexto: {}
        };
      } else {
        session = {
          nome: null,
          etapa: Stages.INICIO,
          fluxo_atual: Flows.ONBOARDING,
          ultima_interacao: Date.now(),
          contexto: {}
        };
      }
      return session;
    }

    // Garante que o contexto existe e é um objeto
    if (typeof session.contexto === 'string') {
      try {
        session.contexto = JSON.parse(session.contexto);
      } catch (e) {
        session.contexto = {};
      }
    } else if (!session.contexto) {
      session.contexto = {};
    }

    // Checa expiração/timeout da sessão (principalmente Área Profissional /pro)
    if (this.checkTimeout(session)) {
      // Reseta o estado profissional para o menu de cliente comum
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      session.ultima_interacao = Date.now();
      // Limpa dados de autenticação temporários se houver
      if (session.contexto) {
        delete session.contexto.authenticated_pro;
      }
      // Salva a sessão expirada/resetada
      await this.saveSession(userId, session);
    }

    return session;
  }

  /**
   * Salva a sessão no banco de dados e atualiza a última interação.
   * @param {string} userId - ID do usuário.
   * @param {Object} session - Objeto de sessão.
   */
  async saveSession(userId, session) {
    if (!session) return;
    session.ultima_interacao = Date.now();
    await this.dbService.saveSession(userId, session);
  }

  /**
   * Destrói/reseta a sessão do usuário.
   * @param {string} userId - ID do usuário.
   */
  async destroySession(userId) {
    const cleanSession = {
      nome: null,
      etapa: Stages.INICIO,
      fluxo_atual: null,
      ultima_interacao: Date.now(),
      contexto: {}
    };
    await this.dbService.saveSession(userId, cleanSession);
  }

  /**
   * Verifica se a sessão expirou por timeout (3 horas de inatividade ou logout compulsório às 23:59).
   * @param {Object} session - Objeto de sessão.
   * @param {number} [nowOverride] - timestamp opcional para testes.
   * @returns {boolean} True se a sessão expirou.
   */
  checkTimeout(session, nowOverride) {
    const agora = nowOverride || Date.now();
    
    // Regra de timeout aplica-se se estiver no fluxo profissional
    if (session.fluxo_atual === Flows.PROFESSIONAL || session.etapa === Stages.AUTENTICACAO_PRO || session.etapa === Stages.SUBMENU_PRO) {
      // 1. Timeout por Inatividade (3 Horas = 10800000 ms)
      const tresHorasMs = 3 * 60 * 60 * 1000;
      if (agora - session.ultima_interacao >= tresHorasMs) {
        return true;
      }

      // 2. Logout compulsório às 23:59 ou mudança de dia
      const dateInteracao = new Date(session.ultima_interacao);
      const dateAgora = new Date(agora);

      // Verificação de virada de dia
      if (dateInteracao.getDate() !== dateAgora.getDate() || 
          dateInteracao.getMonth() !== dateAgora.getMonth() || 
          dateInteracao.getFullYear() !== dateAgora.getFullYear()) {
        return true;
      }

      // Verificação do horário compulsório às 23:59
      if (dateAgora.getHours() === 23 && dateAgora.getMinutes() === 59) {
        return true;
      }
    }

    return false;
  }
}

module.exports = SessionManager;
