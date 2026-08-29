/**
 * stateTypes.js
 * Centraliza os tipos de estados e fluxos conversacionais do Nexus
 * para evitar strings mágicas ("magic strings").
 */

const Flows = {
  ONBOARDING: 'onboarding',
  BOOKING: 'booking',
  CUSTOMER_RECOGNITION: 'customer_recognition',
  CUSTOMER_AREA: 'customer_area',
  PROFESSIONAL: 'professional',
  SALES: 'sales',
  FALLBACK: 'fallback',
  APPOINTMENT_MANAGEMENT: 'appointment_management',
  CANCELLATION: 'cancellation',
  RESCHEDULE: 'reschedule',
};

const Stages = {
  // Onboarding
  INICIO: 'inicio',
  COLETAR_NOME: 'coletar_nome',
  CONFIRMACAO_NOME: 'confirmacao_nome',
  
  // Menu
  MENU: 'menu',
  
  // Reconhecimento de Cliente
  AGUARDANDO_SUGESTAO_RECORRENTE: 'aguardando_sugestao_recorrente',

  // Gerenciamento de Agendamento
  GERENCIAR_AGENDAMENTO_ESCOLHA: 'gerenciar_agendamento_escolha',

  // Cancelamento de Agendamento
  CANCEL_CONFIRMACAO: 'cancel_confirmacao',

  // Reagendamento de Agendamento
  RESCHEDULE_DATA: 'reschedule_data',
  RESCHEDULE_HORA: 'reschedule_hora',
  RESCHEDULE_CONFIRMACAO: 'reschedule_confirmacao',
  
  // Agendamento
  AGUARDANDO_SERVICO: 'aguardando_servico',
  AGUARDANDO_CONFIRMACAO_COMBO: 'aguardando_confirmacao_combo',
  AGUARDANDO_REMOCAO_SERVICO_COMBO: 'aguardando_remocao_servico_combo',
  AGUARDANDO_PROFISSIONAL: 'aguardando_profissional',
  AGUARDANDO_DATA: 'aguardando_data',
  AGUARDANDO_HORA: 'aguardando_hora',
  AGUARDANDO_RECADO: 'aguardando_recado',
  CONFIRMACAO_CRITICA: 'confirmacao_critica',
  AGUARDANDO_NOME_DEPENDENTE: 'aguardando_nome_dependente',
  
  // Área do Profissional
  AUTENTICACAO_PRO: 'autenticacao_area_profissional',
  SUBMENU_PRO: 'submenu_area_profissional',
  RETORNO_PRO: 'aguardando_area_profissional_retorno',
  
  // Outros
  ASK_MORE_BOOKING: 'ask_more_booking',
  MUDANDO_NOME: 'mudando_nome'
};

// Estados onde comandos globais (como menu, cancelar) devem ser ignorados
// para evitar quebra de fluxo ou perda de dados digitados pelo usuário.
const ProtectedStages = new Set([
  Stages.COLETAR_NOME,
  Stages.AGUARDANDO_RECADO,
  Stages.CONFIRMACAO_CRITICA,
  Stages.AUTENTICACAO_PRO,
  Stages.CANCEL_CONFIRMACAO,
  Stages.RESCHEDULE_CONFIRMACAO,
]);

module.exports = {
  Flows,
  Stages,
  ProtectedStages
};
