const BaseFlow = require('../baseFlow');
const { Stages, Flows } = require('../../state/stateTypes');
const AvailabilityService = require('../../services/AvailabilityService');

class AppointmentManagementFlow extends BaseFlow {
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
    const availabilityService = context.services?.availabilityService || new AvailabilityService(context.configs);

    // Carrega ou valida agendamento sob gerenciamento
    let apt = session.contexto.managing_appointment;
    if (!apt && db) {
      const activeList = await db.getUserActiveAppointments(message.from, companyId);
      if (activeList && activeList.length > 0) {
        apt = activeList[0];
        session.contexto.managing_appointment = apt;
      }
    }

    if (!apt) {
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      delete session.contexto.managing_appointment;
      return {
        responseText: 'Você não possui nenhum agendamento ativo no momento para gerenciar. Digite *menu* para ver as opções.',
        nextStage: Stages.MENU,
        nextFlow: null,
      };
    }

    const serviceName = apt.service_name || 'Atendimento';
    const professionalName = apt.professional_name || 'Profissional';
    const dateFormatted = this._formatDate(apt.appointment_date);
    const timeFormatted = this._formatTime(apt.appointment_time);

    // Opção 0 / Voltar
    if (text === '0' || ['voltar', 'menu', 'inicio', 'sair'].includes(normalized)) {
      delete session.contexto.managing_appointment;
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      return {
        responseText: 'Tudo bem! Voltamos ao menu principal. Digite *menu* quando quiser iniciar um novo atendimento.',
        nextStage: Stages.MENU,
        nextFlow: null,
      };
    }

    // Opção 1: Reagendar
    if (text === '1' || ['reagendar', 'remarcar', 'trocar', 'alterar'].includes(normalized)) {
      session.fluxo_atual = Flows.RESCHEDULE;
      session.etapa = Stages.RESCHEDULE_DATA;

      session.contexto.reschedule = {
        appointmentId: apt.id,
        serviceId: apt.service_id,
        serviceName,
        professionalId: apt.professional_id || null,
        professionalName,
        durationMin: apt.duration_min || 30,
        price: apt.price || apt.total_price || 0,
        oldDate: apt.appointment_date,
        oldTime: apt.appointment_time,
        oldDateFormatted: dateFormatted,
        oldTimeFormatted: timeFormatted,
        companyId: apt.company_id || companyId,
      };

      const service = { id: apt.service_id, duration_min: apt.duration_min || 30 };
      let dateOptions = [];
      try {
        dateOptions = await availabilityService.getAvailableDates({
          service,
          professionalId: apt.professional_id || null,
          limit: 5,
        });
      } catch (e) {
        console.error('[AppointmentManagementFlow] Falha ao obter datas para reagendamento:', e.message);
      }

      session.contexto.reschedule.dateOptions = dateOptions;

      if (dateOptions.length === 0) {
        delete session.contexto.reschedule;
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        return {
          responseText: `No momento não encontrei datas disponíveis para reagendar ${serviceName} com ${professionalName}. Se desejar, fale com um atendente ou tente mais tarde.\n\nDigite *menu* para voltar.`,
          nextStage: Stages.MENU,
          nextFlow: null,
        };
      }

      const prompt = `📅 *Reagendamento de Horário*\n\n` +
        `Agendamento atual: *${serviceName}* com *${professionalName}*\n` +
        `📅 *${dateFormatted}* às *${timeFormatted}*\n\n` +
        `Escolha uma nova data para o atendimento:\n\n` +
        dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n') +
        `\n\n0 - Voltar ao menu`;

      return {
        responseText: prompt,
        nextStage: Stages.RESCHEDULE_DATA,
        nextFlow: Flows.RESCHEDULE,
      };
    }

    // Opção 2: Cancelar
    if (text === '2' || ['cancelar', 'desmarcar', 'excluir'].includes(normalized)) {
      session.fluxo_atual = Flows.CANCELLATION;
      session.etapa = Stages.CANCEL_CONFIRMACAO;

      session.contexto.cancellation = {
        appointmentId: apt.id,
        serviceName,
        professionalName,
        appointmentDate: apt.appointment_date,
        appointmentTime: apt.appointment_time,
        dateFormatted,
        timeFormatted,
        companyId: apt.company_id || companyId,
      };

      const prompt = `⚠️ *Confirmação de Cancelamento*\n\n` +
        `Tem certeza que deseja cancelar seu agendamento?\n\n` +
        `✂️ *Serviço:* ${serviceName}\n` +
        `💈 *Profissional:* ${professionalName}\n` +
        `📅 *Data:* ${dateFormatted} às ${timeFormatted}\n\n` +
        `1 - Sim, confirmar cancelamento\n` +
        `2 - Não, manter agendamento\n` +
        `0 - Voltar ao menu principal`;

      return {
        responseText: prompt,
        nextStage: Stages.CANCEL_CONFIRMACAO,
        nextFlow: Flows.CANCELLATION,
      };
    }

    // Entrada inválida: reapresenta menu
    const menuPrompt = `📅 *Gerenciamento de Agendamento*\n\n` +
      `Você tem agendado: *${serviceName}* com *${professionalName}*\n` +
      `📅 *${dateFormatted}* às *${timeFormatted}*\n\n` +
      `Por favor, escolha uma opção válida:\n\n` +
      `1 - Reagendar (escolher nova data/hora)\n` +
      `2 - Cancelar este agendamento\n` +
      `0 - Voltar ao menu principal`;

    return {
      responseText: menuPrompt,
      nextStage: Stages.GERENCIAR_AGENDAMENTO_ESCOLHA,
      nextFlow: Flows.APPOINTMENT_MANAGEMENT,
    };
  }
}

module.exports = AppointmentManagementFlow;
