const test = require('node:test');
const assert = require('node:assert/strict');

const QRManager = require('../runtime/QRManager');

test('QRManager - Initial State', () => {
  const qrManager = new QRManager();
  assert.equal(qrManager.getCurrentQR(), null);
  assert.equal(qrManager.isExpired(), true);
  assert.equal(qrManager.getRemainingSeconds(), 0);
  assert.equal(qrManager.getExpiresAt(), null);
});

test('QRManager - Setting and Expiring QR Code', async () => {
  const qrManager = new QRManager({ ttlSeconds: 1 }); // 1 second TTL

  qrManager.setCurrentQR('data:image/png;base64,mockqr');
  assert.equal(qrManager.getCurrentQR(), 'data:image/png;base64,mockqr');
  assert.equal(qrManager.isExpired(), false);
  assert.ok(qrManager.getRemainingSeconds() > 0);
  assert.ok(qrManager.getExpiresAt() instanceof Date);

  // Wait 1.1s for expiration
  await new Promise((resolve) => setTimeout(resolve, 1100));

  assert.equal(qrManager.isExpired(), true);
  assert.equal(qrManager.getCurrentQR(), null); // Should clear and return null
  assert.equal(qrManager.getRemainingSeconds(), 0);
});

test('QRManager - Clear QR Code', () => {
  const qrManager = new QRManager();
  qrManager.setCurrentQR('mock');
  qrManager.clearQR();

  assert.equal(qrManager.getCurrentQR(), null);
  assert.equal(qrManager.isExpired(), true);
});
