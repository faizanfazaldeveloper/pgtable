<div align="center">

<img src="build/icon.png" width="96" alt="PgTable icon">

# PgTable

**A fast, minimal PostgreSQL client for Fedora Linux, inspired by TablePlus.**

Paste a connection string, browse your tables, edit rows inline and run SQL.

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Platform: Fedora Linux](https://img.shields.io/badge/platform-Fedora%20Linux-51a2da.svg)
![PostgreSQL](https://img.shields.io/badge/database-PostgreSQL-336791.svg)
![Electron](https://img.shields.io/badge/built%20with-Electron-47848f.svg)

</div>

![PgTable data grid](docs/screenshots/data-grid.png)

## ✨ Features

- 🔐 **Saved connections**: connection strings are encrypted with your system keyring (GNOME Keyring / KWallet).
- 🗂️ **Table browser**: switch schemas and search tables, views and materialized views.
- 📋 **Data grid**: page through 300 rows at a time, sort by clicking a column, filter with a raw `WHERE` clause.
- ✏️ **Inline editing**: edit cells, add and delete rows, set values to `NULL`. Changes are saved in a **single transaction**: if anything fails, nothing is changed.
- 🧱 **Structure view**: columns, types, defaults, constraints and indexes.
- ⌨️ **SQL editor**: run a whole script or just the selected text, see each statement's result in its own tab, and cancel long-running queries.
- 🗃️ **Tabs**: keep several tables and queries open at once.
- 🛡️ **Secure by default**: sandboxed renderer, strict CSP, parameterized queries, no telemetry. The only network connections are to your own databases.

> Only PostgreSQL is supported for now.

## 📸 Screenshots

| Connections | Structure | SQL editor |
| :---: | :---: | :---: |
| ![Connections](docs/screenshots/connections.png) | ![Structure](docs/screenshots/structure.png) | ![SQL editor](docs/screenshots/sql-editor.png) |

## 🚀 Installation (Fedora)

Build the RPM from source and install it:

```bash
git clone https://github.com/faizanfazaldeveloper/pgtable.git
cd pgtable
npm install

sudo dnf install -y rpm-build libxcrypt-compat   # one-time build tools
npm run dist:rpm                                 # → dist/pgtable-<version>.x86_64.rpm
sudo dnf install -y ./dist/pgtable-*.x86_64.rpm
```

PgTable then appears in your app menu. You can also start it with the `pgtable` command.
To uninstall: `sudo dnf remove pgtable`.

> 💡 On other distributions, `npm run dist:appimage` builds a portable AppImage.
> If downloads from GitHub are slow on your network, see
> [Slow downloads](docs/development.md#slow-downloads-from-github).

## 🧑‍💻 Run from source

Requirements: Node.js 20+ and npm.

```bash
npm install
npm start          # or: npm run dev   (opens DevTools)
```

## 🔌 Connecting

Click **＋ New**, give the connection a name and paste a connection string:

```
postgresql://USER:PASSWORD@HOST:PORT/DATABASE
```

Use **Test** to check it, then **Save & Connect**. For cloud databases with self-signed certificates,
tick **Use SSL, allow self-signed certificates**.

Want something to try it on? Start a throwaway database with Docker:

```bash
docker run -d --rm --name pgtable-test -e POSTGRES_PASSWORD=secret -p 55432:5432 postgres:17-alpine
# connection string: postgresql://postgres:secret@localhost:55432/postgres
```

## ⌨️ Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+T` | New SQL query tab |
| `Ctrl+Enter` | Run query (or the selected text) |
| `Ctrl+S` | Save table changes |
| `Ctrl+W` | Close tab |
| `Ctrl+Tab` | Next tab |
| `F5` / `Ctrl+R` | Refresh |
| `Enter` / `F2` | Edit selected cell |
| `Delete` | Mark row for deletion |
| `Ctrl+C` | Copy selected cell |

See the [user guide](docs/user-guide.md) for everything else.

## 📚 Documentation

| Doc | What's inside |
| --- | --- |
| [User guide](docs/user-guide.md) | Connecting, browsing, editing, SQL editor, shortcuts, troubleshooting |
| [Architecture](docs/architecture.md) | How the app is structured, IPC API, design decisions, security model |
| [Development](docs/development.md) | Project layout, testing, packaging, dependency security checks |

## 🏗️ Project structure

```
pgtable/
├── main.js            # Electron main process: window + IPC handlers
├── preload.js         # Safe bridge exposing window.api to the UI
├── src/
│   ├── db.js          # PostgreSQL logic (node-postgres)
│   └── store.js       # Saved connections (keyring-encrypted)
├── renderer/          # UI: plain HTML/CSS/JS, no framework
│   ├── index.html
│   ├── styles.css
│   └── app.js
├── build/icon.png     # App icon
└── docs/              # Documentation and screenshots
```

## 🗺️ Roadmap

- [ ] SQL syntax highlighting and autocomplete
- [ ] Export results to CSV / JSON
- [ ] Query history and saved queries
- [ ] SSH tunnel connections
- [ ] Create and alter tables from the Structure view
- [ ] MySQL and SQLite support

## 🤝 Contributing

Issues and pull requests are welcome!

1. Fork the repo and create a branch: `git checkout -b feature/my-feature`
2. Make your changes. There's no build step, so just run `npm start`
3. Check syntax: `for f in main.js preload.js src/*.js renderer/app.js; do node --check "$f"; done`
4. Open a pull request describing what changed and why

See [docs/development.md](docs/development.md) for a test database setup and coding conventions.

## 📄 License

[MIT](LICENSE) © 2026 faizanfazaldeveloper
