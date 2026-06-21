const db = require('./services/DatabaseService');
const AvailabilityService = require('./services/AvailabilityService');
const { BotTenantContext } = require('./tenant/BotTenantContext');

async function diagnostico() {
    console.log('🔍 Iniciando Diagnóstico de Disponibilidade...');
    const tenantContext = new BotTenantContext();
    const companyId = tenantContext.resolveCompanyId();

    // 1. Carregar Configs
    const configResult = await db.getSettings({ companyId });
    const configs = {};
    for (const cat in configResult) {
        configs[cat] = configResult[cat];
        if (configResult[cat].principal) {
            Object.assign(configs[cat], configResult[cat].principal);
        }
    }
    configs.__tenant = { companyId };

    const avail = new AvailabilityService(configs);

    // 2. Buscar Serviços
    const services = await db.getServices(true, companyId);
    console.log(`📦 Serviços encontrados: ${services.length}`);
    services.forEach(s => console.log(` - [${s.id}] ${s.name} (${s.duration_min} min)`));

    if (services.length === 0) {
        console.error('❌ Nenhum serviço ativo encontrado!');
        return;
    }

    // 3. Buscar Profissionais
    const professionals = await db.getProfessionals(true, companyId);
    console.log(`🧔 Profissionais encontrados: ${professionals.length}`);
    professionals.forEach(p => {
        console.log(` - [${p.id}] ${p.name}`);
        console.log(`   Horários: ${JSON.stringify(p.working_hours)}`);
    });

    if (professionals.length === 0) {
        console.error('❌ Nenhum profissional ativo encontrado!');
        return;
    }

    // 4. Testar disponibilidade para o primeiro serviço
    const testService = services[0];
    console.log(`\n📅 Testando disponibilidade para: ${testService.name}`);

    const dates = await avail.getAvailableDates({ service: testService, limit: 5 });
    console.log(`🗓️ Datas retornadas: ${dates.length}`);
    
    if (dates.length === 0) {
        console.log('🔴 Nenhuma data encontrada. Analisando getAvailabilityForDate para hoje...');
        const today = new Date();
        const slots = await avail.getAvailabilityForDate({ service: testService, date: today });
        console.log(`🎰 Slots para hoje (${today.toISOString().split('T')[0]}): ${slots.length}`);
        
        // Debug manual dos filtros
        const weekday = avail.getWeekdayKey(today);
        console.log(`   Dia da semana: ${weekday}`);
        
        for (const p of professionals) {
            const h = p.working_hours?.[weekday] || [];
            console.log(`   - ${p.name}: ${h.length > 0 ? h.join(', ') : 'SEM HORÁRIO'}`);
        }
    } else {
        dates.forEach(d => console.log(` - ${d.label}: ${d.slotsCount} horários`));
    }
}

diagnostico().then(() => process.exit(0)).catch(err => {
    console.error(err);
    process.exit(1);
});
