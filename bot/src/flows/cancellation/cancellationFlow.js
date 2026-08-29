const BaseFlow = require('../baseFlow');
const { Stages } = require('../../state/stateTypes');

class CancellationFlow extends BaseFlow {
  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  _formatDate(dateVal) {
    if (!dateVal) return '-';
    try {
      if (dateVal instanceof Date) {
        return dateVal.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      }
      const str = String(dateVal);
      const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
      if (match) {
        return `${match[3]}/${match[2]}/${match[1]}`;
      }
    } catch (_) {}
    return String(dateVal);
  }

  _formatTime(timeVal) {
    if (!timeVal) return '-';
    return String(timeVal).substring(0, 5);
  }

  async handle(session, message, context) {
    const text = message.body.trim();
    const normalized = this._normalizar(text);
    const db = context.services?.db;
    const companyId = context.configs?.__tenant?.companyId || context.configs?.company?.company_id || null;

    const cancellationData = session.contexto.cancellation || session.contexto.managing_appointment || {};
    let appointmentId = cancellationData.appointmentId || cancellationData.id;

    // Se não houver ID em contexto, busca o agendamento ativo no banco
    let activeAppointment = null;
    if (!appointmentId && db) {
      const activeList = await db.getUserActiveAppointments(message.from, companyId);
      if (activeList && activeList.length > 0) {
        activeAppointment = activeList[0];
        appointmentId = activeAppointment.id;
      }
    }

    if (!appointmentId) {
      delete session.contexto.cancellation;
      delete session.contexto.managing_appointment;
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      return {
        responseText: 'Não encontrei nenhum agendamento ativo para cancelar. Digite *menu* para ver as opções disponíveis.',
        nextStage: Stages.MENU,
        nextFlow: null,
      };
    }

    const serviceName = cancellationData.serviceName || cancellationData.service_name || activeAppointment?.service_name || 'Atendimento';
    const professionalName = cancellationData.professionalName || cancellationData.professional_name || activeAppointment?.professional_name || 'Profissional';
    const dateFormatted = cancellationData.dateFormatted || this._formatDate(cancellationData.appointmentDate || activeAppointment?.appointment_date);
    const timeFormatted = cancellationData.timeFormatted || this._formatTime(cancellationData.appointmentTime || activeAppointment?.appointment_time);

    const isConfirm = text === '1' || ['sim', 's', 'confirmar', 'confirmo', 'cancelar', 'yes', 'y'].includes(normalized);
    const isDecline = text === '2' || text === '0' || ['nao', 'não', 'n', 'manter', 'desistir', 'voltar', 'menu', 'no'].includes(normalized);

    if (isDecline) {
      delete session.contexto.cancellation;
      delete session.contexto.managing_appointment;
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      return {
        responseText: `Tudo bem! Seu agendamento de *${serviceName}* no dia *${dateFormatted}* às *${timeFormatted}* continua confirmado.\n\nDigite *menu* se precisar de mais alguma coisa.`,
        nextStage: Stages.MENU,
        nextFlow: null,
      };
    }

    if (!isConfirm) {
      return {
        responseText: `⚠️ *Confirmação de Cancelamento*\n\n` +
          `Deseja realmente cancelar o agendamento de *${serviceName}* com *${professionalName}* no dia *${dateFormatted}* às *${timeFormatted}*?\n\n` +
          `1 - Sim, confirmar cancelamento\n` +
          `2 - Não, manter agendamento\n` +
          `0 - Voltar ao menu principal`,
        nextStage: Stages.CANCEL_CONFIRMACAO,
        nextFlow: session.fluxo_atual,
      };
    }

    // Executa cancelamento com validações de segurança
    try {
      if (db && typeof db.cancelAppointment === 'function') {
        await db.cancelAppointment(appointmentId, 'cliente_whatsapp', companyId);
      }

      delete session.contexto.cancellation;
      delete session.contexto.managing_appointment;
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;

      return {
        responseText: `✅ *Agendamento cancelado com sucesso!*\n\n` +
          `Seu horário para *${serviceName}* no dia *${dateFormatted}* às *${timeFormatted}* foi liberado.\n\n` +
          `Se quiser fazer um novo agendamento, digite *menu*.`,
        nextStage: Stages.MENU,
        nextFlow: null,
      };
    } catch (err) {
      console.error('[CancellationFlow] Erro ao cancelar agendamento:', err.message);
      delete session.contexto.cancellation;
      delete session.contexto.managing_appointment;
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;

      return {
        responseText: '⚠️ Ocorreu uma instabilidade técnica ao processar o cancelamento. Por favor, tente novamente ou fale com um atendente.',
        nextStage: Stages.MENU,
        nextFlow: null,
      };
    }
  }
}

module.exports = CancellationFlow;
