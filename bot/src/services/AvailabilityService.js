const db = require('./DatabaseService');

class AvailabilityService {
  constructor(configs = {}) {
    this.configs = configs;
  }

  updateConfigs(configs = {}) {
    this.configs = configs;
  }

  _requireCompanyId() {
    const companyId = this.configs.__tenant?.companyId || this.configs.company?.company_id || null;
    if (!companyId) {
      const error = new Error('AvailabilityService requires explicit companyId in configs.__tenant.companyId.');
      error.code = 'TENANT_CONTEXT_REQUIRED';
      throw error;
    }
    return companyId;
  }

  async getServices() {
    // Agora busca direto do banco de dados (tabela services)
    return await db.getServices(true, this._requireCompanyId());
  }

  async getProfessionals() {
    // Agora busca direto do banco de dados (tabela professionals)
    return await db.getProfessionals(true, this._requireCompanyId());
  }

  getBookingRules() {
    return this.configs.company?.booking_rules || {};
  }

  getBusinessHours() {
    return this.configs.company?.business_hours?.intervalos || {};
  }

  getWeekdayKey(date) {
    return ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'][date.getDay()];
  }

  addMinutesToTime(time, minutesToAdd) {
    const [hours, minutes] = time.split(':').map(Number);
    const total = hours * 60 + minutes + minutesToAdd;
    const nextHours = String(Math.floor(total / 60)).padStart(2, '0');
    const nextMinutes = String(total % 60).padStart(2, '0');
    return `${nextHours}:${nextMinutes}`;
  }

  timeToMinutes(time) {
    const [hours, minutes] = String(time).slice(0, 5).split(':').map(Number);
    return hours * 60 + minutes;
  }

  overlaps(startA, endA, startB, endB) {
    return this.timeToMinutes(startA) < this.timeToMinutes(endB) &&
      this.timeToMinutes(endA) > this.timeToMinutes(startB);
  }

  generateSlotsForRange(start, end, intervalMin, durationMin) {
    const slots = [];
    let cursor = start;

    while (this.timeToMinutes(this.addMinutesToTime(cursor, durationMin)) <= this.timeToMinutes(end)) {
      slots.push({
        start: cursor,
        end: this.addMinutesToTime(cursor, durationMin),
      });
      cursor = this.addMinutesToTime(cursor, intervalMin);
    }

    return slots;
  }

  async getAvailabilityForDate({ service, date, professionalId = null }) {
    const allProfessionals = await this.getProfessionals();
    const bookingRules = this.getBookingRules();
    const intervalMin = bookingRules.slot_interval_min || 30;
    const globalDayHours = this.getBusinessHours()[this.getWeekdayKey(date)] || [];

    if (!service) return [];

    const dateStr = date.toISOString().split('T')[0];
    const weekday = this.getWeekdayKey(date);
    const companyId = this._requireCompanyId();
    const appointments = await db.getAppointmentsByDateRange(dateStr, dateStr, { companyId });
    const blockedSlots = await db.getBlockedSlotsByDateRange(dateStr, dateStr, { companyId });

    const eligibleProfessionals = professionalId
      ? allProfessionals.filter(p => p.id === professionalId)
      : allProfessionals.filter(p => {
          if (!Array.isArray(service.professionals) || service.professionals.length === 0) return true;
          return service.professionals.includes(p.id);
        });

    // 🕒 AJUSTE DE TIMEZONE: Garante que "agora" respeite o horário de São Paulo
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Sao_Paulo' }));
    const minNoticeHours = bookingRules.min_notice_hours || 0;
    const minStartTime = new Date(now.getTime() + minNoticeHours * 60 * 60 * 1000);

    const slots = [];

    for (const professional of eligibleProfessionals) {
      // REGRA: Prioriza o horário individual do barbeiro, senão usa o global da empresa
      const profHours = professional.working_hours?.[weekday] || [];
      const dayHours = profHours.length > 0 ? profHours : globalDayHours;

      if (dayHours.length === 0) continue;

      for (const range of dayHours) {
        const [start, end] = range.split('-');
        const generated = this.generateSlotsForRange(start, end, intervalMin, service.duration_min || service.duracao_min || intervalMin);

        for (const slot of generated) {
          // Garante que a comparação do slot também seja no contexto de data "local" simulada
          const slotStartDate = new Date(`${dateStr}T${slot.start}:00`);
          if (slotStartDate < minStartTime) continue;

          // Conflito com agendamentos existentes
          const hasAppointmentConflict = appointments.some(appointment => {
            if (appointment.professional_id !== professional.id) return false;
            return this.overlaps(slot.start, slot.end, appointment.appointment_time, appointment.end_time);
          });

          if (hasAppointmentConflict) continue;

          // Conflito com bloqueios manuais
          const hasBlockConflict = blockedSlots.some(block => {
            if (block.professional_id && block.professional_id !== professional.id) return false;
            return this.overlaps(slot.start, slot.end, block.start_time, block.end_time);
          });

          if (hasBlockConflict) continue;

          slots.push({
            date: dateStr,
            start: slot.start,
            end: slot.end,
            professionalId: professional.id,
            professionalName: professional.name || professional.nome,
          });
        }
      }
    }

    if (professionalId) {
      return slots.sort((a, b) => a.start.localeCompare(b.start));
    }

    const deduped = new Map();
    for (const slot of slots.sort((a, b) => a.start.localeCompare(b.start))) {
      if (!deduped.has(slot.start)) deduped.set(slot.start, slot);
    }
    return Array.from(deduped.values());
  }

  async getAvailableDates({ service, professionalId = null, limit = 5 }) {
    const bookingRules = this.getBookingRules();
    const maxDaysAhead = bookingRules.max_days_ahead || 30;
    const dates = [];

    for (let offset = 0; offset <= maxDaysAhead && dates.length < limit; offset++) {
      const date = new Date();
      date.setHours(0, 0, 0, 0);
      date.setDate(date.getDate() + offset);
      const slots = await this.getAvailabilityForDate({ service, date, professionalId });
      if (slots.length > 0) {
        dates.push({
          value: date.toISOString().split('T')[0],
          label: date.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }),
          slotsCount: slots.length,
        });
      }
    }

    return dates;
  }

  async getAvailableTimes({ service, date, professionalId = null, limit = 8 }) {
    const dateObj = new Date(`${date}T00:00:00`);
    const slots = await this.getAvailabilityForDate({ service, date: dateObj, professionalId });
    return slots.slice(0, limit);
  }

  async getQuickAvailableSlots({ limit = 5, professionalId = null }) {
    const services = await this.getServices();
    if (services.length === 0) return [];

    const primaryService = services[0];
    const dates = await this.getAvailableDates({ service: primaryService, professionalId, limit: 3 });
    const quickSlots = [];

    for (const date of dates) {
      const times = await this.getAvailableTimes({ service: primaryService, date: date.value, professionalId, limit });
      for (const time of times) {
        quickSlots.push({
          date: date.value,
          labelDate: date.label,
          time: time.start,
          professionalName: time.professionalName,
        });
        if (quickSlots.length >= limit) return quickSlots;
      }
    }

    return quickSlots;
  }
}

module.exports = AvailabilityService;
