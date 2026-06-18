const test = require('node:test');
const assert = require('node:assert/strict');
const { getQueueSnapshot, selectNextProfessional } = require('../services/queueService');

function makeFakeClient(professionals = [], appointments = []) {
  let meta = { current_round: 1 };
  const assignments = [];

  return {
    async query(text, params) {
      const t = String(text || '').toLowerCase();

      if (t.includes('select current_round from tanto_faz_meta')) {
        return { rowCount: 1, rows: [{ current_round: meta.current_round }] };
      }

      if (t.includes('update tanto_faz_meta set current_round')) {
        meta.current_round = params[0];
        return { rowCount: 1, rows: [] };
      }

      if (t.includes('select id, name from professionals')) {
        return { rowCount: professionals.length, rows: professionals.map(p => ({ id: p.id, name: p.name })) };
      }

      if (t.includes('select professional_id from tanto_faz_assignments where round')) {
        const round = params[0];
        return { rowCount: assignments.filter(a => a.round === round).length, rows: assignments.filter(a => a.round === round).map(a => ({ professional_id: a.professional_id })) };
      }

      if (t.includes('from appointments a') && t.includes('group by a.professional_id, a.status')) {
        const appointmentDate = params[0];
        const statuses = params[1];
        const grouped = new Map();

        for (const appointment of appointments) {
          if (appointment.appointment_date !== appointmentDate) continue;
          if (!appointment.professional_id) continue;
          if (!statuses.includes(appointment.status)) continue;

          const key = `${appointment.professional_id}:${appointment.status}`;
          grouped.set(key, (grouped.get(key) || 0) + 1);
        }

        return {
          rowCount: grouped.size,
          rows: Array.from(grouped.entries()).map(([key, count]) => {
            const [professional_id, status] = key.split(':');
            return { professional_id, status, count };
          }),
        };
      }

      if (t.includes('insert into tanto_faz_assignments')) {
        const [round, professional_id, company_id] = params;
        assignments.push({ round, professional_id, company_id });
        return { rowCount: 1, rows: [{ id: assignments.length }] };
      }

      return { rowCount: 0, rows: [] };
    }
  };
}

test('queueService assigns round-robin across professionals and advances round', async () => {
  const profs = [ { id: 'a', name: 'Ana' }, { id: 'b', name: 'Beto' }, { id: 'c', name: 'Carlos' } ];
  const client = makeFakeClient(profs);
  const companyId = 'company-a';

  const first = await selectNextProfessional(client, companyId);
  assert.strictEqual(first.id, 'a', 'First selection should be first professional');

  const second = await selectNextProfessional(client, companyId);
  assert.strictEqual(second.id, 'b', 'Second selection should be second professional');

  const third = await selectNextProfessional(client, companyId);
  assert.strictEqual(third.id, 'c', 'Third selection should be third professional');

  const fourth = await selectNextProfessional(client, companyId);
  // After all have received, round should advance and selection returns to first
  assert.strictEqual(fourth.id, 'a', 'Fourth selection should loop back to first professional after round advance');
});

test('queueService returns null when no active professionals', async () => {
  const client = makeFakeClient([]);
  const chosen = await selectNextProfessional(client, 'company-a');
  assert.strictEqual(chosen, null);
});

test('queueService keeps round-robin as tie-breaker on equal weighted load', async () => {
  const profs = [{ id: 'a', name: 'Ana' }, { id: 'b', name: 'Beto' }];
  const appointments = [
    { professional_id: 'a', appointment_date: '2026-06-01', status: 'scheduled' },
    { professional_id: 'b', appointment_date: '2026-06-01', status: 'confirmed' },
  ];
  const client = makeFakeClient(profs, appointments);
  const companyId = 'company-a';

  const snapshot = await getQueueSnapshot(client, companyId, '2026-06-01');

  assert.strictEqual(snapshot.da_vez_rodizio?.id, 'a');
  assert.strictEqual(snapshot.recomendado_agora?.id, 'a');
});

test('queueService recommends lower weighted load when only one candidate avoids in-progress work', async () => {
  const profs = [{ id: 'davi', name: 'Davi' }, { id: 'luciano', name: 'Luciano' }];
  const appointments = [
    { professional_id: 'luciano', appointment_date: '2026-06-01', status: 'in_progress' },
    { professional_id: 'luciano', appointment_date: '2026-06-01', status: 'scheduled' },
  ];
  const client = makeFakeClient(profs, appointments);
  const companyId = 'company-a';

  const snapshot = await getQueueSnapshot(client, companyId, '2026-06-01');

  assert.strictEqual(snapshot.da_vez_rodizio?.id, 'davi');
  assert.strictEqual(snapshot.recomendado_agora?.id, 'davi');
});

test('queueService keeps single active professional as round-robin and recommendation', async () => {
  const profs = [{ id: 'solo', name: 'Solo' }];
  const appointments = [
    { professional_id: 'solo', appointment_date: '2026-06-01', status: 'in_progress' },
    { professional_id: 'solo', appointment_date: '2026-06-01', status: 'scheduled' },
  ];
  const client = makeFakeClient(profs, appointments);
  const companyId = 'company-a';

  const snapshot = await getQueueSnapshot(client, companyId, '2026-06-01');

  assert.strictEqual(snapshot.da_vez_rodizio?.id, 'solo');
  assert.strictEqual(snapshot.recomendado_agora?.id, 'solo');
});
