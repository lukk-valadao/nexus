const BaseFlow = require('../baseFlow');
const { Stages, Flows } = require('../../state/stateTypes');
const AvailabilityService = require('../../services/AvailabilityService');

class RescheduleFlow extends BaseFlow {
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

    // Garante que o contexto de reagendamento esteja inicializado
    if (!session.contexto.reschedule) {
      let apt = session.contexto.managing_appointment;
      if (!apt && db) {
        const activeList = await db.getUserActiveAppointments(message.from, companyId);
        if (activeList && activeList.length > 0) {
          apt = activeList[0];
        }
      }

      if (!apt) {
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        return {
          responseText: 'Não foi encontrado nenhum agendamento ativo para reagendamento. Digite *menu* para ver as opções.',
          nextStage: Stages.MENU,
          nextFlow: null,
        };
      }

      session.contexto.reschedule = {
        appointmentId: apt.id,
        serviceId: apt.service_id,
        serviceName: apt.service_name || 'Atendimento',
        professionalId: apt.professional_id || null,
        professionalName: apt.professional_name || 'Profissional',
        durationMin: apt.duration_min || 30,
        price: apt.price || apt.total_price || 0,
        oldDate: apt.appointment_date,
        oldTime: apt.appointment_time,
        oldDateFormatted: this._formatDate(apt.appointment_date),
        oldTimeFormatted: this._formatTime(apt.appointment_time),
        companyId: apt.company_id || companyId,
        dateOptions: [],
        timeOptions: [],
        selectedDate: null,
        selectedDateLabel: null,
        selectedTime: null,
        selectedSlot: null,
      };
    }

    const reschedule = session.contexto.reschedule;

    // ==========================================
    // ETAPA 1: ESCOLHA DE NOVA DATA (RESCHEDULE_DATA)
    // ==========================================
    if (session.etapa === Stages.RESCHEDULE_DATA) {
      // Se não há dateOptions carregadas, busca datas disponíveis
      if (!reschedule.dateOptions || reschedule.dateOptions.length === 0) {
        const service = { id: reschedule.serviceId, duration_min: reschedule.durationMin };
        let dateOptions = [];
        try {
          dateOptions = await availabilityService.getAvailableDates({
            service,
            professionalId: reschedule.professionalId,
            limit: 5,
          });
        } catch (e) {
          console.error('[RescheduleFlow] Falha ao obter datas:', e.message);
        }

        reschedule.dateOptions = dateOptions;

        if (dateOptions.length === 0) {
          delete session.contexto.reschedule;
          delete session.contexto.managing_appointment;
          session.fluxo_atual = null;
          session.etapa = Stages.MENU;
          return {
            responseText: `No momento não encontrei datas disponíveis para reagendar *${reschedule.serviceName}*. Por favor, tente mais tarde ou fale com um atendente.\n\nDigite *menu* para voltar.`,
            nextStage: Stages.MENU,
            nextFlow: null,
          };
        }

        const prompt = `📅 *Reagendamento de Horário*\n\n` +
          `Agendamento atual: *${reschedule.serviceName}* com *${reschedule.professionalName}*\n` +
          `📅 *${reschedule.oldDateFormatted}* às *${reschedule.oldTimeFormatted}*\n\n` +
          `Escolha uma nova data para o atendimento:\n\n` +
          dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n') +
          `\n\n0 - Voltar ao menu`;

        return {
          responseText: prompt,
          nextStage: Stages.RESCHEDULE_DATA,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      // Processa resposta da escolha de data
      if (text === '0' || ['voltar', 'cancelar', 'sair', 'menu'].includes(normalized)) {
        delete session.contexto.reschedule;
        delete session.contexto.managing_appointment;
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        return {
          responseText: `Reagendamento cancelado. Seu horário no dia *${reschedule.oldDateFormatted}* às *${reschedule.oldTimeFormatted}* permanece mantido.\n\nDigite *menu* se precisar de algo.`,
          nextStage: Stages.MENU,
          nextFlow: null,
        };
      }

      const dateNum = parseInt(text, 10);
      let selectedDateObj = null;
      if (!isNaN(dateNum) && dateNum > 0 && dateNum <= reschedule.dateOptions.length) {
        selectedDateObj = reschedule.dateOptions[dateNum - 1];
      }

      if (!selectedDateObj) {
        const prompt = `Por favor, escolha uma data válida para reagendar:\n\n` +
          reschedule.dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n') +
          `\n\n0 - Cancelar reagendamento`;
        return {
          responseText: prompt,
          nextStage: Stages.RESCHEDULE_DATA,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      reschedule.selectedDate = selectedDateObj.value;
      reschedule.selectedDateLabel = selectedDateObj.label;

      // Carrega horários disponíveis para a data escolhida
      const service = { id: reschedule.serviceId, duration_min: reschedule.durationMin };
      let timeOptions = [];
      try {
        timeOptions = await availabilityService.getAvailableTimes({
          service,
          date: reschedule.selectedDate,
          professionalId: reschedule.professionalId,
          limit: 8,
        });
      } catch (e) {
        console.error('[RescheduleFlow] Falha ao obter horários:', e.message);
      }

      reschedule.timeOptions = timeOptions;

      if (timeOptions.length === 0) {
        const prompt = `Não foram encontrados horários livres para ${selectedDateObj.label}. Escolha outra data:\n\n` +
          reschedule.dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n') +
          `\n\n0 - Cancelar reagendamento`;
        return {
          responseText: prompt,
          nextStage: Stages.RESCHEDULE_DATA,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      session.etapa = Stages.RESCHEDULE_HORA;

      const prompt = `🕒 *Horários disponíveis para ${selectedDateObj.label}:*\n\n` +
        timeOptions.map((slot, index) => `${index + 1} - ${slot.start}`).join('\n') +
        `\n\n0 - Escolher outra data`;

      return {
        responseText: prompt,
        nextStage: Stages.RESCHEDULE_HORA,
        nextFlow: Flows.RESCHEDULE,
      };
    }

    // ==========================================
    // ETAPA 2: ESCOLHA DE NOVO HORÁRIO (RESCHEDULE_HORA)
    // ==========================================
    if (session.etapa === Stages.RESCHEDULE_HORA) {
      if (text === '0' || ['voltar', 'data'].includes(normalized)) {
        session.etapa = Stages.RESCHEDULE_DATA;
        const prompt = `📅 *Escolha uma nova data:*\n\n` +
          reschedule.dateOptions.map((item, index) => `${index + 1} - ${item.label}`).join('\n') +
          `\n\n0 - Cancelar reagendamento`;
        return {
          responseText: prompt,
          nextStage: Stages.RESCHEDULE_DATA,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      const timeNum = parseInt(text, 10);
      const timeOptions = reschedule.timeOptions || [];
      let selectedSlot = null;
      if (!isNaN(timeNum) && timeNum > 0 && timeNum <= timeOptions.length) {
        selectedSlot = timeOptions[timeNum - 1];
      }

      if (!selectedSlot) {
        const prompt = `Por favor, escolha um horário válido da lista:\n\n` +
          timeOptions.map((slot, index) => `${index + 1} - ${slot.start}`).join('\n') +
          `\n\n0 - Voltar e escolher outra data`;
        return {
          responseText: prompt,
          nextStage: Stages.RESCHEDULE_HORA,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      reschedule.selectedTime = selectedSlot.start;
      reschedule.selectedSlot = selectedSlot;
      session.etapa = Stages.RESCHEDULE_CONFIRMACAO;

      const prompt = `🔄 *Confirmar reagendamento de horário?*\n\n` +
        `✂️ *Serviço:* ${reschedule.serviceName}\n` +
        `💈 *Profissional:* ${selectedSlot.professionalName || reschedule.professionalName}\n` +
        `📅 *Horário anterior:* ${reschedule.oldDateFormatted} às ${reschedule.oldTimeFormatted}\n` +
        `👉 *Novo horário:* ${reschedule.selectedDateLabel} às ${selectedSlot.start}\n\n` +
        `1 - Sim, confirmar reagendamento\n` +
        `2 - Não, manter horário original\n` +
        `0 - Voltar e escolher outro horário`;

      return {
        responseText: prompt,
        nextStage: Stages.RESCHEDULE_CONFIRMACAO,
        nextFlow: Flows.RESCHEDULE,
      };
    }

    // ==========================================
    // ETAPA 3: CONFIRMAÇÃO DO REAGENDAMENTO (RESCHEDULE_CONFIRMACAO)
    // ==========================================
    if (session.etapa === Stages.RESCHEDULE_CONFIRMACAO) {
      if (text === '0' || ['voltar'].includes(normalized)) {
        session.etapa = Stages.RESCHEDULE_HORA;
        const prompt = `🕒 *Horários disponíveis para ${reschedule.selectedDateLabel}:*\n\n` +
          reschedule.timeOptions.map((slot, index) => `${index + 1} - ${slot.start}`).join('\n') +
          `\n\n0 - Escolher outra data`;
        return {
          responseText: prompt,
          nextStage: Stages.RESCHEDULE_HORA,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      const isDecline = text === '2' || ['nao', 'não', 'n', 'manter', 'desistir', 'cancelar', 'no'].includes(normalized);
      if (isDecline) {
        delete session.contexto.reschedule;
        delete session.contexto.managing_appointment;
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        return {
          responseText: `Tudo bem! O reagendamento foi cancelado. Seu agendamento de *${reschedule.serviceName}* no dia *${reschedule.oldDateFormatted}* às *${reschedule.oldTimeFormatted}* continua confirmado.\n\nDigite *menu* se precisar de algo.`,
          nextStage: Stages.MENU,
          nextFlow: null,
        };
      }

      const isConfirm = text === '1' || ['sim', 's', 'confirmar', 'confirmo', 'ok', 'yes', 'y'].includes(normalized);
      if (!isConfirm) {
        return {
          responseText: `Por favor, responda com:\n1 - Confirmar novo horário\n2 - Manter horário original\n0 - Escolher outro horário`,
          nextStage: Stages.RESCHEDULE_CONFIRMACAO,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      // Dupla checagem de disponibilidade antes de salvar
      const service = { id: reschedule.serviceId, duration_min: reschedule.durationMin };
      let freshTimes = [];
      try {
        freshTimes = await availabilityService.getAvailableTimes({
          service,
          date: reschedule.selectedDate,
          professionalId: reschedule.selectedSlot.professionalId || reschedule.professionalId,
        });
      } catch (e) {
        console.error('[RescheduleFlow] Falha na dupla checagem de disponibilidade:', e.message);
      }

      const slotAvailable = freshTimes.some((slot) => slot.start === reschedule.selectedSlot.start);
      if (!slotAvailable) {
        reschedule.timeOptions = freshTimes;
        session.etapa = Stages.RESCHEDULE_HORA;
        const prompt = `⚠️ O horário ${reschedule.selectedSlot.start} acabou de ser preenchido por outro cliente. Por favor, selecione outro horário disponível:\n\n` +
          freshTimes.map((slot, index) => `${index + 1} - ${slot.start}`).join('\n') +
          `\n\n0 - Escolher outra data`;
        return {
          responseText: prompt,
          nextStage: Stages.RESCHEDULE_HORA,
          nextFlow: Flows.RESCHEDULE,
        };
      }

      // Executa o reagendamento no banco de dados / API
      try {
        if (db && typeof db.rescheduleAppointment === 'function') {
          await db.rescheduleAppointment(
            reschedule.appointmentId,
            {
              appointment_date: reschedule.selectedDate,
              appointment_time: reschedule.selectedSlot.start,
              end_time: reschedule.selectedSlot.end,
              duration_min: reschedule.durationMin,
              professional_id: reschedule.selectedSlot.professionalId || reschedule.professionalId,
            },
            companyId
          );
        }

        const professionalDisplayName = reschedule.selectedSlot.professionalName || reschedule.professionalName;
        const newDateFormatted = reschedule.selectedDateLabel;
        const newTimeFormatted = reschedule.selectedSlot.start;
        const serviceDisplayName = reschedule.serviceName;

        delete session.contexto.reschedule;
        delete session.contexto.managing_appointment;
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;

        return {
          responseText: `✅ *Agendamento reagendado com sucesso!*\n\n` +
            `✂️ *Serviço:* ${serviceDisplayName}\n` +
            `💈 *Profissional:* ${professionalDisplayName}\n` +
            `📅 *Novo horário:* ${newDateFormatted} às ${newTimeFormatted}\n\n` +
            `Te esperamos lá! Digite *menu* se precisar de mais alguma coisa.`,
          nextStage: Stages.MENU,
          nextFlow: null,
        };
      } catch (err) {
        console.error('[RescheduleFlow] Erro ao reagendar agendamento:', err.message);
        delete session.contexto.reschedule;
        delete session.contexto.managing_appointment;
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;

        return {
          responseText: '⚠️ Ocorreu uma instabilidade ao confirmar a remarcação do horário. Por favor, tente novamente ou fale com um atendente.',
          nextStage: Stages.MENU,
          nextFlow: null,
        };
      }
    }

    // Fallback de segurança
    session.fluxo_atual = null;
    session.etapa = Stages.MENU;
    return {
      responseText: 'Olá! Digite *menu* para ver as opções disponíveis.',
      nextStage: Stages.MENU,
      nextFlow: null,
    };
  }
}

module.exports = RescheduleFlow;
