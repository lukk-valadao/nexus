const BaseFlow = require('../baseFlow');
const { Stages, Flows } = require('../../state/stateTypes');

class ProfessionalFlow extends BaseFlow {
  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  _formatDateLabel(dateStr) {
    if (!dateStr) return '-';
    const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return String(dateStr);
    const [, year, month, day] = match;
    return new Date(Number(year), Number(month) - 1, Number(day)).toLocaleDateString('pt-BR', {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit'
    });
  }

  _getSaoPauloToday() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }

  _addDays(dateStr, days) {
    const match = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return dateStr;
    const [, year, month, day] = match;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    date.setDate(date.getDate() + days);
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const dd = String(date.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  _formatCurrency(value) {
    const amount = Number(value || 0);
    return amount.toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    });
  }

  _formatProfessionalStatusLabel(status) {
    const labels = {
      scheduled: 'Agendado',
      confirmed: 'Confirmado',
      waiting: 'Aguardando',
      calling: 'Chamando',
      in_progress: 'Em atendimento',
      completed: 'Concluído',
      cancelled: 'Cancelado',
      no_show: 'Não compareceu',
    };
    return labels[String(status || '').toLowerCase()] || 'Agendado';
  }

  _formatProfessionalAgendaEntries(appointments = []) {
    return appointments.map((appointment, index) => (
      `${index + 1}. ${this._formatDateLabel(appointment.appointment_date)} às ${String(appointment.appointment_time || '').slice(0, 5)}\n` +
      `   👤 Cliente: ${appointment.customer_name || 'Cliente'}\n` +
      `   ✂️ Serviço: ${appointment.service_name || 'Serviço'}\n` +
      `   📌 Status: ${this._formatProfessionalStatusLabel(appointment.status)}`
    )).join('\n\n');
  }

  _formatProfessionalServiceLines(services = [], { limit = null, numbered = false } = {}) {
    const sliced = Array.isArray(services) ? services.slice(0, limit || services.length) : [];
    if (!sliced.length) {
      return numbered ? '1. Nenhum serviço concluído ainda.' : '• Nenhum serviço concluído ainda.';
    }

    return sliced.map((service, index) => {
      const prefix = numbered ? `${index + 1}.` : '•';
      return `${prefix} ${service.service_name || 'Serviço'} (${Number(service.quantity || 0)})`;
    }).join('\n');
  }

  _formatProfessionalFinanceMessage(title, finance = {}, options = {}) {
    const summary = finance.summary || {};
    const services = finance.services || [];
    const professionalName = summary.professional_name || options.professionalName || 'Profissional';
    const totalAtendimentos = Number(summary.total_atendimentos || 0);
    const periodLine = options.periodLine ? `\nPeríodo:\n${options.periodLine}\n` : '';
    const servicesTitle = options.servicesTitle || 'Serviços realizados';
    const servicesLines = this._formatProfessionalServiceLines(services, {
      limit: options.serviceLimit || null,
      numbered: Boolean(options.numberedServices),
    });

    return `${title}\n\n` +
      `Profissional: ${professionalName}\n\n` +
      `Atendimentos concluídos: ${totalAtendimentos}\n\n` +
      `Valor Bruto: ${this._formatCurrency(summary.valor_bruto)}\n` +
      `Comissão: ${this._formatCurrency(summary.comissao)}\n` +
      `Líquido: ${this._formatCurrency(summary.liquido)}\n\n` +
      `${servicesTitle}:\n${servicesLines}\n\n` +
      `Ticket médio: ${this._formatCurrency(summary.ticket_medio)}` +
      `${periodLine}\n0️⃣ Voltar`;
  }

  _sendMenu(session) {
    const professionalName = session.contexto?.professional_session?.professional_name || 'Profissional';
    return `💼 *Menu do Profissional*\n\nOlá, *${professionalName}*.\n\n1️⃣ Agenda de hoje\n2️⃣ Agenda da semana\n3️⃣ Próximos atendimentos\n4️⃣ Faturamento de hoje\n5️⃣ Faturamento da semana\n0️⃣ Sair`;
  }

  async handle(session, message, context) {
    const text = message.body.trim();
    const db = context.services?.db || require('../../services/DatabaseService');

    // 1. ESTADO: AUTENTICACAO_PRO
    if (session.etapa === Stages.AUTENTICACAO_PRO) {
      if (text === '0') {
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        delete session.contexto.professional_candidate;
        delete session.contexto.professional_session;
        delete session.contexto.auth_attempts;

        return {
          responseText: 'Saindo do menu profissional.\n\nDigite "menu" para voltar às opções.',
          nextStage: Stages.MENU,
          nextFlow: null
        };
      }

      const candidate = session.contexto.professional_candidate || {};
      const lookupPhone = candidate.lookup_phone || message.from;

      let authResult = null;
      try {
        authResult = await db.authenticateProfessionalSession(lookupPhone, text, session.contexto?.professional_candidate?.company_id || null);
      } catch (err) {
        console.error('[ProfessionalFlow] Erro ao autenticar:', err.message);
      }

      if (!authResult || !authResult.professional_id) {
        // Incrementa tentativas
        const attempts = (session.contexto.auth_attempts || 0) + 1;
        session.contexto.auth_attempts = attempts;

        const maxAttempts = context.configs?.company?.booking_rules?.max_auth_attempts || 3;
        if (attempts >= maxAttempts) {
          session.fluxo_atual = null;
          session.etapa = Stages.MENU;
          delete session.contexto.professional_candidate;
          delete session.contexto.auth_attempts;

          return {
            responseText: '❌ Limite de tentativas de autenticação excedido. Retornando ao menu principal.',
            nextStage: Stages.MENU,
            nextFlow: null
          };
        }

        return {
          responseText: `❌ Senha profissional incorreta. Tente novamente (Tentativa ${attempts}/${maxAttempts}) ou digite 0 para voltar.`,
          nextStage: Stages.AUTENTICACAO_PRO,
          nextFlow: Flows.PROFESSIONAL
        };
      }

      // Sucesso na autenticação
      session.fluxo_atual = Flows.PROFESSIONAL;
      session.etapa = Stages.SUBMENU_PRO;
      
      // Armazena a sessão ativa de forma dupla para compatibilidade (contrato Fase 6 + legado)
      session.authenticated_pro = {
        id: authResult.professional_id,
        nome: authResult.professional_name,
        timestamp: new Date().toISOString()
      };

      session.contexto.professional_session = {
        professional_id: authResult.professional_id,
        professional_name: authResult.professional_name,
        user_id: authResult.user_id,
        user_name: authResult.user_name,
        company_id: authResult.company_id || null,
        authenticated_at: new Date().toISOString()
      };

      delete session.contexto.professional_candidate;
      delete session.contexto.auth_attempts;

      return {
        responseText: this._sendMenu(session),
        nextStage: Stages.SUBMENU_PRO,
        nextFlow: Flows.PROFESSIONAL
      };
    }

    // 2. ESTADO: SUBMENU_PRO
    if (session.etapa === Stages.SUBMENU_PRO) {
      const professionalId = session.contexto?.professional_session?.professional_id || session.authenticated_pro?.id;
      const professionalCompanyId = session.contexto?.professional_session?.company_id || null;

      if (!professionalId) {
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        return {
          responseText: 'Sessão inválida. Retornando ao menu principal.',
          nextStage: Stages.MENU,
          nextFlow: null
        };
      }

      // Logout
      if (text === '0' || text === '6') {
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        delete session.contexto.professional_candidate;
        delete session.contexto.professional_session;
        delete session.authenticated_pro;

        return {
          responseText: 'Saindo do menu profissional.\n\nDigite "menu" para voltar às opções.',
          nextStage: Stages.MENU,
          nextFlow: null
        };
      }

      // Opção 1: Agenda de Hoje
      if (text === '1') {
        const today = this._getSaoPauloToday();
        let appointments = [];
        try {
          appointments = await db.getProfessionalAppointmentsForDate(professionalId, today, professionalCompanyId);
        } catch (e) {
          console.error(e);
        }

        session.etapa = Stages.RETORNO_PRO;
        if (!appointments.length) {
          return {
            responseText: `📅 *Agenda de hoje*\n\nNenhum atendimento ativo para ${this._formatDateLabel(today)}.\n\n0️⃣ Voltar`,
            nextStage: Stages.RETORNO_PRO,
            nextFlow: Flows.PROFESSIONAL
          };
        }

        return {
          responseText: `📅 *Agenda de hoje*\n\n${this._formatProfessionalAgendaEntries(appointments)}\n\n0️⃣ Voltar`,
          nextStage: Stages.RETORNO_PRO,
          nextFlow: Flows.PROFESSIONAL
        };
      }

      // Opção 2: Agenda da Semana
      if (text === '2') {
        const startDate = this._getSaoPauloToday();
        const endDate = this._addDays(startDate, 6);
        let appointments = [];
        try {
          appointments = await db.getProfessionalAppointmentsByDateRange(professionalId, startDate, endDate, professionalCompanyId);
        } catch (e) {
          console.error(e);
        }

        session.etapa = Stages.RETORNO_PRO;
        if (!appointments.length) {
          return {
            responseText: `🗓️ *Agenda da semana*\n\nNenhum atendimento ativo entre ${this._formatDateLabel(startDate)} e ${this._formatDateLabel(endDate)}.\n\n0️⃣ Voltar`,
            nextStage: Stages.RETORNO_PRO,
            nextFlow: Flows.PROFESSIONAL
          };
        }

        return {
          responseText: `🗓️ *Agenda da semana*\n\n${this._formatProfessionalAgendaEntries(appointments)}\n\n0️⃣ Voltar`,
          nextStage: Stages.RETORNO_PRO,
          nextFlow: Flows.PROFESSIONAL
        };
      }

      // Opção 3: Próximos Atendimentos
      if (text === '3') {
        let appointments = [];
        try {
          appointments = await db.getProfessionalUpcomingAppointments(professionalId, 5, professionalCompanyId);
        } catch (e) {
          console.error(e);
        }

        session.etapa = Stages.RETORNO_PRO;
        if (!appointments.length) {
          return {
            responseText: '⏭️ *Próximos atendimentos*\n\nNenhum próximo atendimento encontrado.\n\n0️⃣ Voltar',
            nextStage: Stages.RETORNO_PRO,
            nextFlow: Flows.PROFESSIONAL
          };
        }

        return {
          responseText: `⏭️ *Próximos atendimentos*\n\n${this._formatProfessionalAgendaEntries(appointments)}\n\n0️⃣ Voltar`,
          nextStage: Stages.RETORNO_PRO,
          nextFlow: Flows.PROFESSIONAL
        };
      }

      // Opção 4: Faturamento de Hoje
      if (text === '4') {
        const today = this._getSaoPauloToday();
        try {
          const finance = await db.getProfessionalFinanceSummary(professionalId, today, today, professionalCompanyId);
          session.etapa = Stages.RETORNO_PRO;
          const msgText = this._formatProfessionalFinanceMessage('💰 *Faturamento de Hoje*', finance, {
            professionalName: session.contexto?.professional_session?.professional_name || session.authenticated_pro?.nome,
            servicesTitle: 'Serviços realizados',
          });

          return {
            responseText: msgText,
            nextStage: Stages.RETORNO_PRO,
            nextFlow: Flows.PROFESSIONAL
          };
        } catch (e) {
          return {
            responseText: '⚠️ Não consegui consultar o faturamento de hoje agora. Tente novamente em instantes.',
            nextStage: Stages.SUBMENU_PRO,
            nextFlow: Flows.PROFESSIONAL
          };
        }
      }

      // Opção 5: Faturamento da Semana
      if (text === '5') {
        const startDate = this._getSaoPauloToday();
        const endDate = this._addDays(startDate, 6);
        try {
          const finance = await db.getProfessionalFinanceSummary(professionalId, startDate, endDate, professionalCompanyId);
          session.etapa = Stages.RETORNO_PRO;
          const msgText = this._formatProfessionalFinanceMessage('📈 *Faturamento da Semana*', finance, {
            professionalName: session.contexto?.professional_session?.professional_name || session.authenticated_pro?.nome,
            servicesTitle: 'Serviços mais vendidos',
            serviceLimit: 3,
            numberedServices: true,
            periodLine: `${this._formatDateLabel(startDate)} até ${this._formatDateLabel(endDate)}`,
          });

          return {
            responseText: msgText,
            nextStage: Stages.RETORNO_PRO,
            nextFlow: Flows.PROFESSIONAL
          };
        } catch (e) {
          return {
            responseText: '⚠️ Não consegui consultar o faturamento da semana agora. Tente novamente em instantes.',
            nextStage: Stages.SUBMENU_PRO,
            nextFlow: Flows.PROFESSIONAL
          };
        }
      }

      // Opção inválida
      return {
        responseText: this._sendMenu(session),
        nextStage: Stages.SUBMENU_PRO,
        nextFlow: Flows.PROFESSIONAL
      };
    }

    // 3. ESTADO: RETORNO_PRO
    if (session.etapa === Stages.RETORNO_PRO) {
      if (text === '0') {
        session.etapa = Stages.SUBMENU_PRO;
        return {
          responseText: this._sendMenu(session),
          nextStage: Stages.SUBMENU_PRO,
          nextFlow: Flows.PROFESSIONAL
        };
      }

      return {
        responseText: 'Digite 0 para voltar ao menu profissional.',
        nextStage: Stages.RETORNO_PRO,
        nextFlow: Flows.PROFESSIONAL
      };
    }

    // Fallback genérico
    session.fluxo_atual = null;
    session.etapa = Stages.MENU;
    return {
      responseText: 'Encerrando área do profissional.',
      nextStage: Stages.MENU,
      nextFlow: null
    };
  }
}

module.exports = ProfessionalFlow;
