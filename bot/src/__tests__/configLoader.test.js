const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DB_PASSWORD = process.env.DB_PASSWORD || 'test-password';

const ConfigLoader = require('../core/loader');
const db = require('../services/DatabaseService');
const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

test('ConfigLoader separates cache by tenant and preserves tenant-specific merges', async () => {
  const loader = new ConfigLoader();
  const originalGetSettings = db.getSettings;
  const originalGetServices = db.getServices;
  const originalGetProfessionals = db.getProfessionals;
  const originalGetProducts = db.getProducts;

  const calls = [];
  db.getSettings = async ({ companyId }) => {
    calls.push(['settings', companyId]);
    return {
      company: {
        empresa: { nome: `Empresa ${companyId}` },
        bot: { nome: `Bot ${companyId}` },
      },
      messages: {},
      flows: {},
      gallery: {
        cortes: [{ nome: `Galeria ${companyId}`, ativo: true }],
      },
    };
  };
  db.getServices = async (_activeOnly, companyId) => {
    calls.push(['services', companyId]);
    return [{ id: `svc-${companyId}`, nome: `Servico ${companyId}`, valor: 10 }];
  };
  db.getProfessionals = async (_activeOnly, companyId) => {
    calls.push(['professionals', companyId]);
    return [{ id: `prof-${companyId}`, nome: `Prof ${companyId}` }];
  };
  db.getProducts = async (_activeOnly, companyId) => {
    calls.push(['products', companyId]);
    return [{ id: `prd-${companyId}`, nome: `Produto ${companyId}`, price: 5 }];
  };

  try {
    const tenantA = await loader.loadAll({ companyId: TENANT_A });
    const tenantB = await loader.loadAll({ companyId: TENANT_B });
    const tenantASecondRead = await loader.loadAll({ companyId: TENANT_A });

    assert.equal(tenantA.company.empresa.nome, `Empresa ${TENANT_A}`);
    assert.equal(tenantB.company.empresa.nome, `Empresa ${TENANT_B}`);
    assert.equal(tenantA.gallery.cortes[0].nome, `Galeria ${TENANT_A}`);
    assert.equal(tenantASecondRead.company.empresa.nome, `Empresa ${TENANT_A}`);
    assert.equal(calls.filter(([kind, id]) => kind === 'settings' && id === TENANT_A).length, 1);
    assert.equal(calls.filter(([kind, id]) => kind === 'settings' && id === TENANT_B).length, 1);
  } finally {
    db.getSettings = originalGetSettings;
    db.getServices = originalGetServices;
    db.getProfessionals = originalGetProfessionals;
    db.getProducts = originalGetProducts;
  }
});

test('ConfigLoader.clearCache invalidates only the targeted tenant cache entry', async () => {
  const loader = new ConfigLoader();
  const originalGetSettings = db.getSettings;
  const originalGetServices = db.getServices;
  const originalGetProfessionals = db.getProfessionals;
  const originalGetProducts = db.getProducts;

  let version = 1;
  db.getSettings = async ({ companyId }) => ({
    company: {
      empresa: { nome: `Empresa ${companyId} v${version}` },
    },
    messages: {},
    flows: {},
  });
  db.getServices = async () => [];
  db.getProfessionals = async () => [];
  db.getProducts = async () => [];

  try {
    const first = await loader.loadAll({ companyId: TENANT_A });
    version = 2;
    loader.clearCache(TENANT_A);
    const refreshed = await loader.loadAll({ companyId: TENANT_A });

    assert.equal(first.company.empresa.nome, `Empresa ${TENANT_A} v1`);
    assert.equal(refreshed.company.empresa.nome, `Empresa ${TENANT_A} v2`);
  } finally {
    db.getSettings = originalGetSettings;
    db.getServices = originalGetServices;
    db.getProfessionals = originalGetProfessionals;
    db.getProducts = originalGetProducts;
  }
});
