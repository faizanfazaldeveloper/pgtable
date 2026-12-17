# Architecture

PgTable is an [Electron](https://www.electronjs.org/) app with three layers:

```
┌──────────────────────────── Renderer (renderer/) ────────────────────────────┐
│  Plain HTML/CSS/JS UI. No Node.js access. Talks only through window.api.     │
└──────────────────────────────────┬───────────────────────────────────────────┘
                                   │ window.api.*  (contextBridge, preload.js)
                                   ▼ ipcRenderer.invoke(channel, ...args)
┌──────────────────────────── Main process (main.js) ──────────────────────────┐
│  Creates the window, registers IPC handlers, returns {ok, data | error}.     │
│      ├── src/store.js  → ~/.config/PgTable/connections.json (encrypted)      │
│      └── src/db.js     → pg connection pools → PostgreSQL server             │
└──────────────────────────────────────────────────────────────────────────────┘
```

## Files

| File | Responsibility |
| --- | --- |
| `main.js` | Window creation, removes the menu bar, blocks navigation and pop-ups, IPC handlers |
| `preload.js` | Exposes a small, fixed API (`window.api`) to the UI and turns `{ok:false}` into thrown errors |
| `src/db.js` | Connection pools, metadata queries, paging, transactional saves, running and cancelling queries |
| `src/store.js` | Reading and writing saved connections, encrypted with Electron `safeStorage` |
| `renderer/app.js` | All UI state and rendering (connection manager, sidebar, tabs, grid, editor) |
| `renderer/index.html` | Static page shell, strict Content-Security-Policy |
| `renderer/styles.css` | Dark theme |

## IPC API

Every handler returns `{ ok: true, data }` or `{ ok: false, error: "message" }`.
`preload.js` turns that into a resolved value or a thrown `Error`.

| `window.api` method | Channel | Description |
| --- | --- | --- |
| `listConnections()` | `conn:list` | Saved connections (connection strings decrypted) |
| `saveConnection(c)` | `conn:save` | Create or update a connection, returns its id |
| `removeConnection(id)` | `conn:remove` | Delete a saved connection |
| `testConnection(c)` | `conn:test` | Connect once, return server info, disconnect |
| `connect(id)` | `conn:connect` | Open a pool for a saved connection |
| `disconnect(id)` | `conn:disconnect` | Close the pool |
| `schemas(id)` | `db:schemas` | User schemas (system schemas hidden) |
| `tables(id, schema)` | `db:tables` | Tables, views, matviews and foreign tables |
| `structure(id, schema, table)` | `db:structure` | Columns, constraints, indexes |
| `rows(id, opts)` | `db:rows` | One page of rows plus column metadata and total count |
| `apply(id, schema, table, changes)` | `db:apply` | Transactional insert/update/delete |
| `query(id, tabId, sql)` | `db:query` | Run arbitrary SQL, returns every result set |
| `cancel(id, tabId)` | `db:cancel` | `pg_cancel_backend` on the tab's running query |
| `copy(text)` | `clipboard:write` | Write to the system clipboard |

### `rows` options

```js
{ schema, table, limit = 300, offset = 0, orderBy, orderDir: 'asc' | 'desc', where }
```

Returns `{ fields, rows (arrays), columns (metadata), total, estimated }`.

### `apply` payload

```js
{
  deletes: [{ key: { id: '5' } }],
  updates: [{ key: { id: '1' }, set: { name: 'New', email: null } }],
  inserts: [{ name: 'Alice' }]          // omitted columns use DEFAULT
}
```

The order inside the transaction is deletes, then updates, then inserts. Each update and delete must
affect exactly one row, otherwise the whole transaction is rolled back.

## Key design decisions

### Values are shown and sent as raw text
Data queries use a custom `pg` type parser that returns PostgreSQL's text output unchanged
(booleans become `true`/`false`). This means:
- What you see is exactly what's stored. No timezone shifts on timestamps, no float rounding, no
  precision loss on `bigint` or `numeric`.
- Edited values are sent back as text parameters, and PostgreSQL converts them using the column type.

Metadata queries (columns, schemas) use the normal parsers, so flags come back as real booleans.

### Rows are returned as arrays
`rowMode: 'array'` keeps duplicate column names in query results (e.g. `select a.id, b.id …`),
which an object-based row would silently merge.

### Row identity uses the primary key
Updates and deletes target rows with `WHERE pk = $n` built from the values as they were loaded.
Tables without a primary key are read-only in the grid, because there's no reliable way to target a
single row.

### One pool per connection
Each open connection has a `pg.Pool` (max 5 clients, 10 s connect timeout). The SQL editor takes a
dedicated client for each run and records its backend PID, so **Cancel** can call
`pg_cancel_backend(pid)` from another client.

### Identifier quoting
Schema, table and column names are always double-quoted, with embedded `"` escaped
(`qi()` in `db.js`). Names with spaces, capitals or quotes work. Values always go through `$n`
parameters, never string concatenation. The only raw SQL accepted is the user's own `WHERE` filter
and SQL editor text, both run with the connected user's permissions.

## Security model

- The renderer runs with `contextIsolation: true`, `nodeIntegration: false` and `sandbox: true`.
- A Content-Security-Policy allows only local scripts (`default-src 'self'`).
- Navigation and `window.open` are blocked. The app never loads remote content.
- Database values are inserted into the page with `textContent` / text nodes, never `innerHTML`,
  so data in your tables can't inject HTML or script.
- Connection strings are encrypted at rest with `safeStorage` (the OS keyring), and
  `connections.json` is written with mode `0600`.
- The only network connections the app makes are to the databases you configure.
