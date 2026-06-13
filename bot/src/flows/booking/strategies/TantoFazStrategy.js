/**
 * TantoFazStrategy.js
 * Encapsula as regras do agendamento sem profissional preferencial ("Tanto Faz").
 */
class TantoFazStrategy {
  /**
   * Agrupa e deduplica os slots disponíveis pelo horário de início,
   * garantindo que o usuário não veja o mesmo horário repetido para profissionais diferentes.
   * @param {Array} slots - Slots originais do AvailabilityService.
   * @returns {Array} Slots deduplicados ordenados por horário de início.
   */
  deduplicateSlots(slots) {
    if (!Array.isArray(slots)) return [];
    
    const sorted = [...slots].sort((a, b) => a.start.localeCompare(b.start));
    const deduped = new Map();
    
    for (const slot of sorted) {
      if (!deduped.has(slot.start)) {
        deduped.set(slot.start, {
          ...slot,
          // Mantém as referências originais mas indica Tanto faz na visualização
          originalProfessionalId: slot.professionalId,
          originalProfessionalName: slot.professionalName
        });
      }
    }
    
    return Array.from(deduped.values());
  }

  /**
   * Configura o payload de agendamento para indicar a preferência de rodízio "Tanto Faz".
   * O backend/API do Nexus resolverá o profissional definitivo no momento de salvar.
   * @param {Object} bookingContext - O contexto do agendamento atual.
   * @returns {Object} Contexto modificado para submissão à API.
   */
  preparePayload(bookingContext) {
    return {
      ...bookingContext,
      professionalId: null,
      professionalName: 'Tanto faz',
      professionalPreference: 'any'
    };
  }
}

module.exports = TantoFazStrategy;
