const fs = require('fs/promises');
const path = require('path');
const os = require('os');

function createAuthStoreError(code, details = {}) {
  const error = new Error(code);
  error.code = code;
  Object.assign(error, details);
  return error;
}

function isPermissionError(error) {
  return error?.code === 'EACCES' || error?.code === 'EPERM';
}

class BaileysAuthStore {
  constructor({
    logger = console,
    fsRef = fs,
    pathRef = path,
    authDir,
    env = process.env,
    runtimeDir = process.cwd(),
  } = {}) {
    this.logger = logger;
    this.fs = fsRef;
    this.path = pathRef;
    this.env = env;
    this.runtimeDir = runtimeDir;
    this.authDir = authDir || this._resolveDefaultAuthDir();
    this.fileLocks = new Map();
  }

  _resolveDefaultAuthDir() {
    const company = String(this.env.COMPANY_ID || this.env.COMPANY || 'default-company');
    const instance = String(this.env.BOT_INSTANCE_ID || this.env.BOT_ID || 'default-instance');
    // Place under runtimeDir/data/baileys/<company>_<instance>
    return this.path.join(this.runtimeDir, 'data', 'baileys', `${company}_${instance}`);
  }

  getAuthDir() {
    return this.authDir;
  }

  async prepareDirectory() {
    try {
      const info = await this.fs.stat(this.authDir).catch((e) => {
        if (e?.code === 'ENOENT') return null;
        throw e;
      });

      if (info) {
        if (!info.isDirectory()) {
          throw createAuthStoreError('baileys_auth_directory_invalid', { reason: 'not_a_directory' });
        }
        return this.authDir;
      }

      await this.fs.mkdir(this.authDir, { recursive: true, mode: 0o700 });
      return this.authDir;
    } catch (error) {
      if (isPermissionError(error)) {
        throw createAuthStoreError('baileys_auth_directory_permission_denied');
      }
      throw createAuthStoreError('baileys_auth_directory_prepare_failed');
    }
  }

  sanitizeFileName(fileName) {
    return String(fileName || '')
      .replace(/\//g, '__')
      .replace(/:/g, '-');
  }

  resolveFilePath(fileName) {
    return this.path.join(this.authDir, this.sanitizeFileName(fileName));
  }

  async withFileLock(filePath, callback) {
    const previous = this.fileLocks.get(filePath) || Promise.resolve();
    const next = previous.catch(() => {}).then(callback);
    this.fileLocks.set(filePath, next);
    try {
      return await next;
    } finally {
      if (this.fileLocks.get(filePath) === next) this.fileLocks.delete(filePath);
    }
  }

  async readJsonFile(fileName, reviver) {
    const filePath = this.resolveFilePath(fileName);
    return this.withFileLock(filePath, async () => {
      try {
        const s = await this.fs.readFile(filePath, { encoding: 'utf-8' });
        return JSON.parse(s, reviver);
      } catch (error) {
        if (error?.code === 'ENOENT') return null;
        if (error instanceof SyntaxError) {
          throw createAuthStoreError('baileys_auth_state_invalid_json', { fileName });
        }
        if (isPermissionError(error)) {
          throw createAuthStoreError('baileys_auth_state_permission_denied', { fileName });
        }
        throw createAuthStoreError('baileys_auth_state_read_failed', { fileName });
      }
    });
  }

  async writeJsonFileAtomic(fileName, value, replacer) {
    await this.prepareDirectory();
    const filePath = this.resolveFilePath(fileName);
    const temp = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
    const serialized = JSON.stringify(value, replacer);
    return this.withFileLock(filePath, async () => {
      try {
        await this.fs.writeFile(temp, serialized, { encoding: 'utf-8', mode: 0o600 });
        await this.fs.rename(temp, filePath);
      } catch (error) {
        await this.fs.unlink(temp).catch(() => {});
        if (isPermissionError(error)) {
          throw createAuthStoreError('baileys_auth_state_permission_denied', { fileName });
        }
        throw createAuthStoreError('baileys_auth_state_write_failed', { fileName });
      }
    });
  }

  async removeFile(fileName) {
    const filePath = this.resolveFilePath(fileName);
    return this.withFileLock(filePath, async () => {
      try {
        await this.fs.unlink(filePath);
      } catch (error) {
        if (error?.code === 'ENOENT') return;
        if (isPermissionError(error)) {
          throw createAuthStoreError('baileys_auth_state_permission_denied', { fileName });
        }
        throw createAuthStoreError('baileys_auth_state_delete_failed', { fileName });
      }
    });
  }

  async createAuthState({ baileysModule } = {}) {
    if (!baileysModule?.proto || !baileysModule?.BufferJSON || !baileysModule?.initAuthCreds) {
      throw createAuthStoreError('baileys_module_incomplete');
    }

    await this.prepareDirectory();

    const { proto, BufferJSON, initAuthCreds } = baileysModule;
    const creds = (await this.readJsonFile('creds.json', BufferJSON.reviver)) || initAuthCreds();

    return {
      state: {
        creds,
        keys: {
          get: async (type, ids) => {
            const data = {};
            await Promise.all(ids.map(async (id) => {
              let value = await this.readJsonFile(`${type}-${id}.json`, BufferJSON.reviver);
              if (type === 'app-state-sync-key' && value) {
                value = proto.Message.AppStateSyncKeyData.fromObject(value);
              }
              data[id] = value;
            }));
            return data;
          },
          set: async (data) => {
            const tasks = [];
            for (const category of Object.keys(data || {})) {
              for (const id of Object.keys(data[category] || {})) {
                const value = data[category][id];
                const fileName = `${category}-${id}.json`;
                tasks.push(value
                  ? this.writeJsonFileAtomic(fileName, value, BufferJSON.replacer)
                  : this.removeFile(fileName));
              }
            }
            await Promise.all(tasks);
          },
        },
      },
      saveCreds: async () => {
        await this.writeJsonFileAtomic('creds.json', creds, BufferJSON.replacer);
      },
    };
  }
}

module.exports = {
  BaileysAuthStore,
};
