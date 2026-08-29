const db = require('./DatabaseService');

class BookingService {
  constructor(configs = {}) {
    this.configs = configs;
  }

  updateConfigs(configs = {}) {
    this.configs = configs;
  }

  getBookingRules() {
    return this.configs.company?.booking_rules || {};
  }

  _resolveCompanyId() {
    const companyId = this.configs.__tenant?.companyId || this.configs.company?.company_id || null;
    if (!companyId) {
      const error = new Error('BookingService requires explicit companyId in configs.__tenant.companyId.');
      error.code = 'TENANT_CONTEXT_REQUIRED';
      throw error;
    }
    return companyId;
  }

  async canUserCreateBooking(phoneId) {
    const maxActiveBookings = this.getBookingRules().max_active_bookings_per_phone || 7;
    const activeBookings = await db.countActiveAppointmentsByPhone(phoneId, await this._resolveCompanyId());
    return {
      allowed: activeBookings < maxActiveBookings,
      activeBookings,
      maxActiveBookings,
    };
  }

  async createBooking({ userId, estado, service, slot, bookingFor = null }) {
    const bookingForName = bookingFor?.name ? String(bookingFor.name).trim() : null;
    const baseCustomerName = estado.nome;
    const customerName = bookingForName || baseCustomerName;
    const companyId = await this._resolveCompanyId();

    const notes = {
      fluxo: 'agendamento',
      contexto: {
        nome: baseCustomerName || null,
      }
    };

    if (bookingForName) {
      notes.booked_by_phone_id = userId;
      notes.booked_by_name = baseCustomerName || null;
      if (bookingFor?.relation_hint) {
        notes.relation_hint = String(bookingFor.relation_hint).trim();
      }
    }

    return db.createAppointment({
      phone_id: userId,
      customer_name: customerName,
      customer_phone: estado.contexto?.telefone || null,
      customer_email: estado.contexto?.email || null,
      service_id: service.id,
      service_name: service.name || service.nome,
      professional_id: slot.professionalId,
      professional_name: slot.professionalName,
      appointment_date: slot.date,
      appointment_time: slot.start,
      end_time: slot.end,
      duration_min: service.duration_min || service.duracao_min,
      price: service.price || service.valor || 0,
      items: service.items || [],
      total_price: service.total_price || service.price || service.valor || 0,
      source: 'whatsapp',
      notes,
      company_id: companyId
    });

  }
}

module.exports = BookingService;
