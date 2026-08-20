const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const path = require('path');

const createBaileysSocket = require('../whatsapp/createBaileysSocket');

test('createBaileysSocket - loads module and registers creds.update', async () => {
  let makeSocketCalled = false;
  const ev = new EventEmitter();

  const mockModule = {
    makeWASocket: (opts) => {
      makeSocketCalled = true;
      return { ev };
    },
    proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => v } } },
    BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
    initAuthCreds: () => ({ mock: 'creds' }),
  };

  const mockModuleLoader = async () => mockModule;

  const saved = { called: false };
  const mockStoreFactory = () => ({
    createAuthState: async () => ({ state: { creds: {} , keys: { get: async () => ({}), set: async () => {} } }, saveCreds: async () => { saved.called = true; } }),
  });

  const { socket, detach } = await createBaileysSocket({ moduleLoader: mockModuleLoader, authStoreFactory: mockStoreFactory });
  assert.ok(makeSocketCalled, 'makeWASocket should be called');

  // emit creds.update and ensure saveCreds called
  ev.emit('creds.update');

  // give microtask queue a tick
  await new Promise((r) => setImmediate(r));
  assert.equal(saved.called, true);

  await detach();
});
