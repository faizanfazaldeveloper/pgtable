/**
 * PgTable: Electron main process.
 *
 * Creates the app window with a locked-down renderer (context isolation,
 * sandbox, no Node.js integration) and registers the IPC handlers the UI
 * calls through `window.api` (see preload.js).
 *
 * Every handler replies with `{ ok: true, data }` or `{ ok: false, error }`
 * so database errors reach the UI as plain messages.
 */
const { app, BrowserWindow, ipcMain, Menu, clipboard } = require('electron');
const path = require('path');
const db = require('./src/db');
const store = require('./src/store');

function createWindow() {
  const win = new BrowserWindow({
    width: 1400,
    height: 880,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#1b1d23',
    title: 'PgTable',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Block navigation away from the app (e.g. dropped files / links).
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (process.argv.includes('--devtools')) win.webContents.openDevTools();
}

// Wrap handlers so errors reach the renderer as { error } instead of
// Electron's noisy "Error invoking remote method" wrapper.
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err.message || String(err) };
    }
  });
}

handle('conn:list', () => store.list());
handle('conn:save', (c) => store.save(c));
handle('conn:remove', (id) => store.remove(id));
handle('conn:test', (c) => db.test(c));
handle('conn:connect', (id) => {
  const c = store.get(id);
  if (!c) throw new Error('Connection not found');
  if (!c.connectionString) throw new Error('Saved connection string could not be decrypted; edit and re-enter it.');
  return db.connect(id, c);
});
handle('conn:disconnect', (id) => db.disconnect(id));

handle('db:schemas', (id) => db.listSchemas(id));
handle('db:tables', (id, schema) => db.listTables(id, schema));
handle('db:structure', (id, schema, table) => db.getStructure(id, schema, table));
handle('db:rows', (id, opts) => db.fetchRows(id, opts));
handle('db:apply', (id, schema, table, changes) => db.applyChanges(id, schema, table, changes));
handle('db:query', (id, tabId, sql) => db.runQuery(id, tabId, sql));
handle('db:cancel', (id, tabId) => db.cancelQuery(id, tabId));

handle('clipboard:write', (text) => clipboard.writeText(String(text)));

app.whenReady().then(createWindow);
app.on('window-all-closed', async () => {
  await db.disconnectAll();
  app.quit();
});
