# dbdiagram-local

A local, browser-based viewer for [DBML](https://dbml.dbdiagram.io/) schema files. It is built for schemas that are too big to read as one picture: pick a table, see only its neighbours, hide the audit links that turn every diagram into a star around `users`, and read the notes next to the columns they describe.

Nothing is hosted and nothing leaves your machine. The page runs on a Vite dev server on localhost and reads the DBML file from your disk.

![The viewer showing the Midas schema: group chips across the top, the full diagram on the left, the enum list in the side panel](docs/screenshot.png)

## Setup

You need Node.js 20 or newer.

```bash
git clone https://github.com/Eliz-Titansoft/dbdiagram-local.git
cd dbdiagram-local
npm install
```

## Run

Point the dev server at a DBML file and open the printed URL, usually http://localhost:5173.

```bash
# Git Bash, macOS, Linux
DBML_FILE=../midas/architecture/db-schema.txt npm run dev

# PowerShell
$env:DBML_FILE = "..\midas\architecture\db-schema.txt"; npm run dev
```

The page reloads the schema whenever the file is saved, so you can keep it open while editing the DBML.

Without `DBML_FILE` the page opens empty and asks for a file. Use **Open file**, or drop a `.dbml` or `.txt` file anywhere on the page. **Try the sample schema** loads a small bundled example if you only want to see the viewer work.

## Compare two versions

To see what a branch changes in the schema, give the dev server a base to compare with:

```bash
# Git Bash, macOS, Linux
DBML_FILE=../midas/architecture/db-schema.generated.dbml DBML_BASE=origin/main npm run dev

# PowerShell
$env:DBML_FILE = "..\midas\architecture\db-schema.generated.dbml"; $env:DBML_BASE = "origin/main"; npm run dev
```

A **Changes** list opens on the left. It has every table, column, index, check, link and enum that was added (`+`), removed (`−`) or changed (`~`, with the old and the new value). **List** in the header hides it.

The diagram carries the same marks, in green, red and amber. A removed table, column or link is still drawn, struck through or dashed.

- **Changes only** draws the tables that changed and the links that changed, plus the table at the other end of each of those links. A changed table shows its changed columns and counts the rest. This is the view the page opens on.
- **Whole schema** draws every table and fades the ones that did not change.
- Click a table name in the list to focus on it. The focused table shows every column, with the removed ones in their old place and `old → new` on a changed type. The side panel starts with that table's changes.
- **keys only** never hides a column that changed.

- `DBML_BASE` is a branch, a tag or a commit. The viewer runs git in the folder of `DBML_FILE` and reads the file as it was where your branch left the base, the way a pull request compares. It needs no URL and no network, and it never fetches.
- The new side is the file on disk, so changes you have not committed are included.
- **Compare with…** takes the older file by hand. Use it when git has no base, and on the hosted copy.
- Order is ignored: a column that only moved is not a change.
- The file cannot tell a rename from a drop and an add. When one column goes and one of the same type arrives, both show with "renamed?". Check the migration.
- SQL inside triggers and views is not compared. Read the migration for that.

## Using the viewer

- **Click** a table, or Tab to it and press Enter, to read its columns, notes, indexes, check constraints and references in the side panel. Links in the panel jump to the related table. On a card, `PK` is the primary key, `U` is unique and `!` is not null. Hover a column to read the same in words. Below about 900px the panel opens as a sheet over the diagram.
- **Double-click** a table, Shift+Enter on it, or press **Focus** in the panel, to show only that table and its neighbours. The focused table sits in the middle with its columns and a **focus** badge. The tables it points at are on the left. The tables that reference it are on the right, each with the column that makes the link. Every link starts at the row of its foreign key column. A `↺` beside a column marks a link from the table to itself. **hops** widens the neighbourhood to two or three links, with the other tables shown by name only, and draws the links between them too. The **focus** chip in the header clears it.
- **Move around**: with a table in focus, one click on another card, or on a table name in the panel, moves the focus there. The browser's Back and Forward retrace the tables you visited. Filters and toggles add no history and stay as they are when you go back, except a filter that would hide the table you move to, which is cleared.
- **Ctrl+K** searches tables, columns and enum values. Enter focuses on the table that holds the result. Type several words to narrow it: `trades cust` finds `trades.customer_id`.
- **Keys**: `/` jumps to the filter, `F` or Ctrl+0 fits the diagram, `+` and `-` zoom, Escape closes the panel, then clears the focus.
- **hide audit links** is on by default. It hides every reference from a `*_by` column to the users table, such as `created_by` and `updated_by`, so the diagram shows the data model and not the audit trail.
- **keys only** draws each table with only its primary key and `*_id` columns, which keeps a wide schema readable.
- **Filter tables** keeps the tables whose name or column name contains the text. **Highlight column** marks matching columns on every table, which is the quick way to see where a column such as `customer_id` travels.
- The **group** chips under the header work like mute and solo on a mixer. Click a chip to hide that group, click again to show it. Double-click, or Alt+click, to show only that group; a plain click on another chip then adds it. **All** brings every group back. Groups come from `TableGroup` blocks in the DBML. Without them, tables are grouped by the first word of their name.
- The focus, hops, audit, keys-only, hidden-group, filter, selected-table and whole-schema settings are kept in the URL, so a link opens the same view for someone else.
- Links carry crow's-foot ends: a fork on a many end, a bar on a one end, and a circle where the file marks that end optional (`0..1` or `0..*`). So many-to-one is a fork at the child and a bar at the parent, one-to-one has a bar at both ends, many-to-many a fork at both. Hover a link, or read the panel's reference lists, for the same in words. "Zero or one" means the child can have no parent.
- **Delete rules** follow the cardinality in the same two places when the file gives them. `cascade` and `set null` stand out in the panel, because they change other rows.
- **Checks** in the panel lists the table's check constraints, then the ones written on a column. Casts that PostgreSQL adds for itself, such as `'Paid'::text`, are left out. Hover a check for the raw text.
- Scroll or pinch to zoom, drag the background to pan, **Fit** brings the whole layout back into view. The diagram refits only when the set of shown tables, the focus or the hops change, so toggling keys only or audit links keeps your zoom.

If the file does not parse, the header shows the line and the message from the DBML parser, and the last good schema stays on screen.

## How it works

- [`@dbml/core`](https://github.com/holistics/dbml) parses the DBML in the browser. It is the open-source parser behind dbdiagram.io.
- [`elkjs`](https://github.com/kieler/elkjs) lays the tables out as a layered graph with orthogonal edges.
- Vue 3 and Vite render the result as plain SVG. There is no canvas library and no diagram framework to learn.

Source layout:

| Path | What it holds |
|---|---|
| `src/lib/schema.ts` | DBML parsing into the viewer's own flat model |
| `src/lib/graph.ts` | Focus neighbourhood, audit-link rule, group colours |
| `src/lib/checks.ts` | Check constraints made readable |
| `src/lib/layout.ts` | The ELK layout call and card sizing |
| `src/lib/focus.ts` | The three-column layout of a one-hop focus |
| `src/lib/diff.ts` | The comparison of two schemas, and the two merged into one for the diagram |
| `src/components/ChangesPanel.vue` | The list of changes |
| `src/components/TableChanges.vue` | One table's changes, for the list and the side panel |
| `src/lib/search.ts` | The Ctrl+K search over tables, columns and enum values |
| `src/components/SearchDialog.vue` | The search box and its results |
| `src/components/SchemaCanvas.vue` | The SVG drawing, pan and zoom |
| `src/components/SidePanel.vue` | Table detail |
| `src/App.vue` | Loading, view state, the header controls |
| `vite.config.ts` | The `DBML_FILE` and `DBML_BASE` dev-server plugin |

## Hosted copy on GitHub Pages

The `Pages` workflow builds the viewer on every push to `main`, once a day, and on demand, and publishes it at https://eliz-titansoft.github.io/dbdiagram-local/ with the Midas schema loaded. The page is public, and so is the schema it carries.

The workflow reads `architecture/db-schema.txt` from the private Midas repo with a repository secret named `MIDAS_READ_TOKEN`: a fine-grained personal access token for the `Eliz-Titansoft` organisation with **Contents: read** on the `midas` repository and nothing else. Without the secret the site still deploys and opens empty, asking for a file.

```bash
gh secret set MIDAS_READ_TOKEN -R Eliz-Titansoft/dbdiagram-local
```

## Build

```bash
npm run build
```

`dist/` is a static page. It cannot read files from disk. It loads `schema.dbml` from beside itself when one is published there, otherwise it opens empty and asks for a file. The dev server is the intended way to run the viewer against a file you are editing.

## Test

```bash
npm test
```

## Notes on DBML

The parser is strict about a few things dbdiagram.io tolerates. In particular, an apostrophe inside a single-quoted note must be written `\'`, not doubled SQL-style as `''`.

Files generated by `db2dbml` work as well as handwritten ones, with one limit. `db2dbml` never writes a one-to-one link, and it drops the `WHERE` of a partial unique index, so a column marked `unique` is not proof of a one-to-one. The viewer shows such a link as many-to-one, as the file does.
