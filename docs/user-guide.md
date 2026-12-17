# User guide

## 1. Connecting to a database

1. On the start screen, click **＋ New**.
2. Fill in:
   - **Name**: any label, e.g. `Production` or `Local dev`.
   - **Connection string**, in the format:
     ```
     postgresql://USER:PASSWORD@HOST:PORT/DATABASE
     ```
     Examples:
     ```
     postgresql://postgres:secret@localhost:5432/postgres
     postgresql://app_user:p%40ss@db.example.com:5432/shop?sslmode=require
     ```
     Special characters in the password must be URL-encoded (`@` → `%40`, `#` → `%23`, `/` → `%2F`, `:` → `%3A`).
   - **Use SSL, allow self-signed certificates**: tick this for cloud databases that use SSL with a certificate your machine doesn't trust (common with managed Postgres). It encrypts the connection but skips certificate verification.
   - **Color**: a color dot that helps tell connections apart (e.g. red for production).
3. Click **Test** to check the connection, then **Save & Connect**.

Saved connections appear in the left list. **Double-click** one, or click its **Connect** button, to open it.
Click a connection once to edit or **Delete** it.

### Where connections are stored

`~/.config/PgTable/connections.json`. The file is readable only by your user, and the connection
strings in it are encrypted with your system keyring. If the keyring isn't available, they are stored
as plain text and still protected by the file permissions.

## 2. Browsing tables

After connecting, the sidebar shows:

- **Schema selector**: defaults to your current schema (usually `public`).
- **Search box**: filters the table list as you type.
- **Table list**: `▦` marks a table and `◫` (yellow) marks a view, materialized view or foreign table.

Click a table to open it in a tab. Each table tab has two views:

- **Data**: the rows.
- **Structure**: columns (🔑 = primary key), types, nullability, defaults, constraints and indexes.

### Sorting, filtering and paging

- **Sort**: click a column header. Click again to reverse the order.
- **Filter**: type a SQL condition in the `WHERE …` box and press **Enter**, e.g.
  ```
  status = 'active' and created_at > now() - interval '7 days'
  ```
  Clear the box and press Enter to remove the filter.
  Or right-click a cell → **Filter by this value**.
- **Paging**: use the **‹ ›** buttons at the bottom right. Each page shows 300 rows.
  The row count is exact, except for very large unfiltered tables (over 500k rows), where
  PostgreSQL's estimate is shown with a `~`.

## 3. Editing data

Editing works on **tables that have a primary key**. Views, and tables without a primary key, are
read-only (the status bar says so).

| Action | How |
| --- | --- |
| Edit a cell | Double-click it, or select it and press **Enter** / **F2** |
| Confirm edit | **Enter** (or click elsewhere) |
| Cancel edit | **Esc** |
| Next / previous cell | **Tab** / **Shift+Tab** while editing |
| Set to NULL | Right-click → **Set NULL** |
| Add a row | **＋ Row** button. Empty cells show `DEFAULT` and use the column's default value |
| Delete a row | Select a cell in it, then **− Row** or the **Delete** key (press again to undo) |
| Save all changes | **Save** button or **Ctrl+S** |
| Throw away changes | **Discard** |

Pending changes are color-coded: **yellow** for edited cells, **green** for new rows and
**red with strikethrough** for deleted rows. A **●** on the tab means it has unsaved changes.

### How saving works

All pending changes in the tab are sent in **one transaction**:

- Rows are matched by their primary key values as they were when loaded.
- If any statement fails (e.g. a `NOT NULL` or foreign-key violation), or an update/delete doesn't
  match exactly one row, **everything is rolled back**. Your edits stay on screen so you can fix them.

Values are sent as text and PostgreSQL converts them to the column type. So `true`/`false`,
`2024-01-31`, `{"a": 1}` (json) and `{1,2,3}` (arrays) all work as you'd type them in SQL.

## 4. SQL editor

Open one with **＋ New SQL query** in the sidebar, or **Ctrl+T**.

- **Ctrl+Enter** runs the whole editor, or **only the selected text** if you've selected something.
- You can run several statements separated by `;`. Every statement that returns rows gets its own
  **Result** tab, and the status bar shows each command, its row count and the time taken.
- **Cancel** stops a running query (it sends `pg_cancel_backend` to the server).
- Results show up to 2,000 rows on screen. Add `LIMIT` for large queries.
- Right-click a result cell to copy its value or the whole row.
- After `CREATE`, `DROP` or `ALTER`, the sidebar table list refreshes automatically.

> ⚠️ The SQL editor runs exactly what you type, with your database user's permissions, and
> commits immediately (autocommit). To be able to undo, wrap statements in `BEGIN; … ROLLBACK;`.

## 5. Copying data

Right-click any cell in the data grid:

- **Copy value**
- **Copy row (tab-separated)**: pastes neatly into a spreadsheet
- **Copy row as INSERT**: a ready-to-run `INSERT` statement

**Ctrl+C** copies the selected cell.

## 6. Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| Ctrl+T | New SQL query tab |
| Ctrl+W | Close current tab |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Middle-click a tab | Close it |
| Ctrl+Enter | Run query (or selection) |
| Ctrl+S | Save table changes |
| F5 / Ctrl+R | Refresh table (or table list) |
| Arrow keys | Move between cells |
| Enter / F2 | Edit selected cell |
| Delete | Mark selected row for deletion |
| Ctrl+C | Copy selected cell |

## 7. Troubleshooting

| Problem | Fix |
| --- | --- |
| `password authentication failed` | Check the user/password. URL-encode special characters in the password. |
| `connect ECONNREFUSED` | The server isn't reachable. Check the host/port, that Postgres is running, and your firewall. |
| `self-signed certificate` / `unable to verify` | Tick **Use SSL, allow self-signed certificates**. |
| `no pg_hba.conf entry … no encryption` | The server requires SSL: add `?sslmode=require` or tick the SSL option. |
| `timeout expired` | Host unreachable or blocked by a firewall/VPN. Connecting gives up after 10 seconds. |
| "Saved connection string could not be decrypted" | Your keyring changed or is locked. Edit the connection and paste the string again. |
| Table is read-only | It has no primary key, or it's a view. Use the SQL editor to change it. |
