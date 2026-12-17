/**
 * PgTable: saved connections store.
 *
 * Saved connections are kept in ~/.config/PgTable/connections.json (mode 0600).
 * Connection strings (which contain passwords) are encrypted with the OS
 * keyring via Electron safeStorage when available (GNOME Keyring / KWallet).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');

const file = () => path.join(app.getPath('userData'), 'connections.json');

function readAll() {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    return [];
  }
}

function writeAll(list) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(list, null, 2), { mode: 0o600 });
}

function encrypt(s) {
  if (safeStorage.isEncryptionAvailable()) {
    return { enc: true, value: safeStorage.encryptString(s).toString('base64') };
  }
  return { enc: false, value: s };
}

function decrypt(entry) {
  if (!entry.enc) return entry.value;
  return safeStorage.decryptString(Buffer.from(entry.value, 'base64'));
}

function list() {
  return readAll().map((c) => {
    let connectionString = '';
    try {
      connectionString = decrypt(c.secret);
    } catch {
      /* keyring unavailable; user must re-enter */
    }
    return { id: c.id, name: c.name, color: c.color, sslInsecure: !!c.sslInsecure, connectionString };
  });
}

function get(id) {
  return list().find((c) => c.id === id);
}

function save(conn) {
  const all = readAll();
  const id = conn.id || crypto.randomUUID();
  const entry = {
    id,
    name: conn.name || 'Untitled',
    color: conn.color || '#4f8cff',
    sslInsecure: !!conn.sslInsecure,
    secret: encrypt(conn.connectionString || ''),
  };
  const i = all.findIndex((c) => c.id === id);
  if (i >= 0) all[i] = entry;
  else all.push(entry);
  writeAll(all);
  return id;
}

function remove(id) {
  writeAll(readAll().filter((c) => c.id !== id));
}

module.exports = { list, get, save, remove };
