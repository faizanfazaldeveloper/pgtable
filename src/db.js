/**
 * PgTable: PostgreSQL access layer (runs in the Electron main process only).
 *
 * - One `pg.Pool` per open connection.
 * - Metadata queries (schemas, tables, columns) use pg's normal type parsing.
 * - Data queries return raw PostgreSQL text so values are shown and edited
 *   exactly as stored (no Date/number conversion or precision loss).
 * - Identifiers are always quoted with qi(), values always passed as $n params.
 */
const { Pool } = require('pg');

// Return every value as the raw text Postgres sends, so what the user sees
// and edits is exactly what the database stores (no Date/number coercion).
// Booleans are shown as true/false rather than Postgres's t/f.
const BOOL_OID = 16;
const RAW_TYPES = {
  getTypeParser: (oid) => (oid === BOOL_OID ? (v) => (v === 't' ? 'true' : 'false') : (v) => v),
};

const pools = new Map(); // connectionId -> { pool, running: Map<tabId, pid> }

const qi = (name) => '"' + String(name).replace(/"/g, '""') + '"';
const qt = (schema, table) => `${qi(schema)}.${qi(table)}`;

function stripSslMode(cs) {
  try {
    const u = new URL(cs);
    u.searchParams.delete('sslmode');
    return u.toString();
  } catch {
    return cs;
  }
}

function buildConfig({ connectionString, sslInsecure }) {
  const cfg = {
    connectionString,
    max: 5,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 60000,
    application_name: 'PgTable',
  };
  if (sslInsecure) {
    cfg.connectionString = stripSslMode(connectionString);
    cfg.ssl = { rejectUnauthorized: false };
  }
  return cfg;
}

async function serverInfo(pool) {
  const { rows } = await pool.query(
    `select current_database() as database, current_user as "user",
            current_setting('server_version') as version,
            current_schema() as schema`
  );
  return rows[0];
}

async function test(conn) {
  const pool = new Pool(buildConfig(conn));
  pool.on('error', () => {});
  try {
    return await serverInfo(pool);
  } finally {
    await pool.end().catch(() => {});
  }
}

async function connect(id, conn) {
  await disconnect(id);
  const pool = new Pool(buildConfig(conn));
  pool.on('error', () => {}); // idle client errors must not crash the app
  try {
    const info = await serverInfo(pool);
    pools.set(id, { pool, running: new Map() });
    return info;
  } catch (e) {
    await pool.end().catch(() => {});
    throw e;
  }
}

async function disconnect(id) {
  const s = pools.get(id);
  if (!s) return;
  pools.delete(id);
  await s.pool.end().catch(() => {});
}

function session(id) {
  const s = pools.get(id);
  if (!s) throw new Error('Not connected');
  return s;
}

async function listSchemas(id) {
  const { rows } = await session(id).pool.query(
    `select nspname as name from pg_namespace
     where nspname not in ('pg_catalog','information_schema')
       and nspname not like 'pg\\_toast%' and nspname not like 'pg\\_temp%'
     order by nspname = 'public' desc, nspname`
  );
  return rows.map((r) => r.name);
}

async function listTables(id, schema) {
  const { rows } = await session(id).pool.query(
    `select c.relname as name,
            case c.relkind when 'r' then 'table' when 'p' then 'table'
                           when 'v' then 'view' when 'm' then 'matview'
                           when 'f' then 'foreign' end as kind
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relkind in ('r','p','v','m','f')
       and not c.relispartition
     order by c.relname`,
    [schema]
  );
  return rows;
}

async function getColumns(pool, schema, table) {
  const { rows } = await pool.query(
    `select a.attname as name,
            format_type(a.atttypid, a.atttypmod) as type,
            not a.attnotnull as nullable,
            pg_get_expr(d.adbin, d.adrelid) as "default",
            coalesce(a.attnum = any(i.indkey), false) as pk,
            a.attidentity <> '' or a.attgenerated <> '' as auto
     from pg_attribute a
     join pg_class c on c.oid = a.attrelid
     join pg_namespace n on n.oid = c.relnamespace
     left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
     left join pg_index i on i.indrelid = c.oid and i.indisprimary
     where n.nspname = $1 and c.relname = $2 and a.attnum > 0 and not a.attisdropped
     order by a.attnum`,
    [schema, table]
  );
  return rows;
}

async function getStructure(id, schema, table) {
  const { pool } = session(id);
  const columns = await getColumns(pool, schema, table);
  const { rows: indexes } = await pool.query(
    `select indexname as name, indexdef as definition
     from pg_indexes where schemaname = $1 and tablename = $2 order by indexname`,
    [schema, table]
  );
  const { rows: constraints } = await pool.query(
    `select con.conname as name, pg_get_constraintdef(con.oid) as definition
     from pg_constraint con
     join pg_class c on c.oid = con.conrelid
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relname = $2 order by con.contype, con.conname`,
    [schema, table]
  );
  return { columns, indexes, constraints };
}

async function fetchRows(id, { schema, table, limit = 300, offset = 0, orderBy, orderDir, where }) {
  const { pool } = session(id);
  const columns = await getColumns(pool, schema, table);
  const colNames = new Set(columns.map((c) => c.name));

  let sql = `select * from ${qt(schema, table)}`;
  const filter = where && where.trim() ? ` where ${where}` : '';
  sql += filter;
  if (orderBy && colNames.has(orderBy)) {
    sql += ` order by ${qi(orderBy)} ${orderDir === 'desc' ? 'desc' : 'asc'} nulls last`;
  } else {
    const pks = columns.filter((c) => c.pk).map((c) => qi(c.name));
    if (pks.length) sql += ` order by ${pks.join(', ')}`;
  }
  sql += ` limit ${Number(limit) | 0} offset ${Number(offset) | 0}`;

  const result = await pool.query({ text: sql, rowMode: 'array', types: RAW_TYPES });

  // Exact count for small tables or filtered views, planner estimate for huge ones.
  let total = null;
  let estimated = false;
  const { rows: est } = await pool.query(
    `select c.reltuples::bigint as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = $1 and c.relname = $2`,
    [schema, table]
  );
  const estimate = Number(est[0]?.n ?? -1);
  if (!filter && estimate > 500000) {
    total = estimate;
    estimated = true;
  } else {
    const { rows: cnt } = await pool.query(`select count(*)::bigint as n from ${qt(schema, table)}${filter}`);
    total = Number(cnt[0].n);
  }

  return {
    fields: result.fields.map((f) => f.name),
    rows: result.rows,
    columns,
    total,
    estimated,
  };
}

// changes: { updates: [{ key: {col: val}, set: {col: val} }],
//            inserts: [{ col: val }], deletes: [{ key: {col: val} }] }
// Applied in a single transaction; any failure rolls everything back.
async function applyChanges(id, schema, table, changes) {
  const { pool } = session(id);
  const client = await pool.connect();
  const statements = [];
  const whereFor = (key, params) =>
    Object.entries(key)
      .map(([col, val]) => {
        if (val === null) return `${qi(col)} is null`;
        params.push(val);
        return `${qi(col)} = $${params.length}`;
      })
      .join(' and ');

  try {
    await client.query('begin');
    for (const d of changes.deletes || []) {
      const params = [];
      const text = `delete from ${qt(schema, table)} where ${whereFor(d.key, params)}`;
      const r = await client.query(text, params);
      if (r.rowCount !== 1) throw new Error(`Delete matched ${r.rowCount} rows (expected 1); rolled back.`);
      statements.push(text);
    }
    for (const u of changes.updates || []) {
      const cols = Object.keys(u.set);
      if (!cols.length) continue;
      const params = [];
      const sets = cols.map((c) => {
        params.push(u.set[c]);
        return `${qi(c)} = $${params.length}`;
      });
      const text = `update ${qt(schema, table)} set ${sets.join(', ')} where ${whereFor(u.key, params)}`;
      const r = await client.query(text, params);
      if (r.rowCount !== 1) throw new Error(`Update matched ${r.rowCount} rows (expected 1); rolled back.`);
      statements.push(text);
    }
    for (const ins of changes.inserts || []) {
      const cols = Object.keys(ins);
      const text = cols.length
        ? `insert into ${qt(schema, table)} (${cols.map(qi).join(', ')}) values (${cols.map((_, i) => '$' + (i + 1)).join(', ')})`
        : `insert into ${qt(schema, table)} default values`;
      await client.query(text, cols.map((c) => ins[c]));
      statements.push(text);
    }
    await client.query('commit');
    return { statements };
  } catch (e) {
    await client.query('rollback').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

async function runQuery(id, tabId, sql) {
  const s = session(id);
  const client = await s.pool.connect();
  s.running.set(tabId, client.processID);
  const started = Date.now();
  try {
    let res = await client.query({ text: sql, rowMode: 'array', types: RAW_TYPES });
    const list = Array.isArray(res) ? res : [res];
    return {
      ms: Date.now() - started,
      results: list.map((r) => ({
        command: r.command,
        rowCount: r.rowCount,
        fields: r.fields ? r.fields.map((f) => f.name) : [],
        rows: r.rows || [],
      })),
    };
  } finally {
    s.running.delete(tabId);
    client.release();
  }
}

async function cancelQuery(id, tabId) {
  const s = pools.get(id);
  const pid = s?.running.get(tabId);
  if (!pid) return false;
  await s.pool.query('select pg_cancel_backend($1)', [pid]);
  return true;
}

async function disconnectAll() {
  await Promise.all([...pools.keys()].map(disconnect));
}

module.exports = {
  test, connect, disconnect, disconnectAll, listSchemas, listTables,
  getStructure, fetchRows, applyChanges, runQuery, cancelQuery,
};
