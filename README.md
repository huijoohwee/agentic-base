# agentic-base

One portable, headless contract for explicitly base-owned records and deterministic Table, Multi-dimensional Table, Kanban, Calendar, and Timeline projections. The first adapter stores data in the current browser origin with IndexedDB. The core has no runtime dependencies and makes no network requests.

agentic-base is the records part of **Agentic Office**, with [agentic-graph](https://github.com/huijoohwee/agentic-graph) for documents and slides and [agentic-sheets](https://github.com/huijoohwee/agentic-sheets) for workbooks. It also works on its own.

## Linked records

Import `createRecordRelation` and `createRecordLinkCodec` from `@agentic-base/views-react/record-links` in a headless service or from the offline browser data-view bundle in a UI. The headless import installs without UI peers. Hosts using the React source entries supply React, React DOM, Lucide and Agentic Design System. The host supplies two collections of stable string IDs and one list of directed links. Both lookups return the same immutable edges in declaration order. IDs belong to their respective collections. An optional label preserves a source spelling or describes the link.

```js
const membership = createRecordRelation({
  sources: ['a', 'b'], targets: ['x'], links: [{ source: 'a', target: 'x' }]
});
membership.from('a'); // [{ source: 'a', target: 'x' }]
membership.to('x');   // the same edge
membership.from('b'); // []
```

Configure bookmark parameter names with `createRecordLinkCodec({ fragment, views })`. Each view declares `view`, an optional `record` parameter name (defaults to the view name), and an optional `group` parameter name. Declare `requireGroup: true` when record IDs must be scoped to their table or collection. Use `href({ view, record, group })` to link a record or a group and `parse(location.hash)` to resolve it. The host owns evidence, visibility, history, filtering and pagination. Once the linked row is on the current page, pass `selectedRowId`, `onActivateRow`, and `revealSelection: true` to the table update to move keyboard focus after rendering.

### Record link fields

Use `field.set` with a base revision, table ID and field definition to add or edit a field. A `recordLink` field stores target record IDs. Its `link` settings specify `targetTableId`, `displayFieldId`, `supportingFieldIds` and `multiple`. Single and multiple links use the same array representation. Existing links must fit the new settings. A record with incoming links must be unlinked before deletion.

Use `createRecordFieldIndex(tables, records)` on an authorized snapshot for picker choices and incoming and outgoing links. Load the linked table workspace with `loadRecordWorkspace()`, passing the host’s operation runner and shared table renderer. Load the reusable editor and picker with `loadRecordFieldControls()`. Both accept save callbacks so the host owns persistence. In the local app, open a column menu and choose **Edit field**, or open **Linked records** to add a field and follow links between rows. Bookmarks restore the table and selected record.

### Summaries and cross-tabs

`queryRelationalTable` from `@agentic-base/views-react/relational-table` filters, sorts and groups a table, with count, sum, average, minimum and maximum for each numeric column. Set `groupBy` for the rows and `splitBy` for the columns of a cross-tab. Every group then has one `splits` entry per column value, in the same order, including the empty ones. The result carries `splits` and `totals` for the column and grand totals. The offline browser data-view bundle exports the same function.

### Filters and order

Stored records (`record.list`, `view.project`) and `queryRelationalTable` share one set of rules, so a filter gives the same answer in both. Operators are `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `contains`, `notContains`, `in`, `isEmpty` and `notEmpty`. Saved views store `neq` as `ne`, and both names are read. Text search ignores letter case unless `matchCase` is true. Empty values come last in either sort direction.

### Delete a field or a table

`field.delete` takes a `fieldId` and `table.delete` a `tableId`, both with the base's `expectedRevision`. A field that holds values is refused unless `discardValues` is true, and a table that holds records is refused unless `discardRecords` is true. The refusal says how many there are. A field or table that a link or a saved view still uses is refused by name. These deletions have no undo, so keep a copy first if the data matters. A host policy that lists allowed operations must add these names before anyone can use them.

## Save, change and undo

`record.batch` saves up to 250 creates, updates and deletes for one table as one base revision. Either every change is saved or none is. Each change needs the same permission it would need on its own, and each update or delete names the record revision it read.

```js
await engine.execute({ contractVersion: 1, actorId, operation: 'record.batch', payload: {
  baseId, tableId, expectedRevision, changes: [
    { operation: 'update', recordId, expectedRecordRevision, values },
    { operation: 'delete', recordId: otherId, expectedRecordRevision: otherRevision },
    { operation: 'create', values: newValues },
  ],
} });
```

The result includes `undo`, the changes that put those records back. To step back through several edits, use `createRecordHistory(send)`, where `send(changes)` runs one batch and returns its data. It offers `apply`, `undo`, `redo`, `clear`, `canUndo` and `canRedo`. A step that would overwrite someone else's change is refused with `CONFLICT`. History lives in memory and ends with the page.

### Saved views

`view.set` stores a named view with its table: the kind, its fields, a filter and a sort order. `view.delete` removes it, and `table.list` returns each table's `views`. Read one with `view.project` and a `viewId`. The page can vary, and so can a calendar's `month` or a timeline's `from` and `to`; anything else is read as stored. A field change that would break a saved view is refused with the view's name.

All views follow the requested sort order. Kanban lanes include a `count` of every matching record, even when the cards are one page. A calendar view accepts an `endFieldId`, and a record then appears on each day it covers. A `timeline` view takes `dateFieldId` with an optional `endFieldId` and `groupFieldId`. It returns lanes of spans, and lists unscheduled, invalid and out-of-range records separately.

### Edit from any view

`mountDataView` offers table, multi-dimensional, Kanban, calendar and timeline layouts, all read-only by default. Pass `onEditCells({ rowId, values })` to edit table cells, move cards between lanes, and move records between days or along the timeline, and `onCreateRow(values)` to add records. The host checks and saves the values, then calls `update`. A pivoted table stays read-only, and so does any row with `readOnly: true`.

- **Calendar:** set `layout: 'calendar'`, `calendar: { startColumnId, endColumnId, month }` and `onCalendarChange`. Dates are `YYYY-MM-DD`. Timestamps are shown but cannot be moved.
- **Timeline:** set `layout: 'timeline'`, `timeline: { startColumnId, endColumnId, groupColumnId, from, scale }` and `onTimelineChange`. `scale` is `weeks` (6 weeks), `months` (3 months) or `year`. Drag a bar to move it, or its right edge to change the end. It reads dates as the calendar does.
- **Columns:** `kind` accepts `date`, `number` and `checkbox` as well as text and select kinds. `options` sets the choices and the lane order, including empty lanes.
- **Keyboard:** arrow keys move between cells and Enter edits. Alt with an arrow key moves a card between lanes or a record between days. On a timeline, Alt with the left or right arrow moves a bar by a day, and adding Shift moves its end. Touch users move a card from its menu, and change a timeline record by opening it.
- **Toolbar:** `mountRecordViewToolbar` lists the calendar and the timeline only when `layouts` includes them. `views` adds a saved-view picker, and `undo`, `redo`, `saveView` and `deleteView` are available actions.

## Local demo

Requires Node.js 22 or later for the development scripts. No package install is needed.

```sh
npm run dev
```

Open `http://127.0.0.1:4174/`. Choose **Create local sample** to create a base and sample records. Edit them in the table, board, calendar or timeline, save a view, and undo a change. Reload the page to read the same origin-local data. The service worker caches only the static demo and source modules; record data stays in IndexedDB.

## Contract use

Import `createBaseEngine` and `IndexedDBAdapter` from `src/index.mjs`. Supply an authorization callback for each operation. The callback is the caller's local policy hook; it is not an identity system or a security boundary against other same-origin code. See [Product scope](docs/PRODUCT.md), [development](docs/DEVELOPMENT.md), [deployment](docs/DEPLOY.md), and [rollback](docs/ROLLBACK.md).

Record writes require both an expected base revision and, for update/delete, an expected record revision. Conflicts return typed errors without partial writes. Views are pure projections of a bounded snapshot. Saved views need no storage migration: they are kept on the table record.

## Scope and status

This public repository remains canonical. `agentic-base-private-archive` is a private,
frozen history copy, not a package, build, or release source. Follow the [shared private
archive policy](https://github.com/huijoohwee/agentic-os/blob/main/guides/PRIVATE-ARCHIVE-POLICY.md).

The demo is a projection harness, not a second product UI. This repository is the canonical Git source for the shared views; exact commit pins are consumed through Git access. Table and Multi-dimensional Table share one Base grid; the optional graph overlay remains a host callback. Dashboard visuals, saved-view settings, reusable MainPanel settings, FloatingPanel shell/close visuals, and Workflow Manager field presentation also use neutral host contracts. `packages/views-react/migration-source.json` pins 54 source/candidate pairs to canonical `agentic-graph` main with SHA-256 digests. Graph imports Base React views from an exact commit pin, and Shoply consumes the bounded browser Table artifact from an exact Base commit pin. Graph-specific schemas, controls, data formatting, drag policy, field actions, outer panels, and Mission content remain host supplied. Both consumers retain their data and product lifecycle. FloatingPanel placement/lifecycle and complete interaction parity remain open. No competing renderer is retained.

This implementation does not provide file storage, remote sync, an edge database, MCP/WebMCP servers, or production deployment. The repository's original materials are licensed under MIT; see [LICENSE](LICENSE). Third-party components retain their own licenses and notices. `package.json` remains private to prevent registry publication; GitHub source visibility does not publish a package. No consumer data or credentials belong in this repository.

Graph PR #1470 was closed as superseded by merged successor #1471, which includes the same functional view changes and later Calendar refinements. Graph's current `main` passed its protected Integration Gate. Graph imports the shared React views from Base, while Shoply embeds the bounded browser Table artifact; both keep their schemas, data, authorization, actions, persistence, and host lifecycle. This repository change does not migrate consumer data or deploy either product.

The local Base demo uses port 4174 so it has a separate service-worker and IndexedDB origin from the Design System catalog. Existing data at an older origin stays intact. Native demo fields opt into the same generated shared control geometry as packaged table and panel fields.

Settings frames and field workbenches consume section headers and scroll regions
directly from `agentic-design-system/react/panels`. Generic section/disclosure
renderers and their exports are removed from Base; hosts use `PanelDisclosure`
from Design System and retain their expansion state and callbacks.

Dashboard multiline editing consumes `agentic-design-system/react/rich-text` directly. Its toolbar, source transforms and color controls share the native owner; widget data and save/cancel callbacks remain Base-owned. No Base rich-text adapter entry point is provided.

Dashboard card bodies consume Design System Viewer surfaces directly. Product renderers supply content; Base adds no view/edit lifecycle or replacement renderer.

## Agentic Sheets local workbook

Run `npm run dev:sheets` and open `http://127.0.0.1:4176/agentic-sheets/` (Node.js 22+, no dependency install needed for this runner). Create the sample, change B2 from 2 to 4 and read total 130. The `./sheets` and `./sheets/storage` exports load the same pinned Agentic Sheets release as the embedded editor. Its worksheet grows with accepted edits and supports scalar cells, arithmetic and SUM ranges, revisioned IndexedDB persistence, explicit snapshot download/restore/clone, and a product-scoped offline shell. This is not Excel file or formula compatibility.

`npm run check:sheets` runs the workbook suite and checks the generated static artifact. The real-browser storage fixture is `/test-browser/sheets-check.mjs` on the same local server. Build output is `sheets/dist/`, with exact source/profile/output digests and license notices; it is prepared for the source-owned site controller, not a deployment instruction. [Product specification](https://github.com/huijoohwee/huijoohwee.github.io/blob/main/docs/documents/prd-tad-adr-mvp-gtm-agentic-sheets.md).
