/**
 * PgTable: renderer (UI).
 *
 * Plain JavaScript, no framework. Sections:
 *   - Connection manager: saved connections list and form
 *   - Workspace: sidebar (schemas, tables) and tabs
 *   - Table data view: paged grid, sorting, filtering, inline editing
 *   - Structure view: columns, constraints, indexes
 *   - SQL editor: run scripts and selections, multiple result sets, cancel
 *
 * All database values are put into the page as text nodes (never innerHTML),
 * so data cannot inject markup or script.
 */
/* global api */
'use strict';

// ---------- tiny DOM helper ----------
function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const $ = (s) => document.querySelector(s);

const PAGE_SIZE = 300;
const MAX_RENDER = 2000;

const state = {
  connections: [],
  editingId: null,
  conn: null, // { id, name, color, info }
  schema: null,
  tables: [],
  tabs: [],
  activeTab: null,
};
let tabSeq = 0;

// ---------- toast / context menu ----------
let toastTimer;
function toast(msg, isErr) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast' + (isErr ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), isErr ? 7000 : 2800);
}

function showMenu(x, y, items) {
  const m = $('#ctx-menu');
  m.replaceChildren(
    ...items.map((it) =>
      it === '-'
        ? h('hr')
        : h('div', { class: it.disabled ? 'disabled' : '', onclick: () => { hideMenu(); it.action(); } }, it.label)
    )
  );
  m.classList.remove('hidden');
  const r = m.getBoundingClientRect();
  m.style.left = Math.min(x, innerWidth - r.width - 6) + 'px';
  m.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
}
const hideMenu = () => $('#ctx-menu').classList.add('hidden');
document.addEventListener('mousedown', (e) => { if (!e.target.closest('#ctx-menu')) hideMenu(); });

// =====================================================================
// Connection manager
// =====================================================================
async function loadConnections() {
  state.connections = await api.listConnections();
  renderConnList();
}

function hostOf(cs) {
  try {
    const u = new URL(cs);
    return `${u.username ? u.username + '@' : ''}${u.hostname}${u.port ? ':' + u.port : ''}${u.pathname}`;
  } catch {
    return 'invalid connection string';
  }
}

function renderConnList() {
  const list = $('#conn-list');
  if (!state.connections.length) {
    list.replaceChildren(h('div', { class: 'empty' }, 'No saved connections yet.'));
    return;
  }
  list.replaceChildren(
    ...state.connections.map((c) =>
      h('div', {
        class: 'conn-item' + (c.id === state.editingId ? ' selected' : ''),
        onclick: () => editConnection(c),
        ondblclick: () => openConnection(c.id),
        title: 'Double-click to connect',
      },
        h('span', { class: 'dot', style: `background:${c.color}` }),
        h('div', { class: 'meta' }, h('div', {}, c.name), h('div', {}, hostOf(c.connectionString))),
        h('button', { class: 'btn small', onclick: (e) => { e.stopPropagation(); openConnection(c.id); } }, 'Connect')
      )
    )
  );
}

function formValues() {
  const f = $('#conn-form');
  return {
    id: state.editingId || undefined,
    name: f.elements.connName.value.trim(),
    connectionString: f.elements.connectionString.value.trim(),
    sslInsecure: f.elements.sslInsecure.checked,
    color: f.elements.color.value,
  };
}

function setFormMsg(text, kind) {
  const m = $('#form-msg');
  m.textContent = text;
  m.className = 'form-msg ' + (kind || '');
}

function editConnection(c) {
  const f = $('#conn-form');
  state.editingId = c ? c.id : null;
  f.elements.connName.value = c ? c.name : '';
  f.elements.connectionString.value = c ? c.connectionString : '';
  f.elements.sslInsecure.checked = c ? c.sslInsecure : false;
  f.elements.color.value = c ? c.color : '#4f8cff';
  $('#form-title').textContent = c ? `Edit “${c.name}”` : 'New PostgreSQL connection';
  $('#btn-delete-conn').classList.toggle('hidden', !c);
  setFormMsg('');
  renderConnList();
  f.elements.connName.focus();
}

async function saveForm() {
  const v = formValues();
  if (!v.name || !v.connectionString) {
    setFormMsg('Name and connection string are required.', 'err');
    return null;
  }
  if (!/^postgres(ql)?:\/\//i.test(v.connectionString)) {
    setFormMsg('Connection string should start with postgresql:// or postgres://', 'err');
    return null;
  }
  const id = await api.saveConnection(v);
  state.editingId = id;
  await loadConnections();
  $('#btn-delete-conn').classList.remove('hidden');
  return id;
}

$('#btn-new-conn').onclick = () => editConnection(null);
$('#conn-form').onsubmit = async (e) => {
  e.preventDefault();
  if (await saveForm()) setFormMsg('Saved.', 'ok');
};
$('#btn-test').onclick = async () => {
  const v = formValues();
  setFormMsg('Connecting…');
  try {
    const info = await api.testConnection(v);
    setFormMsg(`✓ Connected to ${info.database} as ${info.user} (PostgreSQL ${info.version})`, 'ok');
  } catch (e) {
    setFormMsg('✗ ' + e.message, 'err');
  }
};
$('#btn-save-connect').onclick = async () => {
  const id = await saveForm();
  if (id) openConnection(id);
};
$('#btn-delete-conn').onclick = async () => {
  const c = state.connections.find((x) => x.id === state.editingId);
  if (!c || !confirm(`Delete connection “${c.name}”?`)) return;
  await api.removeConnection(c.id);
  editConnection(null);
  loadConnections();
};

// =====================================================================
// Workspace
// =====================================================================
async function openConnection(id) {
  const c = state.connections.find((x) => x.id === id);
  setFormMsg('Connecting…');
  try {
    const info = await api.connect(id);
    setFormMsg('');
    state.conn = { ...c, info };
    state.tabs = [];
    state.activeTab = null;
    $('#home').classList.add('hidden');
    $('#workspace').classList.remove('hidden');
    $('#ws-dot').style.background = c.color;
    $('#ws-name').textContent = c.name;
    $('#ws-sub').textContent = `${info.database} · PG ${info.version.split(' ')[0]}`;
    document.title = `${c.name} — PgTable`;
    const schemas = await api.schemas(id);
    const sel = $('#schema-select');
    sel.replaceChildren(...schemas.map((s) => h('option', { value: s }, s)));
    state.schema = schemas.includes(info.schema) ? info.schema : schemas[0];
    sel.value = state.schema;
    await loadTables();
    renderTabs();
    renderContent();
  } catch (e) {
    setFormMsg('✗ ' + e.message, 'err');
    editConnection(c);
    setFormMsg('✗ ' + e.message, 'err');
  }
}

async function closeConnection() {
  if (state.tabs.some(isDirty) && !confirm('You have unsaved changes. Disconnect anyway?')) return;
  await api.disconnect(state.conn.id);
  state.conn = null;
  document.title = 'PgTable';
  $('#workspace').classList.add('hidden');
  $('#home').classList.remove('hidden');
}
$('#btn-disconnect').onclick = closeConnection;

async function loadTables() {
  try {
    state.tables = await api.tables(state.conn.id, state.schema);
  } catch (e) {
    state.tables = [];
    toast(e.message, true);
  }
  renderTableList();
}

$('#schema-select').onchange = (e) => {
  state.schema = e.target.value;
  loadTables();
};
$('#table-filter').oninput = renderTableList;

function renderTableList() {
  const q = $('#table-filter').value.trim().toLowerCase();
  const tab = activeTab();
  const items = state.tables.filter((t) => t.name.toLowerCase().includes(q));
  $('#table-list').replaceChildren(
    ...(items.length
      ? items.map((t) =>
          h('div', {
            class: 'tbl' + (tab && tab.type === 'table' && tab.schema === state.schema && tab.table === t.name ? ' active' : ''),
            onclick: () => openTable(state.schema, t.name, t.kind),
            title: `${t.kind}: ${state.schema}.${t.name}`,
          },
            h('span', { class: 'ico ' + (t.kind === 'table' ? '' : 'view') }, t.kind === 'table' ? '▦' : '◫'),
            h('span', {}, t.name)
          )
        )
      : [h('div', { class: 'empty' }, state.tables.length ? 'No matches' : 'No tables in this schema')])
  );
}

// ---------- tabs ----------
const activeTab = () => state.tabs.find((t) => t.id === state.activeTab);
const isDirty = (t) => t.type === 'table' && (t.edits.size || t.deleted.size || t.inserts.length);

function openTable(schema, table, kind) {
  let tab = state.tabs.find((t) => t.type === 'table' && t.schema === schema && t.table === table);
  if (!tab) {
    tab = {
      id: ++tabSeq, type: 'table', schema, table, kind, title: table,
      view: 'data', page: 0, orderBy: null, orderDir: 'asc', where: '',
      data: null, structure: null, loading: false, error: null,
      edits: new Map(), deleted: new Set(), inserts: [], sel: null,
    };
    state.tabs.push(tab);
  }
  activate(tab.id);
  if (!tab.data) loadRows(tab);
}

function newQueryTab(sql = '') {
  const n = state.tabs.filter((t) => t.type === 'query').length + 1;
  const tab = { id: ++tabSeq, type: 'query', title: `Query ${n}`, sql, results: null, resultIdx: 0, running: false, error: null, ms: 0 };
  state.tabs.push(tab);
  activate(tab.id);
  setTimeout(() => $('.editor')?.focus(), 0);
}
$('#btn-new-query').onclick = () => newQueryTab();

function activate(id) {
  state.activeTab = id;
  renderTabs();
  renderContent();
  renderTableList();
}

function closeTab(id) {
  const i = state.tabs.findIndex((t) => t.id === id);
  if (i < 0) return;
  if (isDirty(state.tabs[i]) && !confirm('Discard unsaved changes in this tab?')) return;
  state.tabs.splice(i, 1);
  if (state.activeTab === id) state.activeTab = (state.tabs[i] || state.tabs[i - 1] || {}).id ?? null;
  renderTabs();
  renderContent();
  renderTableList();
}

function renderTabs() {
  $('#tabbar').replaceChildren(
    ...state.tabs.map((t) =>
      h('div', {
        class: 'tab' + (t.id === state.activeTab ? ' active' : ''),
        onclick: () => activate(t.id),
        onauxclick: (e) => { if (e.button === 1) closeTab(t.id); },
        title: t.type === 'table' ? `${t.schema}.${t.table}` : t.title,
      },
        h('span', { class: 'muted' }, t.type === 'table' ? '▦' : '⌨'),
        h('span', { class: 't' }, t.title),
        isDirty(t) ? h('span', { class: 'dirty' }, '●') : null,
        h('button', { class: 'x', onclick: (e) => { e.stopPropagation(); closeTab(t.id); } }, '✕')
      )
    )
  );
}

function renderContent() {
  const tab = activeTab();
  const content = $('#content');
  const prevScroll = content.querySelector('.grid-wrap');
  const scroll = prevScroll ? [prevScroll.scrollTop, prevScroll.scrollLeft] : null;
  let node;
  if (!tab) {
    node = h('div', { class: 'welcome' },
      h('h3', {}, 'Pick a table from the sidebar'),
      h('p', {}, 'or open a SQL editor with ', h('kbd', {}, 'Ctrl+T')));
  } else if (tab.type === 'table') {
    node = tab.view === 'data' ? renderTableData(tab) : renderStructure(tab);
  } else {
    node = renderQuery(tab);
  }
  content.replaceChildren(node);
  if (scroll && tab && tab._keepScroll) {
    const g = content.querySelector('.grid-wrap');
    if (g) [g.scrollTop, g.scrollLeft] = scroll;
  }
  if (tab) tab._keepScroll = false;
}
const rerender = (tab) => { tab._keepScroll = true; renderContent(); renderTabs(); };

// =====================================================================
// Table data view
// =====================================================================
async function loadRows(tab, { force } = {}) {
  if (!force && isDirty(tab) && !confirm('Discard unsaved changes?')) return;
  tab.loading = true;
  tab.error = null;
  if (tab.id === state.activeTab) renderContent();
  try {
    tab.data = await api.rows(state.conn.id, {
      schema: tab.schema, table: tab.table, limit: PAGE_SIZE, offset: tab.page * PAGE_SIZE,
      orderBy: tab.orderBy, orderDir: tab.orderDir, where: tab.where,
    });
  } catch (e) {
    tab.error = e.message;
  }
  tab.edits = new Map();
  tab.deleted = new Set();
  tab.inserts = [];
  tab.sel = null;
  tab.loading = false;
  if (tab.id === state.activeTab) { renderContent(); renderTabs(); }
}

function pkInfo(tab) {
  const d = tab.data;
  if (!d) return { pkIdx: [], editable: false };
  const pkNames = d.columns.filter((c) => c.pk).map((c) => c.name);
  const pkIdx = pkNames.map((n) => d.fields.indexOf(n));
  return { pkIdx, editable: tab.kind === 'table' && pkIdx.length > 0 && !pkIdx.includes(-1) };
}

function renderTableData(tab) {
  const d = tab.data;
  const { editable } = pkInfo(tab);
  const dirty = isDirty(tab);
  const pages = d ? Math.max(1, Math.ceil(d.total / PAGE_SIZE)) : 1;

  const whereInput = h('input', {
    class: 'where', placeholder: 'WHERE …   e.g.  status = \'active\' and id > 100', spellcheck: 'false',
    value: tab.where,
    onkeydown: (e) => {
      if (e.key === 'Enter') { tab.where = e.target.value; tab.page = 0; loadRows(tab); }
    },
  });

  const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'seg' },
      h('button', { class: 'btn' + (tab.view === 'data' ? ' on' : ''), onclick: () => { tab.view = 'data'; renderContent(); } }, 'Data'),
      h('button', { class: 'btn' + (tab.view === 'structure' ? ' on' : ''), onclick: () => showStructure(tab) }, 'Structure')),
    h('button', { class: 'btn', title: 'Refresh (F5)', onclick: () => loadRows(tab) }, '⟳'),
    whereInput,
    h('button', { class: 'btn', disabled: tab.kind !== 'table', title: 'Add row', onclick: () => addRow(tab) }, '＋ Row'),
    h('button', { class: 'btn', disabled: !editable || !tab.sel, title: 'Delete selected row', onclick: () => toggleDelete(tab) }, '− Row'),
    h('button', { class: 'btn', disabled: !dirty, onclick: () => { if (confirm('Discard all pending changes?')) { tab.edits.clear(); tab.deleted.clear(); tab.inserts = []; rerender(tab); } } }, 'Discard'),
    h('button', { class: 'btn' + (dirty ? ' save-on' : ''), disabled: !dirty, title: 'Save changes (Ctrl+S)', onclick: () => saveChanges(tab) }, 'Save'));

  let body;
  if (tab.loading && !d) body = h('div', { class: 'welcome' }, 'Loading…');
  else if (!d) body = h('div', { class: 'welcome' }, '');
  else body = buildDataGrid(tab, editable);

  const status = h('div', { class: 'statusbar' },
    tab.error ? h('span', { class: 'err' }, tab.error) :
      d ? h('span', {}, `${d.estimated ? '~' : ''}${d.total.toLocaleString()} rows${!editable && tab.kind === 'table' ? ' · read-only (no primary key)' : tab.kind !== 'table' ? ` · ${tab.kind} (read-only)` : ''}`) : null,
    tab.loading ? h('span', {}, 'Loading…') : null,
    dirty ? h('span', { style: 'color:var(--yellow)' }, `${tab.edits.size} edited · ${tab.inserts.length} new · ${tab.deleted.size} deleted`) : null,
    h('span', { class: 'spacer' }),
    h('button', { class: 'btn small', disabled: tab.page === 0, onclick: () => { tab.page--; loadRows(tab); } }, '‹'),
    h('span', {}, `Page ${tab.page + 1} / ${pages.toLocaleString()}`),
    h('button', { class: 'btn small', disabled: tab.page + 1 >= pages, onclick: () => { tab.page++; loadRows(tab); } }, '›'));

  return h('div', { style: 'display:contents' }, toolbar, body, status);
}

function displayValue(v) {
  if (v === null) return h('span', { class: 'null' }, 'NULL');
  if (v === undefined) return h('span', { class: 'dflt' }, 'DEFAULT');
  const s = String(v);
  return s.length > 300 ? s.slice(0, 300) + '…' : s;
}

function buildDataGrid(tab, editable) {
  const d = tab.data;
  const colMeta = Object.fromEntries(d.columns.map((c) => [c.name, c]));

  const head = h('tr', {}, h('th', { class: 'rn' }, '#'),
    ...d.fields.map((f) => {
      const m = colMeta[f] || {};
      return h('th', {
        title: `${f} ${m.type || ''}${m.nullable === false ? ' NOT NULL' : ''}${m.default ? ' DEFAULT ' + m.default : ''}`,
        onclick: () => {
          if (isDirty(tab) && !confirm('Discard unsaved changes?')) return;
          tab.orderDir = tab.orderBy === f && tab.orderDir === 'asc' ? 'desc' : 'asc';
          tab.orderBy = f;
          loadRows(tab, { force: true });
        },
      },
        m.pk ? h('span', { class: 'pk' }, '🔑') : null, f,
        h('span', { class: 'ty' }, m.type || ''),
        tab.orderBy === f ? h('span', { class: 'sort' }, tab.orderDir === 'asc' ? '▲' : '▼') : null);
    }));

  const rows = [];
  tab.inserts.forEach((ins, i) => {
    rows.push(buildRow(tab, 'n' + i, '+', d.fields.map((f) => (f in ins ? ins[f] : undefined)), true, true));
  });
  d.rows.forEach((r, i) => {
    const ed = tab.edits.get(i) || {};
    const vals = d.fields.map((f, c) => (f in ed ? ed[f] : r[c]));
    rows.push(buildRow(tab, String(i), tab.page * PAGE_SIZE + i + 1, vals, editable, false, ed));
  });

  const table = h('table', { class: 'grid' }, h('thead', {}, head), h('tbody', {}, rows));
  if (!d.rows.length && !tab.inserts.length) {
    return h('div', { class: 'grid-wrap' }, table, h('div', { class: 'empty' }, 'No rows'));
  }
  return h('div', { class: 'grid-wrap', tabindex: '0', onkeydown: (e) => gridKeys(e, tab, editable) }, table);
}

function buildRow(tab, rk, label, vals, editable, isNew, edited = {}) {
  const d = tab.data;
  const isSelRow = tab.sel && tab.sel.r === rk;
  const cls = [isNew ? 'new' : '', tab.deleted.has(Number(rk)) && !isNew ? 'del' : '', isSelRow ? 'sel' : ''].join(' ');
  return h('tr', { class: cls },
    h('td', { class: 'rn', onclick: () => { tab.sel = { r: rk, c: 0 }; rerender(tab); } }, label),
    ...vals.map((v, c) => {
      const f = d.fields[c];
      const td = h('td', {
        class: [(f in edited) ? 'edited' : '', isSelRow && tab.sel.c === c ? 'cell-sel' : ''].join(' '),
        title: v == null ? '' : String(v).slice(0, 2000),
        onclick: () => { tab.sel = { r: rk, c }; markSelection(tab); },
        ondblclick: () => { if (editable) startEdit(tab, rk, c, td); },
        oncontextmenu: (e) => {
          e.preventDefault();
          tab.sel = { r: rk, c };
          markSelection(tab);
          cellMenu(e, tab, rk, c, v, vals, editable, isNew);
        },
      }, displayValue(v));
      td.dataset.r = rk;
      td.dataset.c = c;
      return td;
    }));
}

// Update selection highlight without rebuilding the grid.
function markSelection(tab) {
  const wrap = $('.grid-wrap');
  if (!wrap) return;
  wrap.querySelectorAll('.cell-sel').forEach((el) => el.classList.remove('cell-sel'));
  wrap.querySelectorAll('tr.sel').forEach((el) => el.classList.remove('sel'));
  if (!tab.sel) return;
  const td = wrap.querySelector(`td[data-r="${tab.sel.r}"][data-c="${tab.sel.c}"]`);
  if (td) {
    td.classList.add('cell-sel');
    td.parentElement.classList.add('sel');
    td.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  // keep toolbar buttons (e.g. "− Row") in sync
  const delBtn = [...document.querySelectorAll('.toolbar .btn')].find((b) => b.textContent === '− Row');
  if (delBtn) delBtn.disabled = !pkInfo(tab).editable;
  wrap.focus({ preventScroll: true });
}

function currentValue(tab, rk, c) {
  const f = tab.data.fields[c];
  if (rk[0] === 'n') { const ins = tab.inserts[+rk.slice(1)]; return f in ins ? ins[f] : undefined; }
  const ed = tab.edits.get(+rk);
  return ed && f in ed ? ed[f] : tab.data.rows[+rk][c];
}

function setValue(tab, rk, c, value) {
  const f = tab.data.fields[c];
  if (rk[0] === 'n') {
    tab.inserts[+rk.slice(1)][f] = value;
  } else {
    const i = +rk;
    const ed = tab.edits.get(i) || {};
    if (value === tab.data.rows[i][c]) delete ed[f];
    else ed[f] = value;
    if (Object.keys(ed).length) tab.edits.set(i, ed);
    else tab.edits.delete(i);
  }
  rerender(tab);
}

function startEdit(tab, rk, c, td) {
  if (rk[0] !== 'n' && tab.deleted.has(+rk)) return;
  const cur = currentValue(tab, rk, c);
  const input = h('input', { value: cur == null ? '' : String(cur), spellcheck: 'false' });
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    if (commit) setValue(tab, rk, c, input.value);
    else rerender(tab);
    $('.grid-wrap')?.focus({ preventScroll: true });
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') finish(true);
    else if (e.key === 'Escape') finish(false);
    else if (e.key === 'Tab') {
      e.preventDefault();
      finish(true);
      const next = c + (e.shiftKey ? -1 : 1);
      if (next >= 0 && next < tab.data.fields.length) {
        tab.sel = { r: rk, c: next };
        const ntd = document.querySelector(`td[data-r="${rk}"][data-c="${next}"]`);
        if (ntd) startEdit(tab, rk, next, ntd);
      }
    }
  });
  input.addEventListener('blur', () => finish(true));
  td.classList.add('editing');
  td.replaceChildren(input);
  input.focus();
  input.select();
}

function cellMenu(e, tab, rk, c, v, vals, editable, isNew) {
  const f = tab.data.fields[c];
  const meta = tab.data.columns.find((x) => x.name === f) || {};
  const asSql = (x) => (x == null ? 'NULL' : `'${String(x).replace(/'/g, "''")}'`);
  showMenu(e.clientX, e.clientY, [
    { label: 'Copy value', action: () => api.copy(v == null ? '' : v) },
    { label: 'Copy row (tab-separated)', action: () => api.copy(vals.map((x) => (x == null ? '' : x)).join('\t')) },
    { label: 'Copy row as INSERT', action: () => api.copy(`INSERT INTO "${tab.schema}"."${tab.table}" (${tab.data.fields.map((x) => `"${x}"`).join(', ')}) VALUES (${vals.map(asSql).join(', ')});`) },
    '-',
    { label: 'Edit cell', disabled: !editable, action: () => { const td = document.querySelector(`td[data-r="${rk}"][data-c="${c}"]`); if (td) startEdit(tab, rk, c, td); } },
    { label: 'Set NULL', disabled: !editable || meta.nullable === false, action: () => setValue(tab, rk, c, null) },
    isNew ? { label: 'Set DEFAULT', action: () => { delete tab.inserts[+rk.slice(1)][f]; rerender(tab); } } : null,
    { label: 'Filter by this value', action: () => { tab.where = `"${f}" ${v == null ? 'is null' : '= ' + asSql(v)}`; tab.page = 0; loadRows(tab); } },
    '-',
    isNew
      ? { label: 'Remove new row', action: () => { tab.inserts.splice(+rk.slice(1), 1); tab.sel = null; rerender(tab); } }
      : { label: tab.deleted.has(+rk) ? 'Undo delete row' : 'Delete row', disabled: !editable, action: () => toggleDelete(tab) },
  ].filter(Boolean));
}

function gridKeys(e, tab, editable) {
  if (!tab.sel || e.target.tagName === 'INPUT') return;
  const d = tab.data;
  const order = [...tab.inserts.map((_, i) => 'n' + i), ...d.rows.map((_, i) => String(i))];
  let ri = order.indexOf(tab.sel.r);
  let c = tab.sel.c;
  const move = (dr, dc) => {
    e.preventDefault();
    ri = Math.max(0, Math.min(order.length - 1, ri + dr));
    c = Math.max(0, Math.min(d.fields.length - 1, c + dc));
    tab.sel = { r: order[ri], c };
    markSelection(tab);
  };
  switch (e.key) {
    case 'ArrowUp': return move(-1, 0);
    case 'ArrowDown': return move(1, 0);
    case 'ArrowLeft': return move(0, -1);
    case 'ArrowRight': return move(0, 1);
    case 'Enter': case 'F2': {
      e.preventDefault();
      const isNew = tab.sel.r[0] === 'n';
      const td = document.querySelector(`td[data-r="${tab.sel.r}"][data-c="${c}"]`);
      if (td && (editable || isNew)) startEdit(tab, tab.sel.r, c, td);
      return;
    }
    case 'c':
      if (e.ctrlKey) { const v = currentValue(tab, tab.sel.r, c); api.copy(v == null ? '' : v); toast('Copied'); }
      return;
    case 'Delete':
      if (editable || tab.sel.r[0] === 'n') { e.preventDefault(); toggleDelete(tab); }
  }
}

function addRow(tab) {
  if (!tab.data) return;
  tab.inserts.unshift({});
  // shift selection references to new rows
  tab.sel = { r: 'n0', c: 0 };
  rerender(tab);
  const wrap = $('.grid-wrap');
  if (wrap) wrap.scrollTop = 0;
}

function toggleDelete(tab) {
  if (!tab.sel) return;
  const rk = tab.sel.r;
  if (rk[0] === 'n') {
    tab.inserts.splice(+rk.slice(1), 1);
    tab.sel = null;
  } else if (tab.deleted.has(+rk)) tab.deleted.delete(+rk);
  else tab.deleted.add(+rk);
  rerender(tab);
}

async function saveChanges(tab) {
  if (!isDirty(tab)) return;
  const d = tab.data;
  const { pkIdx } = pkInfo(tab);
  const keyOf = (i) => Object.fromEntries(pkIdx.map((c) => [d.fields[c], d.rows[i][c]]));
  const changes = {
    deletes: [...tab.deleted].map((i) => ({ key: keyOf(i) })),
    updates: [...tab.edits].filter(([i]) => !tab.deleted.has(i)).map(([i, set]) => ({ key: keyOf(i), set })),
    inserts: [...tab.inserts].reverse(),
  };
  try {
    const res = await api.apply(state.conn.id, tab.schema, tab.table, changes);
    toast(`Saved — ${res.statements.length} statement${res.statements.length === 1 ? '' : 's'} committed`);
    await loadRows(tab, { force: true });
  } catch (e) {
    toast('Save failed, nothing was changed:\n' + e.message, true);
  }
}

// ---------- structure ----------
async function showStructure(tab) {
  tab.view = 'structure';
  renderContent();
  try {
    tab.structure = await api.structure(state.conn.id, tab.schema, tab.table);
  } catch (e) {
    tab.error = e.message;
  }
  if (tab.id === state.activeTab && tab.view === 'structure') renderContent();
}

function simpleGrid(headers, rows) {
  return h('table', { class: 'grid' },
    h('thead', {}, h('tr', {}, headers.map((x) => h('th', {}, x)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((v) => h('td', { title: v == null ? '' : String(v) }, displayValue(v)))))));
}

function renderStructure(tab) {
  const s = tab.structure;
  const toolbar = h('div', { class: 'toolbar' },
    h('div', { class: 'seg' },
      h('button', { class: 'btn', onclick: () => { tab.view = 'data'; renderContent(); } }, 'Data'),
      h('button', { class: 'btn on' }, 'Structure')),
    h('span', { class: 'muted' }, `${tab.schema}.${tab.table}`));
  if (!s) return h('div', { style: 'display:contents' }, toolbar, h('div', { class: 'welcome' }, 'Loading…'));
  return h('div', { style: 'display:contents' }, toolbar,
    h('div', { class: 'structure' },
      h('h4', {}, 'Columns'),
      simpleGrid(['', 'name', 'type', 'nullable', 'default'],
        s.columns.map((c) => [c.pk ? '🔑' : '', c.name, c.type, c.nullable ? 'YES' : 'NO', c.default])),
      h('h4', {}, 'Constraints'),
      s.constraints.length ? simpleGrid(['name', 'definition'], s.constraints.map((c) => [c.name, c.definition])) : h('div', { class: 'muted' }, 'None'),
      h('h4', {}, 'Indexes'),
      s.indexes.length ? simpleGrid(['name', 'definition'], s.indexes.map((c) => [c.name, c.definition])) : h('div', { class: 'muted' }, 'None')));
}

// =====================================================================
// SQL query editor
// =====================================================================
function renderQuery(tab) {
  const editor = h('textarea', {
    class: 'editor', spellcheck: 'false', placeholder: 'SELECT * FROM …\n\nCtrl+Enter runs the query (or just the selected text).',
    oninput: (e) => { tab.sql = e.target.value; },
    onkeydown: (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); runQuery(tab, e.target); }
      else if (e.key === 'Tab') {
        e.preventDefault();
        const t = e.target;
        t.setRangeText('  ', t.selectionStart, t.selectionEnd, 'end');
        tab.sql = t.value;
      }
    },
  });
  editor.value = tab.sql;

  const toolbar = h('div', { class: 'toolbar' },
    h('button', { class: 'btn primary', disabled: tab.running, onclick: () => runQuery(tab, editor) }, '▶ Run'),
    h('kbd', {}, 'Ctrl+Enter'),
    h('button', { class: 'btn', disabled: !tab.running, onclick: () => api.cancel(state.conn.id, tab.id) }, '■ Cancel'),
    h('span', { class: 'spacer' }),
    h('span', { class: 'muted' }, state.conn.info.database));

  let resultView;
  const results = tab.results || [];
  const withRows = results.map((r, i) => ({ r, i })).filter(({ r }) => r.fields.length);
  if (tab.running) resultView = h('div', { class: 'messages' }, 'Running…');
  else if (tab.error) resultView = h('div', { class: 'messages' }, h('span', { class: 'err' }, tab.error));
  else if (!tab.results) resultView = h('div', { class: 'messages' }, 'Results will appear here.');
  else {
    const current = results[tab.resultIdx] && results[tab.resultIdx].fields.length ? results[tab.resultIdx] : withRows.length ? withRows[withRows.length - 1].r : null;
    const parts = [];
    if (withRows.length > 1) {
      parts.push(h('div', { class: 'result-tabs' }, withRows.map(({ r, i }, n) =>
        h('button', { class: 'btn small' + (r === current ? ' on' : ''), onclick: () => { tab.resultIdx = i; renderContent(); } }, `Result ${n + 1}`))));
    }
    if (current) {
      const shown = current.rows.slice(0, MAX_RENDER);
      parts.push(h('div', { class: 'grid-wrap' },
        h('table', { class: 'grid' },
          h('thead', {}, h('tr', {}, h('th', { class: 'rn' }, '#'), current.fields.map((f) => h('th', {}, f)))),
          h('tbody', {}, shown.map((r, i) => h('tr', {}, h('td', { class: 'rn' }, i + 1),
            r.map((v) => h('td', {
              title: v == null ? '' : String(v).slice(0, 2000),
              oncontextmenu: (e) => {
                e.preventDefault();
                showMenu(e.clientX, e.clientY, [
                  { label: 'Copy value', action: () => api.copy(v == null ? '' : v) },
                  { label: 'Copy row (tab-separated)', action: () => api.copy(r.map((x) => (x == null ? '' : x)).join('\t')) },
                ]);
              },
            }, displayValue(v))))))),
        current.rows.length > MAX_RENDER ? h('div', { class: 'empty' }, `Showing first ${MAX_RENDER} of ${current.rows.length} rows`) : null));
    } else {
      parts.push(h('div', { class: 'messages' }, results.map((r) => `${r.command || 'OK'}${r.rowCount != null ? ' ' + r.rowCount : ''}`).join('\n')));
    }
    resultView = h('div', { style: 'display:flex;flex-direction:column;flex:1;min-height:0' }, parts);
  }

  const summary = tab.results
    ? tab.results.map((r) => `${r.command || 'OK'}${r.rowCount != null ? ' ' + r.rowCount : ''}`).join(' · ') + ` · ${tab.ms} ms`
    : '';
  return h('div', { style: 'display:contents' },
    toolbar,
    h('div', { class: 'editor-wrap' }, editor),
    resultView,
    h('div', { class: 'statusbar' }, h('span', {}, summary)));
}

async function runQuery(tab, editor) {
  const sel = editor.value.slice(editor.selectionStart, editor.selectionEnd);
  const sql = (sel.trim() ? sel : editor.value).trim();
  if (!sql || tab.running) return;
  tab.sql = editor.value;
  tab.running = true;
  tab.error = null;
  renderContent();
  try {
    const res = await api.query(state.conn.id, tab.id, sql);
    tab.results = res.results;
    tab.ms = res.ms;
    tab.resultIdx = -1;
    // schema changes (CREATE/DROP/ALTER) should show up in the sidebar
    if (res.results.some((r) => ['CREATE', 'DROP', 'ALTER'].includes(r.command))) loadTables();
  } catch (e) {
    tab.error = e.message;
    tab.results = null;
  }
  tab.running = false;
  if (tab.id === state.activeTab) {
    renderContent();
    const ed = $('.editor');
    if (ed) ed.focus();
  }
}

// =====================================================================
// Global shortcuts
// =====================================================================
document.addEventListener('keydown', (e) => {
  if (!state.conn) return;
  const tab = activeTab();
  if (e.ctrlKey && e.key.toLowerCase() === 't') { e.preventDefault(); newQueryTab(); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'w') { e.preventDefault(); if (tab) closeTab(tab.id); }
  else if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); if (tab && tab.type === 'table') saveChanges(tab); }
  else if (e.key === 'F5' || (e.ctrlKey && e.key.toLowerCase() === 'r')) {
    e.preventDefault();
    if (tab && tab.type === 'table') loadRows(tab);
    else loadTables();
  } else if (e.ctrlKey && e.key === 'Tab' && state.tabs.length) {
    e.preventDefault();
    const i = state.tabs.findIndex((t) => t.id === state.activeTab);
    activate(state.tabs[(i + (e.shiftKey ? -1 : 1) + state.tabs.length) % state.tabs.length].id);
  }
});

window.addEventListener('beforeunload', (e) => {
  if (state.tabs.some(isDirty)) e.returnValue = false;
});

loadConnections();
