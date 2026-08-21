const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  fromFilePath,
  fromBase64,
  fromBuffer,
  isMediaObject,
  isMedia,
  getMimeType,
  EXTENSION_MIME_MAP,
} = require('../whatsapp/mediaHelper');

test('getMimeType resolves MIME types from extensions and file paths', () => {
  assert.equal(getMimeType('photo.jpg'), 'image/jpeg');
  assert.equal(getMimeType('/some/path/image.PNG'), 'image/png');
  assert.equal(getMimeType('audio.ogg'), 'audio/ogg; codecs=opus');
  assert.equal(getMimeType('voice.opus'), 'audio/ogg; codecs=opus');
  assert.equal(getMimeType('video.mp4'), 'video/mp4');
  assert.equal(getMimeType('doc.pdf'), 'application/pdf');
  assert.equal(getMimeType('license.jwt'), 'application/octet-stream');
  assert.equal(getMimeType('unknown.xyz123'), 'application/octet-stream');
  assert.equal(getMimeType(''), 'application/octet-stream');
  assert.equal(getMimeType(null), 'application/octet-stream');
  assert.equal(getMimeType(undefined), 'application/octet-stream');
});

test('fromFilePath loads valid file and constructs internal media object correctly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-media-test-'));
  const testFilePath = path.join(tmpDir, 'sample-photo.png');
  const sampleData = Buffer.from('fake-png-binary-content-12345');
  fs.writeFileSync(testFilePath, sampleData);

  try {
    const media = fromFilePath(testFilePath);

    assert.equal(media.type, 'media');
    assert.equal(media.mimetype, 'image/png');
    assert.equal(media.filename, 'sample-photo.png');
    assert.equal(media.filesize, sampleData.length);
    assert.equal(media.data, sampleData.toString('base64'));

    // Verify binary integrity
    const decoded = Buffer.from(media.data, 'base64');
    assert.deepEqual(decoded, sampleData);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fromFilePath respects custom options (mimetype, filename)', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexus-media-test-'));
  const testFilePath = path.join(tmpDir, 'custom.bin');
  const sampleData = Buffer.from('binary-payload');
  fs.writeFileSync(testFilePath, sampleData);

  try {
    const media = fromFilePath(testFilePath, {
      mimetype: 'application/custom-type',
      filename: 'overridden-name.bin',
    });

    assert.equal(media.type, 'media');
    assert.equal(media.mimetype, 'application/custom-type');
    assert.equal(media.filename, 'overridden-name.bin');
    assert.equal(media.filesize, sampleData.length);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fromFilePath throws error on non-existent file or invalid input', () => {
  // Non-existent file
  assert.throws(() => {
    fromFilePath('/tmp/non_existent_file_path_xyz_98765.png');
  }, /ENOENT/);

  // Invalid inputs
  assert.throws(() => fromFilePath(''), TypeError);
  assert.throws(() => fromFilePath('   '), TypeError);
  assert.throws(() => fromFilePath(null), TypeError);
  assert.throws(() => fromFilePath(undefined), TypeError);
  assert.throws(() => fromFilePath(12345), TypeError);
});

test('fromBase64 creates internal media object from base64 string', () => {
  const rawString = 'license-jwt-content-data';
  const base64Data = Buffer.from(rawString).toString('base64');

  const media = fromBase64('application/octet-stream', base64Data, 'license.jwt');

  assert.equal(media.type, 'media');
  assert.equal(media.mimetype, 'application/octet-stream');
  assert.equal(media.filename, 'license.jwt');
  assert.equal(media.data, base64Data);
  assert.equal(media.filesize, Buffer.byteLength(base64Data, 'base64'));

  // Lossless decoding validation
  const decoded = Buffer.from(media.data, 'base64').toString('utf-8');
  assert.equal(decoded, rawString);
});

test('fromBase64 handles Buffer input and converts to base64 data string', () => {
  const rawBuffer = Buffer.from('buffer-raw-data');
  const media = fromBase64('text/plain', rawBuffer, 'note.txt');

  assert.equal(media.type, 'media');
  assert.equal(media.mimetype, 'text/plain');
  assert.equal(media.filename, 'note.txt');
  assert.equal(media.data, rawBuffer.toString('base64'));
  assert.equal(media.filesize, rawBuffer.length);
});

test('fromBase64 handles options (custom filename and filesize) and null filename', () => {
  const b64 = Buffer.from('data').toString('base64');
  const mediaWithoutName = fromBase64('image/jpeg', b64);
  assert.equal(mediaWithoutName.filename, null);

  const mediaWithOptions = fromBase64('image/jpeg', b64, null, {
    filename: 'custom.jpg',
    filesize: 100,
  });
  assert.equal(mediaWithOptions.filename, 'custom.jpg');
  assert.equal(mediaWithOptions.filesize, 100);
});

test('fromBase64 rejects invalid inputs', () => {
  assert.throws(() => fromBase64('', 'aGVsbG8='), TypeError);
  assert.throws(() => fromBase64(null, 'aGVsbG8='), TypeError);
  assert.throws(() => fromBase64(undefined, 'aGVsbG8='), TypeError);
  assert.throws(() => fromBase64('image/png', ''), Error);
  assert.throws(() => fromBase64('image/png', null), TypeError);
  assert.throws(() => fromBase64('image/png', undefined), TypeError);
  assert.throws(() => fromBase64('image/png', 12345), TypeError);
});

test('fromBuffer constructs internal media object from Buffer', () => {
  const buf = Buffer.from('binary-buffer-test');
  const media = fromBuffer('audio/mp3', buf, 'song.mp3');

  assert.equal(media.type, 'media');
  assert.equal(media.mimetype, 'audio/mp3');
  assert.equal(media.filename, 'song.mp3');
  assert.equal(media.data, buf.toString('base64'));
  assert.equal(media.filesize, buf.length);

  assert.throws(() => fromBuffer('', buf), TypeError);
  assert.throws(() => fromBuffer('audio/mp3', null), TypeError);
  assert.throws(() => fromBuffer('audio/mp3', 'not-a-buffer'), TypeError);
});

test('isMediaObject and isMedia validate internal media contract and reject invalid payloads', () => {
  // Valid media objects
  assert.equal(isMediaObject({ type: 'media', mimetype: 'image/png', data: 'aGVsbG8=' }), true);
  assert.equal(isMediaObject({ mimetype: 'image/jpeg', data: 'aGVsbG8=' }), true);
  assert.equal(isMediaObject({ mimetype: 'application/pdf', data: Buffer.from('abc') }), true);
  assert.equal(isMedia({ type: 'media', mimetype: 'video/mp4', data: 'dmlkZW8=' }), true);

  // Invalid objects and primitives
  assert.equal(isMediaObject({ text: 'hello' }), false);
  assert.equal(isMediaObject({ mimetype: 'image/png' }), false); // missing data
  assert.equal(isMediaObject({ data: 'aGVsbG8=' }), false); // missing mimetype
  assert.equal(isMediaObject('hello'), false);
  assert.equal(isMediaObject(12345), false);
  assert.equal(isMediaObject(null), false);
  assert.equal(isMediaObject(undefined), false);
});
