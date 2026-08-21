'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Common MIME type mapping by file extension.
 * Used to infer the MIME type when reading from a local file path.
 */
const EXTENSION_MIME_MAP = {
  // Images
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.tiff': 'image/tiff',
  '.tif': 'image/tiff',

  // Audio
  '.ogg': 'audio/ogg; codecs=opus',
  '.opus': 'audio/ogg; codecs=opus',
  '.mp3': 'audio/mp3',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.amr': 'audio/amr',

  // Video
  '.mp4': 'video/mp4',
  '.3gp': 'video/3gpp',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',

  // Documents and application files
  '.jwt': 'application/octet-stream',
  '.pdf': 'application/pdf',
  '.json': 'application/json',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
  '.gz': 'application/gzip',
  '.tar': 'application/x-tar',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};

/**
 * Resolves a MIME type from a given file path or file extension.
 *
 * @param {string} filePathOrExt - File path or file extension (e.g. '.png' or 'photo.jpg')
 * @returns {string} Inferred MIME type or 'application/octet-stream' default
 */
function getMimeType(filePathOrExt) {
  if (!filePathOrExt || typeof filePathOrExt !== 'string') {
    return 'application/octet-stream';
  }
  const ext = path.extname(filePathOrExt).toLowerCase();
  return EXTENSION_MIME_MAP[ext] || 'application/octet-stream';
}

/**
 * Validates whether an entity conforms to the internal media object contract.
 *
 * @param {any} obj - Object to validate
 * @returns {boolean} True if valid internal media descriptor, false otherwise
 */
function isMediaObject(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (obj.type === 'media' && typeof obj.mimetype === 'string' && (typeof obj.data === 'string' || Buffer.isBuffer(obj.data))) {
    return true;
  }
  const hasMimetype = typeof obj.mimetype === 'string' && obj.mimetype.length > 0;
  const hasData = (typeof obj.data === 'string' && obj.data.length > 0) || Buffer.isBuffer(obj.data);
  return hasMimetype && hasData;
}

/**
 * Creates an internal media descriptor from a local file path.
 *
 * @param {string} filePath - Absolute or relative path to the local file
 * @param {object} [options={}] - Additional options (custom mimetype, filename, etc.)
 * @param {string} [options.mimetype] - Explicit MIME type override
 * @param {string} [options.filename] - Explicit file name override
 * @returns {{ type: 'media', mimetype: string, data: string, filename: string, filesize: number }}
 */
function fromFilePath(filePath, options = {}) {
  if (!filePath || typeof filePath !== 'string' || !filePath.trim()) {
    throw new TypeError('filePath must be a non-empty string');
  }

  const resolvedPath = path.resolve(filePath);
  const buffer = fs.readFileSync(resolvedPath);
  const mimetype = options.mimetype || getMimeType(resolvedPath);
  const filename = options.filename || path.basename(resolvedPath);
  const filesize = buffer.length;

  return {
    type: 'media',
    mimetype,
    data: buffer.toString('base64'),
    filename,
    filesize,
  };
}

/**
 * Creates an internal media descriptor from a Base64-encoded string or Buffer.
 *
 * @param {string} mimetype - MIME type of the media (e.g. 'image/jpeg', 'application/octet-stream')
 * @param {string|Buffer} base64Data - Base64-encoded string or binary Buffer
 * @param {string|null} [filename=null] - Document / file name
 * @param {object} [options={}] - Additional options (filesize, etc.)
 * @returns {{ type: 'media', mimetype: string, data: string, filename: string|null, filesize: number|null }}
 */
function fromBase64(mimetype, base64Data, filename = null, options = {}) {
  if (!mimetype || typeof mimetype !== 'string' || !mimetype.trim()) {
    throw new TypeError('mimetype must be a non-empty string');
  }

  if (!base64Data || (typeof base64Data !== 'string' && !Buffer.isBuffer(base64Data))) {
    throw new TypeError('base64Data must be a non-empty string or Buffer');
  }

  let dataStr;
  let computedSize = null;

  if (Buffer.isBuffer(base64Data)) {
    dataStr = base64Data.toString('base64');
    computedSize = base64Data.length;
  } else {
    dataStr = base64Data.trim();
    if (!dataStr) {
      throw new Error('base64Data cannot be empty');
    }
    computedSize = options.filesize !== undefined ? options.filesize : Buffer.byteLength(dataStr, 'base64');
  }

  const finalFilename = filename || options.filename || null;
  const finalFilesize = options.filesize !== undefined ? options.filesize : computedSize;

  return {
    type: 'media',
    mimetype: mimetype.trim(),
    data: dataStr,
    filename: finalFilename,
    filesize: finalFilesize,
  };
}

/**
 * Creates an internal media descriptor from a binary Buffer.
 *
 * @param {string} mimetype - MIME type of the media
 * @param {Buffer} buffer - Binary Buffer
 * @param {string|null} [filename=null] - Document / file name
 * @param {object} [options={}] - Additional options
 * @returns {{ type: 'media', mimetype: string, data: string, filename: string|null, filesize: number }}
 */
function fromBuffer(mimetype, buffer, filename = null, options = {}) {
  if (!mimetype || typeof mimetype !== 'string' || !mimetype.trim()) {
    throw new TypeError('mimetype must be a non-empty string');
  }

  if (!buffer || !Buffer.isBuffer(buffer)) {
    throw new TypeError('buffer must be a Buffer instance');
  }

  const finalFilename = filename || options.filename || null;

  return {
    type: 'media',
    mimetype: mimetype.trim(),
    data: buffer.toString('base64'),
    filename: finalFilename,
    filesize: buffer.length,
  };
}

module.exports = {
  fromFilePath,
  fromBase64,
  fromBuffer,
  isMediaObject,
  isMedia: isMediaObject,
  getMimeType,
  EXTENSION_MIME_MAP,
};
