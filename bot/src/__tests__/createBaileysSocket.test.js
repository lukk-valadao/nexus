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

test('createBaileysSocket - resolves dynamic WhatsApp Web version when fetchLatestBaileysVersion is available', async () => {
  let passedOpts = null;
  const ev = new EventEmitter();

  const mockModule = {
    fetchLatestBaileysVersion: async () => ({
      version: [2, 3000, 1043857760],
      isLatest: true,
    }),
    makeWASocket: (opts) => {
      passedOpts = opts;
      return { ev };
    },
    proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => v } } },
    BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
    initAuthCreds: () => ({ mock: 'creds' }),
  };

  const mockStoreFactory = () => ({
    createAuthState: async () => ({ state: { creds: {}, keys: { get: async () => ({}), set: async () => {} } }, saveCreds: async () => {} }),
  });

  const { socket, detach } = await createBaileysSocket({
    moduleLoader: async () => mockModule,
    authStoreFactory: mockStoreFactory,
  });

  assert.ok(passedOpts, 'makeWASocket should receive options');
  assert.deepEqual(passedOpts.version, [2, 3000, 1043857760], 'should pass dynamically resolved WhatsApp Web version');

  await detach();
});

test('createBaileysSocket - falls back gracefully when fetchLatestBaileysVersion throws error', async () => {
  let passedOpts = null;
  const ev = new EventEmitter();
  const warnings = [];

  const mockModule = {
    fetchLatestBaileysVersion: async () => {
      throw new Error('Network offline');
    },
    makeWASocket: (opts) => {
      passedOpts = opts;
      return { ev };
    },
    proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => v } } },
    BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
    initAuthCreds: () => ({ mock: 'creds' }),
  };

  const mockStoreFactory = () => ({
    createAuthState: async () => ({ state: { creds: {}, keys: { get: async () => ({}), set: async () => {} } }, saveCreds: async () => {} }),
  });

  const { socket, detach } = await createBaileysSocket({
    moduleLoader: async () => mockModule,
    authStoreFactory: mockStoreFactory,
    logger: {
      warn: (msg) => warnings.push(msg),
      log: () => {},
      error: () => {},
    },
  });

  assert.ok(passedOpts, 'makeWASocket should be called despite version resolution failure');
  assert.equal(passedOpts.version, undefined, 'version should fall back to undefined so default is used without crashing');
  assert.ok(warnings.length > 0, 'warning should be logged');

  await detach();
});

test('createBaileysSocket - preserves explicit version passed via socketConfig', async () => {
  let passedOpts = null;
  const ev = new EventEmitter();
  let fetchCalled = false;

  const mockModule = {
    fetchLatestBaileysVersion: async () => {
      fetchCalled = true;
      return { version: [2, 3000, 999999999], isLatest: true };
    },
    makeWASocket: (opts) => {
      passedOpts = opts;
      return { ev };
    },
    proto: { Message: { AppStateSyncKeyData: { fromObject: (v) => v } } },
    BufferJSON: { replacer: (_k, v) => v, reviver: (_k, v) => v },
    initAuthCreds: () => ({ mock: 'creds' }),
  };

  const mockStoreFactory = () => ({
    createAuthState: async () => ({ state: { creds: {}, keys: { get: async () => ({}), set: async () => {} } }, saveCreds: async () => {} }),
  });

  const { socket, detach } = await createBaileysSocket({
    moduleLoader: async () => mockModule,
    authStoreFactory: mockStoreFactory,
    socketConfig: {
      version: [2, 3000, 123456789],
    },
  });

  assert.deepEqual(passedOpts.version, [2, 3000, 123456789], 'explicit version should override dynamic fetch');
  assert.equal(fetchCalled, false, 'fetchLatestBaileysVersion should not be called when version is explicit');

  await detach();
});
