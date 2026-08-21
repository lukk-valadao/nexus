const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs-extra');
const path = require('path');
const os = require('os');

const MessageHandler = require('../handlers/messageHandler');
const { BaileysProviderAdapter } = require('../whatsapp/adapter/baileysAdapter');
const mediaHelper = require('../whatsapp/mediaHelper');

test('MessageHandler - _sendGallery sends images using mediaHelper and BaileysProviderAdapter', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-gallery-test-'));
  const fakeImageName = 'corte-fade.jpg';
  const assetDir = path.join(__dirname, '../../assets/cortes');
  await fs.ensureDir(assetDir);
  const fakeImagePath = path.join(assetDir, fakeImageName);
  await fs.writeFile(fakeImagePath, Buffer.from('fake-jpeg-image-bytes'));

  const sentMessages = [];
  const mockChannel = {
    sendMessage: async (target, payload) => {
      sentMessages.push({ target, payload });
      return { status: 'sent' };
    },
  };
  const client = new BaileysProviderAdapter({ channel: mockChannel });

  const handler = new MessageHandler(
    { loadAll: async () => ({}) },
    {
      __tenant: { companyId: '11111111-1111-4111-8111-111111111111' },
      company: { nome: 'Barbearia VIP' },
      services: {},
      messages: {},
      gallery: {
        cortes: [
          { nome: 'Degradê Navalhado', descricao: 'Estilo moderno', imagem_url: fakeImageName, ativo: true, ordem: 1 }
        ]
      },
    }
  );

  // Stub setTimeout to avoid real delays during test
  const originalSetTimeout = global.setTimeout;
  global.setTimeout = (fn, _ms) => setImmediate(fn);

  try {
    await handler._sendGallery(client, '5511999999999@c.us', {});

    // Verify sent media
    const mediaMsg = sentMessages.find(m => m.payload && m.payload.image);
    assert.ok(mediaMsg, 'Should have sent an image payload');
    assert.equal(mediaMsg.target, '5511999999999@s.whatsapp.net');
    assert.equal(Buffer.isBuffer(mediaMsg.payload.image), true);
    assert.equal(mediaMsg.payload.image.toString('utf-8'), 'fake-jpeg-image-bytes');
    assert.equal(mediaMsg.payload.mimetype, 'image/jpeg');
    assert.match(mediaMsg.payload.caption, /Degradê Navalhado/);
  } finally {
    global.setTimeout = originalSetTimeout;
    if (await fs.pathExists(fakeImagePath)) {
      await fs.unlink(fakeImagePath);
    }
    await fs.remove(tmpDir);
  }
});

test('MessageHandler - license export flow uses mediaHelper.fromBase64 and delivers JWT document payload', async () => {
  const licenseContent = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.e30.fake_signature';
  const fileData = Buffer.from(licenseContent).toString('base64');
  const media = mediaHelper.fromBase64('application/octet-stream', fileData, 'license.jwt');

  const sentMessages = [];
  const mockChannel = {
    sendMessage: async (target, payload) => {
      sentMessages.push({ target, payload });
      return { status: 'sent' };
    },
  };
  const client = new BaileysProviderAdapter({ channel: mockChannel });

  await client.sendMessage('5511999999999@c.us', media);

  assert.equal(sentMessages.length, 1);
  const docMsg = sentMessages[0];
  assert.equal(docMsg.target, '5511999999999@s.whatsapp.net');
  assert.equal(Buffer.isBuffer(docMsg.payload.document), true);
  assert.equal(docMsg.payload.document.toString('utf-8'), licenseContent);
  assert.equal(docMsg.payload.mimetype, 'application/octet-stream');
  assert.equal(docMsg.payload.fileName, 'license.jwt');
});
