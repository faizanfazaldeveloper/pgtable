# Development

## Prerequisites

- Fedora Linux (tested on Fedora 44, Wayland)
- Node.js 20+ and npm
- Docker or Podman (optional, for a test database)
- `rpm-build` and `libxcrypt-compat` (only for building the `.rpm` package):
  `sudo dnf install -y rpm-build libxcrypt-compat`. The RPM packaging tool (fpm) bundled with
  electron-builder needs `libcrypt.so.1`, which newer Fedora versions no longer install by default.

## Running

```bash
npm install
npm start          # run the app
npm run dev        # run with DevTools open
```

There's no build step. The UI is plain HTML/CSS/JS, so after editing `renderer/*`, just restart the
app (or press Ctrl+R with DevTools open). Changes to `main.js` and `src/*` need a full restart.

## Test database

Start a disposable PostgreSQL in Docker:

```bash
docker run -d --rm --name pgtable-test \
  -e POSTGRES_PASSWORD=secret -p 55432:5432 postgres:17-alpine
```

Connection string:

```
postgresql://postgres:secret@localhost:55432/postgres
```

Seed some sample data:

```bash
docker exec -i pgtable-test psql -U postgres <<'SQL'
create table users(
  id serial primary key, name text not null, email text,
  active boolean default true, created_at timestamptz default now(), meta jsonb);
insert into users(name, email, meta)
  select 'user '||g, 'u'||g||'@x.io', jsonb_build_object('n', g) from generate_series(1, 750) g;
create table logs(msg text);                       -- no primary key → read-only in grid
create view active_users as select * from users where active;
SQL
```

Stop it (all data is lost): `docker stop pgtable-test`.

## Testing the database layer

`src/db.js` doesn't depend on Electron, so you can test it with plain Node:

```bash
node -e '
const db = require("./src/db");
(async () => {
  await db.connect("t", { connectionString: "postgresql://postgres:secret@localhost:55432/postgres" });
  console.log(await db.listTables("t", "public"));
  const r = await db.fetchRows("t", { schema: "public", table: "users", limit: 3 });
  console.log(r.fields, r.rows, r.total);
  await db.disconnectAll();
})();'
```

Quick syntax check of every file:

```bash
for f in main.js preload.js src/*.js renderer/app.js; do node --check "$f" && echo "ok $f"; done
```

## Packaging

| Command | Output |
| --- | --- |
| `npm run dist:rpm` | `dist/pgtable-<version>.x86_64.rpm` (Fedora / RHEL) |
| `npm run dist:appimage` | `dist/PgTable-<version>.AppImage` (portable, any distro) |
| `npx electron-builder --linux dir` | `dist/linux-unpacked/`, to check what gets bundled |

Install or update the RPM:

```bash
sudo dnf install -y ./dist/pgtable-*.x86_64.rpm
```

The package config is in the `build` field of `package.json`. Only `main.js`, `preload.js`, `src/`,
`renderer/`, `build/icon.png` and the runtime dependencies (`pg` and the packages it depends on) are
bundled. Build tools are not.

To check what's inside the bundle:

```bash
npx @electron/asar list dist/linux-unpacked/resources/app.asar | grep -v node_modules/
```

To release a new version, bump `"version"` in `package.json` before building, so `dnf` treats it as
an upgrade.

### Slow downloads from GitHub

Electron and electron-builder download binaries from GitHub releases. If that's slow, use the
npmmirror mirror:

```bash
export ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
export ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/
npm install          # or: npm run dist:rpm
```

This is safe: the Electron download is checked against the SHA-256 list in
`node_modules/electron/checksums.json`, which ships inside the signed npm package, so a tampered
file is rejected.

## Dependency security checks

Run these before running the project after adding or upgrading dependencies:

```bash
npm audit --omit=dev          # runtime deps (what ships in the app): should be 0
npm audit                     # includes build tools
npm audit signatures          # verifies npm registry signatures and provenance
# every package should come from the official registry:
grep -o '"resolved": "[^"]*"' package-lock.json | grep -v 'https://registry.npmjs.org/' || echo OK
```

Verify the Electron binary by hand:

```bash
ZIP=$(find ~/.cache/electron -name "electron-v*-linux-x64.zip" | head -1)
sha256sum "$ZIP"
node -p "require('./node_modules/electron/checksums.json')['$(basename "$ZIP")']"
# the two hashes must match
```

Current status (at version 0.1.0):

- Runtime dependencies: **0 vulnerabilities**.
- `tar` is pinned to a patched version through `"overrides"` in `package.json`.
- 12 moderate advisories remain in `electron-builder`'s own dependencies (Windows/macOS installer
  helpers and slow pattern-matching bugs). They only affect the build tool when it processes
  malicious files, and none of that code is included in the app. The only fix `npm audit` offers
  is downgrading `electron-builder` to an older major version, so they're left as they are.

## Code conventions

- No UI framework: the renderer uses a tiny `h(tag, attrs, ...children)` helper to build DOM nodes.
  Always put database values in through text nodes, never `innerHTML`.
- All SQL identifiers go through `qi()`, and all values through `$n` parameters.
- New IPC calls need three pieces: a function in `src/db.js`, a `handle(...)` line in `main.js`,
  and a method in `preload.js`.

## Roadmap ideas

- More databases (MySQL, SQLite)
- SQL syntax highlighting and autocomplete
- Export results to CSV / JSON
- Saved queries and query history
- SSH tunnel connections
- Create and alter tables from the Structure view
