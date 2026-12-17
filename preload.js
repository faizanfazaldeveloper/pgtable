/**
 * PgTable: preload bridge.
 *
 * Exposes a small, fixed API to the renderer as `window.api`. Each method
 * forwards to an IPC channel handled in main.js and turns `{ ok: false }`
 * replies into thrown Errors, so the UI can simply `await` and `try/catch`.
 */
const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.data;
};

contextBridge.exposeInMainWorld('api', {
  listConnections: () => call('conn:list'),
  saveConnection: (c) => call('conn:save', c),
  removeConnection: (id) => call('conn:remove', id),
  testConnection: (c) => call('conn:test', c),
  connect: (id) => call('conn:connect', id),
  disconnect: (id) => call('conn:disconnect', id),
  schemas: (id) => call('db:schemas', id),
  tables: (id, schema) => call('db:tables', id, schema),
  structure: (id, schema, table) => call('db:structure', id, schema, table),
  rows: (id, opts) => call('db:rows', id, opts),
  apply: (id, schema, table, changes) => call('db:apply', id, schema, table, changes),
  query: (id, tabId, sql) => call('db:query', id, tabId, sql),
  cancel: (id, tabId) => call('db:cancel', id, tabId),
  copy: (text) => call('clipboard:write', text),
});
