const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const path = require('path');
const os = require('os');

const { BaileysAuthStore } = require('../whatsapp/baileysAuthStore');

test('BaileysAuthStore - prepare and persist creds', async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'baileys-auth-'));
  const env = { COMPANY_ID: 'c1', BOT_INSTANCE_ID: 'i1' };
  const store = new BaileysAuthStore({ authDir: tmp, env, runtimeDir: tmp });

  await store.prepareDirectory();
  assert.equal(typeof store.getAuthDir(), 'string');

  const mockBaileys = {
    proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => v } } },
    BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
    initAuthCreds: () => ({ mock: 'creds' }),
  };

  const { state, saveCreds } = await store.createAuthState({ baileysModule: mockBaileys });
  assert.deepEqual(state.creds, { mock: 'creds' });

  // modify creds and persist
  state.creds.extra = 'x';
  await saveCreds();

  const persisted = JSON.parse(await fs.readFile(path.join(tmp, 'creds.json'), 'utf-8'));
  assert.equal(persisted.mock, 'creds');
  assert.equal(persisted.extra, 'x');

  // cleanup
  await fs.rm(tmp, { recursive: true, force: true });
});
