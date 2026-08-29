const BaseFlow = require('../baseFlow');
const { Stages, Flows } = require('../../state/stateTypes');

class CustomerRecognitionFlow extends BaseFlow {
  /**
   * Remove acentos e simplifica strings para comparações
   */
  _normalizar(text) {
    if (!text) return '';
    return text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
  }

  async handle(session, message, context) {
    const text = message.body.trim();
    const normalized = this._normalizar(text);

    // Se a etapa da sessão ainda for a inicial de reconhecimento, analisa o histórico
    if (session.etapa === Stages.AGUARDANDO_SUGESTAO_RECORRENTE && !session.contexto.recognition_state) {
      return await this._analyzeAndWelcome(session, message, context);
    }

    const state = session.contexto.recognition_state;

    // 1. Tratamento de resposta para cliente com agendamento futuro
    if (state === 'has_future_booking') {
      if (text === '1' || ['reagendar', 'cancelar', 'gerenciar', 'alterar', 'desmarcar'].includes(normalized)) {
        let apt = session.contexto.managing_appointment;
        if (!apt && context.services?.db) {
          const companyId = context.configs?.__tenant?.companyId || context.configs?.company?.company_id || null;
          const activeAppointments = await context.services.db.getUserActiveAppointments(message.from, companyId);
          if (activeAppointments && activeAppointments.length > 0) {
            apt = activeAppointments[0];
            session.contexto.managing_appointment = apt;
          }
        }

        session.fluxo_atual = Flows.APPOINTMENT_MANAGEMENT;
        session.etapa = Stages.GERENCIAR_AGENDAMENTO_ESCOLHA;
        delete session.contexto.recognition_state;
        delete session.contexto.temp_future_appointment_text;

        const serviceName = apt?.service_name || 'Atendimento';
        const professionalName = apt?.professional_name || 'Profissional';
        const dateStr = apt ? new Date(apt.appointment_date).toLocaleDateString('pt-BR') : '';
        const timeStr = apt ? String(apt.appointment_time).substring(0, 5) : '';

        return {
          responseText: `📅 *Gerenciamento de Agendamento*\n\n` +
            `Você tem agendado: *${serviceName}* com *${professionalName}*\n` +
            `📅 *${dateStr}* às *${timeStr}*\n\n` +
            `O que você deseja fazer?\n\n` +
            `1 - Reagendar (escolher nova data/hora)\n` +
            `2 - Cancelar este agendamento\n` +
            `0 - Voltar ao menu principal`,
          nextStage: Stages.GERENCIAR_AGENDAMENTO_ESCOLHA,
          nextFlow: Flows.APPOINTMENT_MANAGEMENT,
        };
      } else if (text === '2') {
        // Novo agendamento separado
        session.fluxo_atual = Flows.BOOKING;
        session.etapa = Stages.AGUARDANDO_SERVICO;
        delete session.contexto.recognition_state;
        return {
          responseText: 'Certo, vamos realizar um novo agendamento. Qual serviço você gostaria de realizar?',
          nextStage: Stages.AGUARDANDO_SERVICO,
          nextFlow: Flows.BOOKING
        };
      } else if (text === '3') {
        // Falar com atendente
        session.fluxo_atual = null;
        session.etapa = Stages.MENU;
        delete session.contexto.recognition_state;
        return {
          responseText: 'Tudo bem! Vou encaminhar seu caso para um atendente humano. Só um minuto... 🕒',
          nextStage: Stages.MENU,
          nextFlow: null
        };
      } else {
        const appointmentText = session.contexto.temp_future_appointment_text;
        return {
          responseText: `Não entendi. ${appointmentText}\n\n1 - Desejo reagendar/cancelar meu horário atual\n2 - Desejo fazer um novo agendamento separado\n3 - Falar com atendente`,
          nextStage: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
          nextFlow: Flows.CUSTOMER_RECOGNITION
        };
      }
    }

    // 2. Tratamento de resposta para sugestão de atalho recorrente (SIM/NÃO)
    if (state === 'has_history_suggestion') {
      const isSim = text === '1' || ['sim', 's', 'yes', 'y', 'quero', 'repetir'].includes(normalized);
      const isNao = text === '2' || ['nao', 'não', 'n', 'no', 'outro'].includes(normalized);

      if (isSim) {
        // Atalho aceito: preenche dados de booking na sessão e redireciona para escolher data/hora
        const shortcut = session.contexto.temp_shortcut;
        session.contexto.booking = {
          serviceId: shortcut.serviceId,
          serviceName: shortcut.serviceName,
          professionalId: shortcut.professionalId,
          professionalName: shortcut.professionalName,
          date: null,
          time: null
        };
        
        // Limpa estado de reconhecimento temporário
        delete session.contexto.recognition_state;
        delete session.contexto.temp_shortcut;
        
        session.fluxo_atual = Flows.BOOKING;
        session.etapa = Stages.AGUARDANDO_DATA; // Pula seleção de serviço e profissional!

        return {
          responseText: `Excelente! Vamos agendar ${shortcut.serviceName} com ${shortcut.professionalName}.\nPara qual dia você deseja marcar?`,
          nextStage: Stages.AGUARDANDO_DATA,
          nextFlow: Flows.BOOKING
        };
      } else if (isNao) {
        // Recusou atalho: limpa atalhos temporários e vai para agendamento convencional
        delete session.contexto.recognition_state;
        delete session.contexto.temp_shortcut;

        session.fluxo_atual = Flows.BOOKING;
        session.etapa = Stages.AGUARDANDO_SERVICO;

        return {
          responseText: 'Tudo bem! Qual serviço você deseja realizar hoje?',
          nextStage: Stages.AGUARDANDO_SERVICO,
          nextFlow: Flows.BOOKING
        };
      } else {
        const shortcut = session.contexto.temp_shortcut;
        return {
          responseText: `Não entendi. Gostaria de agendar o mesmo serviço de antes (${shortcut.serviceName} com ${shortcut.professionalName})?\n\n1 - Sim, gostaria\n2 - Não, quero escolher outro serviço/barbeiro`,
          nextStage: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
          nextFlow: Flows.CUSTOMER_RECOGNITION
        };
      }
    }

    return {
      responseText: 'Olá! Digite menu para ver as opções.',
      nextStage: Stages.MENU,
      nextFlow: null
    };
  }

  /**
   * Analisa banco de dados, verifica agendamentos ativos e gera boas-vindas contextuais.
   */
  async _analyzeAndWelcome(session, message, context) {
    const userId = message.from;
    const db = context.services?.db;
    const companyId = context.configs?.__tenant?.companyId || context.configs?.company?.company_id || null;

    if (!db) {
      // Sem serviço de banco de dados (fallback seguro de menu)
      session.fluxo_atual = null;
      session.etapa = Stages.MENU;
      return {
        responseText: `Opa, ${session.nome}! Como posso te ajudar hoje?\n\n1 - Fazer agendamento\n2 - Ver serviços`,
        nextStage: Stages.MENU,
        nextFlow: null
      };
    }

    // 1. Verifica agendamento futuro ativo
      const activeAppointments = await db.getUserActiveAppointments(userId, companyId);
    if (activeAppointments && activeAppointments.length > 0) {
      const apt = activeAppointments[0];
      const serviceName = apt.service_name || 'Corte';
      
      // Formata data amigável
      const dateStr = new Date(apt.appointment_date).toLocaleDateString('pt-BR');
      const timeStr = String(apt.appointment_time).substring(0, 5);
      
      const promptText = `Olá, ${session.nome}! Vi aqui que você já tem um agendamento para *${serviceName}* no dia *${dateStr}* às *${timeStr}*. Como posso te ajudar hoje?`;

      session.contexto.recognition_state = 'has_future_booking';
      session.contexto.temp_future_appointment_text = promptText;

      return {
        responseText: `${promptText}\n\n1 - Desejo reagendar/cancelar meu horário atual\n2 - Desejo fazer um novo agendamento separado\n3 - Falar com atendente`,
        nextStage: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
        nextFlow: Flows.CUSTOMER_RECOGNITION
      };
    }

    // 2. Busca último agendamento finalizado no histórico
    let lastCompleted = null;
    try {
      const res = await db.pool.query(
        "SELECT * FROM appointments WHERE phone_id = $1 AND company_id = $2 AND status = 'completed' ORDER BY appointment_date DESC, appointment_time DESC LIMIT 1",
        [userId, companyId]
      );
      lastCompleted = res.rows[0];
    } catch (e) {
      // Ignora erro se a tabela ou query falhar nos testes locais
    }

    if (lastCompleted) {
      const serviceName = lastCompleted.service_name || 'Corte';
      const profName = lastCompleted.professional_name || 'Qualquer profissional';
      
      // Armazena atalho
      session.contexto.recognition_state = 'has_history_suggestion';
      session.contexto.temp_shortcut = {
        serviceId: lastCompleted.service_id,
        serviceName: serviceName,
        professionalId: lastCompleted.professional_id,
        professionalName: profName
      };

      // Verifica inatividade longa (> 60 dias)
      const agora = Date.now();
      const dataApt = new Date(lastCompleted.appointment_date).getTime();
      const sessentaDiasMs = 60 * 24 * 60 * 60 * 1000;
      
      let welcomePrefix = `Olá, ${session.nome}! Bom te ver de novo. ✂️\n\n`;
      if (agora - dataApt > sessentaDiasMs) {
        welcomePrefix = `Opa, ${session.nome}! Há quanto tempo sumido! Seja muito bem-vindo de volta! ✂️\n\n`;
      }

      return {
        responseText: `${welcomePrefix}Gostaria de agendar o mesmo serviço de antes (${serviceName} com o barbeiro ${profName})?\n\n1 - Sim, gostaria\n2 - Não, quero escolher outro serviço/barbeiro`,
        nextStage: Stages.AGUARDANDO_SUGESTAO_RECORRENTE,
        nextFlow: Flows.CUSTOMER_RECOGNITION
      };
    }

    // 3. Cliente recorrente mas sem histórico útil
    session.fluxo_atual = null;
    session.etapa = Stages.MENU;
    return {
      responseText: `Olá, ${session.nome}! Seja bem-vindo de volta. Como posso te ajudar hoje?\n\n1 - Fazer agendamento\n2 - Ver serviços e preços`,
      nextStage: Stages.MENU,
      nextFlow: null
    };
  }
}

module.exports = CustomerRecognitionFlow;
