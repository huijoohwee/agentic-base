import { createBaseEngine, createRecordHistory, IndexedDBAdapter, loadRecordWorkspace } from '../src/index.mjs';
import { mountDataView, mountRecordViewToolbar } from './browser-data-view.js?v=36';
import { enhanceSelects } from './dropdown-menus.js?v=31';
for (const controls of document.querySelectorAll('#task-form, .projection-options, #linked-workspace')) {
  enhanceSelects(controls);
}

const BASE_ID = 'demo_base_v1';
const ACTOR_ID = 'local_demo_operator';
const FIELDS = [
  { id: 'title', name: 'Title', type: 'text', required: true },
  { id: 'status', name: 'Status', type: 'select', required: true, options: ['Todo', 'Doing', 'Done'] },
  { id: 'start', name: 'Start date', type: 'date' },
  { id: 'due', name: 'Due date', type: 'date' },
  { id: 'points', name: 'Points', type: 'number' },
  { id: 'region', name: 'Region', type: 'text' },
];
const engine = createBaseEngine({
  adapter: new IndexedDBAdapter({ databaseName: 'agentic_base_demo_v1' }),
  authorize: ({ actorId, baseId }) => actorId === ACTOR_ID && baseId === BASE_ID,
});

const dom = Object.fromEntries(['setup', 'workspace', 'create-sample', 'reload', 'task-form', 'revision', 'message',
  'table-host', 'month-picker', 'month', 'connection', 'offline-state', 'view-toolbar', 'view-kind']
  .map(id => [id, document.getElementById(id)]));
const state = { tableId: 'demo_tasks_v1', baseRevision: null, view: 'table', layout: 'table', orientation: 'rows',
  total: 0, showing: 0, refreshTicket: 0, viewData: null, tableHandle: null, toolbarHandle: null, selectedRowIds: [],
  records: new Map(), savedViews: [], savedViewId: null, sort: 'title', openOnly: false, month: '', timeline: null };
const SORTS = { title: ['Title', 'asc'], due: ['Due date', 'asc'], points: ['Points', 'desc'] };
const OPEN_TASKS = { fieldId: 'status', operator: 'ne', value: 'Done' };
const LAYOUTS = ['table', 'multiDimensional', 'kanban', 'calendar', 'timeline'];
const history = createRecordHistory(async changes => {
  const saved = await execute('record.batch', { baseId: BASE_ID, tableId: state.tableId, expectedRevision: state.baseRevision, changes });
  state.baseRevision = saved.revision;
  return saved;
});
const projectionLabels = { table: 'Table', matrix: 'Grouped matrix', kanban: 'Kanban', calendar: 'Calendar', timeline: 'Timeline' };

function message(text, error = false) {
  dom.message.textContent = text;
  dom.message.classList.toggle('error', error);
}

async function execute(operation, payload = {}) {
  const result = await engine.execute({ contractVersion: 1, actorId: ACTOR_ID, operation, payload });
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.data;
}

/** Run one save, then show what the base now holds. A refused save reloads too, so a retry starts from current data. */
async function commit(task) {
  try {
    await task();
    await refresh();
  } catch (error) {
    await refresh().catch(() => {});
    message(error.message, true);
  }
}

function fieldInput(fieldId, text) {
  const value = text.trim();
  if (!value) return null;
  return FIELDS.find(field => field.id === fieldId)?.type === 'number' ? Number(value) : value;
}
const inputValues = cells => Object.fromEntries(Object.entries(cells).map(([id, text]) => [id, fieldInput(id, text)]));

function editCells({ rowId, values }) {
  const record = state.records.get(rowId);
  if (!record) return;
  commit(() => history.apply([{ operation: 'update', recordId: rowId, expectedRecordRevision: record.revision,
    values: { ...record.values, ...inputValues(values) } }]));
}

function createTask(cells) {
  const values = inputValues(cells);
  commit(() => history.apply([{ operation: 'create', values: { ...values, title: values.title ?? 'Untitled', status: values.status ?? 'Todo' } }]));
}

function currentMonth() {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
}

function dueDate(day) {
  const [year, month] = currentMonth().split('-').map(Number);
  const last = new Date(year, month, 0).getDate();
  return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
}

function setRevision(revision) {
  state.baseRevision = revision;
  dom.revision.textContent = `Base revision ${revision} · ${state.total} records`;
}

async function ensureSampleTable(tableId, name, fields, samples) {
  const tables = await execute('table.list', { baseId: BASE_ID });
  if (!tables.some(table => table.id === tableId)) {
    const base = await execute('base.get', { baseId: BASE_ID });
    try {
      await execute('table.create', { baseId: BASE_ID, expectedRevision: base.revision, id: tableId, name, fields });
    } catch (error) {
      if (!error.message.startsWith('CONFLICT:') ||
        !(await execute('table.list', { baseId: BASE_ID })).some(table => table.id === tableId)) throw error;
    }
  }
  for (const sample of samples) {
    try {
      await execute('record.get', { baseId: BASE_ID, tableId, recordId: sample.id });
      continue;
    } catch (error) { if (!error.message.startsWith('NOT_FOUND:')) throw error; }
    const latest = await execute('base.get', { baseId: BASE_ID });
    try {
      await execute('record.create', { baseId: BASE_ID, tableId, expectedRevision: latest.revision, ...sample });
    } catch (error) {
      if (!error.message.startsWith('CONFLICT:')) throw error;
      await execute('record.get', { baseId: BASE_ID, tableId, recordId: sample.id });
    }
  }
}

async function createSample() {
  dom['create-sample'].disabled = true;
  try {
    try { await execute('base.create', { id: BASE_ID, name: 'Local tasks' }); }
    catch (error) { if (!error.message.startsWith('CONFLICT:')) throw error; }
    await ensureSampleTable(state.tableId, 'Tasks', FIELDS, [
      { id: 'demo_record_one', values: { title: 'Plan the first integration', status: 'Todo', start: dueDate(4), due: dueDate(8), points: 2, region: 'APAC' } },
      { id: 'demo_record_two', values: { title: 'Prove offline reload', status: 'Doing', start: dueDate(9), due: dueDate(16), points: 3, region: 'APAC' } },
      { id: 'demo_record_three', values: { title: 'Review the shared contract', status: 'Done', due: null, points: 1, region: 'EMEA' } },
    ]);
    await ensureSampleTable('demo_projects_v1', 'Projects', [
      { id: 'name', name: 'Project name', type: 'text', required: true },
      { id: 'area', name: 'Area', type: 'text' },
    ], [
      { id: 'demo_project_one', values: { name: 'Local workspace', area: 'Operations' } },
      { id: 'demo_project_two', values: { name: 'Field review', area: 'Research' } },
    ]);
    dom.setup.hidden = true;
    dom.workspace.hidden = false;
    dom.workspace.dataset.selectionTarget = 'base-workspace';
    await refresh();
  } catch (error) {
    message(error.message, true);
    dom['create-sample'].disabled = false;
  }
}

function cellText(value) {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return value.map(cellText).filter(Boolean).join(', ');
  return String(value);
}

function tableColumns(fields) {
  return fields.map(field => ({ id: field.id, name: field.name,
    kind: ['select', 'number', 'date'].includes(field.type) ? field.type : 'text',
    ...(field.options ? { options: field.options } : {}) }));
}

function sharedTableData(projection) {
  if (projection.kind === 'table') {
    const columns = tableColumns(projection.fields);
    const regionIndex = projection.fields.findIndex(field => field.id === 'region');
    const records = projection.rows.map(row => ({ id: row.id, cells: row.cells.map(cellText) }));
    if (regionIndex < 0) return { columns, rows: records };

    const groups = new Map();
    for (const record of records) {
      const region = record.cells[regionIndex] || 'Unassigned';
      if (!groups.has(region)) groups.set(region, []);
      groups.get(region).push(record);
    }
    const usedIds = new Set(records.map(record => record.id));
    let groupIndex = 0;
    const nextGroupId = () => {
      let id;
      do { id = `__agentic_base_region_group_${groupIndex++}`; } while (usedIds.has(id));
      usedIds.add(id);
      return id;
    };
    const rows = [];
    for (const [region, children] of groups) {
      const cells = Array(columns.length).fill('');
      cells[0] = `Region: ${region}`;
      cells[regionIndex] = region;
      rows.push({ id: nextGroupId(), cells, depth: 1, readOnly: true });
      rows.push(...children.map(record => ({ ...record, depth: 2 })));
    }
    return { columns, rows };
  }
  if (projection.kind === 'matrix') {
    const cells = new Map(projection.cells.map(cell => [JSON.stringify([cell.rowKey, cell.columnKey]), cell]));
    const columns = [{ id: 'row-dimension', name: projection.rowField.name },
      ...projection.columns.map((column, index) => ({ id: `matrix-column-${index}`, name: cellText(column.value) || 'Unknown' }))];
    return {
      columns,
      rows: projection.rows.map((row, index) => ({
        id: `matrix-row-${index}`,
        cells: [cellText(row.value) || 'Unknown', ...projection.columns.map(column => {
          const cell = cells.get(JSON.stringify([row.key, column.key]));
          return cell ? `${cell.count} record${cell.count === 1 ? '' : 's'}` : '—';
        })],
      })),
    };
  }
  if (projection.kind === 'kanban') {
    const fields = projection.groupField ? FIELDS.filter(field => field.id !== projection.groupField.id) : FIELDS;
    return {
      columns: [{ id: 'kanban-lane', name: projection.groupField.name }, ...tableColumns(fields)],
      rows: projection.lanes.flatMap(lane => lane.cards.map(card => ({
        id: card.id, cells: [lane.label, ...fields.map(field => cellText(card.values[field.id]))],
      }))),
    };
  }
  if (projection.kind === 'calendar') {
    const rows = [];
    const add = (label, record) => rows.push({
      id: record.id, cells: [label, ...FIELDS.map(field => cellText(record.values[field.id]))],
    });
    for (const day of projection.days) for (const record of day.records) add(day.date, record);
    for (const record of projection.unscheduled) add('Unscheduled', record);
    for (const record of projection.invalid) add(`Invalid date: ${cellText(record.value)}`, record);
    for (const record of projection.outsideMonth) add(`Outside ${projection.month}: ${cellText(record.values[projection.dateField.id])}`, record);
    return { columns: [{ id: 'calendar-schedule', name: 'Schedule' }, ...tableColumns(FIELDS)], rows };
  }
  throw new TypeError(`Unsupported shared table projection: ${String(projection.kind)}`);
}

function renderViewToolbar() {
  const subject = state.view === 'matrix' ? 'groups' : state.view === 'kanban' ? 'cards' : state.view === 'calendar' ? 'items' : 'records';
  const count = state.view === 'table' ? state.showing : state.viewData?.rows.length ?? 0;
  const coverage = state.view === 'table' ? `${count} of ${state.total} records`
    : `${count} ${subject} from ${state.showing} selected records (${state.total} total)`;
  const editable = state.view === 'table';
  const controls = {
    label: 'Views', status: coverage, layout: state.layout, layouts: editable ? LAYOUTS : LAYOUTS.slice(0, 3),
    actions: editable ? [
      { id: 'filter', label: 'Show open tasks only', pressed: state.openOnly, invoke: () => showView({ openOnly: !state.openOnly }) },
      { id: 'sort', label: `Sorted by ${SORTS[state.sort][0].toLowerCase()}. Change order`, invoke() {
        const keys = Object.keys(SORTS);
        showView({ sort: keys[(keys.indexOf(state.sort) + 1) % keys.length] });
      } },
      { id: 'undo', label: 'Undo', disabled: !history.canUndo, invoke: () => commit(history.undo) },
      { id: 'redo', label: 'Redo', disabled: !history.canRedo, invoke: () => commit(history.redo) },
      { id: 'saveView', label: 'Save this view', disabled: Boolean(state.savedViewId), invoke: saveView },
      { id: 'deleteView', label: 'Delete saved view', disabled: !state.savedViewId, invoke: deleteView },
    ] : [],
    ...(editable ? { views: { items: state.savedViews.map(({ id, name }) => ({ id, label: name })), selected: state.savedViewId,
      noneLabel: 'Saved views', onSelect: openView } } : {}),
    onLayoutChange(layout) {
      state.layout = layout;
      state.savedViewId = null;
      renderSharedTable();
      renderViewToolbar();
    },
  };
  if (state.toolbarHandle) state.toolbarHandle.update(controls);
  else state.toolbarHandle = mountRecordViewToolbar(dom['view-toolbar'], controls);
}

function showView(next) {
  Object.assign(state, { savedViewId: null, ...next });
  refresh().catch(error => message(error.message, true));
}

const viewQuery = () => ({ filter: state.openOnly ? OPEN_TASKS : null, sort: [{ fieldId: state.sort, direction: SORTS[state.sort][1] }] });

function saveView() {
  const view = state.layout === 'kanban' ? { kind: 'kanban', groupFieldId: 'status' }
    : state.layout === 'calendar' ? { kind: 'calendar', dateFieldId: 'due' }
      : state.layout === 'timeline' ? { kind: 'timeline', dateFieldId: 'start', endFieldId: 'due', groupFieldId: 'status' } : { kind: 'table' };
  const name = [state.layout === 'multiDimensional' ? 'Table' : projectionLabels[state.layout], state.openOnly ? 'open tasks' : 'all tasks',
    `by ${SORTS[state.sort][0].toLowerCase()}`].join(', ');
  commit(async () => {
    const id = state.savedViews.find(item => item.name === name)?.id ?? `view_${crypto.randomUUID()}`;
    await execute('view.set', { baseId: BASE_ID, tableId: state.tableId, expectedRevision: state.baseRevision,
      savedView: { id, name, view, query: viewQuery() } });
    state.savedViewId = id;
  });
}

function deleteView() {
  commit(async () => {
    await execute('view.delete', { baseId: BASE_ID, tableId: state.tableId, expectedRevision: state.baseRevision, viewId: state.savedViewId });
    state.savedViewId = null;
  });
}

function openView(id) {
  const saved = state.savedViews.find(item => item.id === id);
  if (!saved) { showView({}); return; }
  showView({ savedViewId: id, layout: saved.view.kind, openOnly: Boolean(saved.query.filter), sort: saved.query.sort[0]?.fieldId ?? 'title' });
}

function renderSharedTable() {
  if (!state.viewData) return;
  const view = {
    ...state.viewData,
    layout: state.layout,
    orientation: state.layout === 'multiDimensional' ? state.orientation : 'rows',
    ariaLabel: `${projectionLabels[state.view]} projection in the shared table view`,
  };
  if (['kanban', 'calendar', 'timeline'].includes(state.layout)) {
    // Region headings describe table groups. Only their children represent tasks.
    if (state.view === 'table') {
      view.rows = view.rows.filter(row => row.depth === 2).map(({ id, cells }) => ({ id, cells }));
      const order = [...state.records.keys()];
      view.rows.sort((left, right) => order.indexOf(left.id) - order.indexOf(right.id));
    }
    if (state.layout === 'kanban') view.groupByColumnId = state.view === 'table' ? 'status' : view.columns[0].id;
  }
  if (state.layout === 'calendar') {
    view.calendar = { startColumnId: 'due', month: state.month || currentMonth() };
    view.onCalendarChange = ({ month }) => { state.month = month; renderSharedTable(); };
  }
  if (state.layout === 'timeline') {
    view.timeline = { from: `${currentMonth()}-01`, scale: 'weeks', ...state.timeline, startColumnId: 'start', endColumnId: 'due', groupColumnId: 'status' };
    view.onTimelineChange = ({ from, scale }) => { state.timeline = { from, scale }; renderSharedTable(); };
  }
  if (state.view === 'table') {
    view.onEditField = id => openLinks(id);
    view.onEditCells = editCells;
    view.onCreateRow = createTask;
    if (['kanban', 'calendar', 'timeline'].includes(state.layout)) {
      view.onActivateRow = id => { location.hash = `#records?${new URLSearchParams({ table: state.tableId, row: id })}`; };
    }
  }
  const visibleRowIds = new Set(view.rows.map(row => row.id));
  view.selectedRowIds = state.selectedRowIds.filter(id => visibleRowIds.has(id));
  view.onSelectionChange = selectedRowIds => {
    state.selectedRowIds = selectedRowIds.filter(id => view.rows.some(row => row.id === id && row.depth !== undefined));
    renderSharedTable();
  };
  if (state.layout === 'multiDimensional') {
    view.onOrientationChange = orientation => {
      state.orientation = orientation;
      renderSharedTable();
    };
  }
  if (state.tableHandle) state.tableHandle.update(view);
  else {
    state.tableHandle = mountDataView(dom['table-host'], view);
    dom['table-host'].dataset.selectionTarget = 'base-data-view';
  }
}

async function refresh() {
  const ticket = ++state.refreshTicket;
  const table = await execute('table.list', { baseId: BASE_ID });
  const tasks = table.find(item => item.id === state.tableId);
  if (!tasks) throw new Error('The local demo table is missing');
  const query = { limit: 250, ...(state.view === 'table' ? viewQuery() : { sort: [{ fieldId: 'title', direction: 'asc' }] }) };
  const view = state.view === 'table' ? { kind: 'table' }
    : state.view === 'matrix' ? { kind: 'matrix', rowFieldId: 'region', columnFieldId: 'status' }
      : state.view === 'kanban' ? { kind: 'kanban', groupFieldId: 'status', lanes: ['Todo', 'Doing', 'Done'].map(value => ({ value, label: value })) }
        : { kind: 'calendar', dateFieldId: 'due', month: dom.month.value || currentMonth() };
  const result = await execute('view.project', { baseId: BASE_ID, tableId: state.tableId, query, view });
  if (ticket !== state.refreshTicket) return;
  state.total = result.total;
  state.showing = Math.min(result.total, 250);
  state.selectedRowIds = [];
  state.savedViews = tasks.views ?? [];
  if (state.view === 'table') state.records = new Map(result.projection.rows.map(row => [row.id, row]));
  setRevision(result.revision);
  state.viewData = sharedTableData(result.projection);
  renderSharedTable();
  renderViewToolbar();
  message(state.total ? '' : 'No records yet. Add a task above to populate this shared table.');
}

async function addTask(event) {
  event.preventDefault();
  const form = new FormData(dom['task-form']);
  const submit = dom['task-form'].querySelector('button[type="submit"]');
  submit.disabled = true;
  await commit(async () => {
    await history.apply([{ operation: 'create', values: inputValues(Object.fromEntries(form)) }]);
    dom['task-form'].reset();
  });
  submit.disabled = false;
}

async function loadExisting() {
  try {
    const base = await execute('base.get', { baseId: BASE_ID });
    state.baseRevision = base.revision;
    // A base saved by an earlier demo has no start dates yet.
    const tasks = (await execute('table.list', { baseId: BASE_ID })).find(table => table.id === state.tableId);
    if (tasks && !tasks.fields.some(field => field.id === 'start')) {
      await execute('field.set', { baseId: BASE_ID, tableId: state.tableId, expectedRevision: base.revision, field: FIELDS.find(field => field.id === 'start') });
    }
    dom.setup.hidden = true;
    dom.workspace.hidden = false;
    dom.workspace.dataset.selectionTarget = 'base-workspace';
    await refresh();
  } catch (error) {
    if (error.message.startsWith('NOT_FOUND:')) return;
    message(error.message, true);
  }
}

function setConnection() {
  dom.connection.textContent = navigator.onLine ? 'Browser reports online' : 'Browser reports offline';
}

dom['create-sample'].addEventListener('click', createSample);
dom.reload.addEventListener('click', () => refresh().catch(error => message(error.message, true)));
dom['task-form'].addEventListener('submit', addTask);
dom.month.value = currentMonth();
dom.month.addEventListener('change', () => {
  if (state.view === 'calendar') refresh().catch(error => message(error.message, true));
});
dom['view-kind'].addEventListener('change', () => {
  state.view = dom['view-kind'].value;
  if (state.view !== 'table' && ['calendar', 'timeline'].includes(state.layout)) state.layout = 'table';
  dom['month-picker'].hidden = state.view !== 'calendar';
  refresh().catch(error => message(error.message, true));
});
window.addEventListener('online', setConnection);
window.addEventListener('offline', setConnection);
setConnection();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(() => {
    dom['offline-state'].textContent = 'App shell cached for offline reload';
  }).catch(() => {
    dom['offline-state'].textContent = 'Offline app shell unavailable on this origin';
  });
} else {
  dom['offline-state'].textContent = 'Service workers are unavailable on this browser';
}

const linksHost = document.getElementById('linked-workspace');
const projections = document.getElementById('projections');
let closeWorkspace, opening = false;
async function openLinks(fieldId) {
  if (opening || closeWorkspace) return;
  opening = true;
  try {
    const { mountLinkedWorkspace } = await loadRecordWorkspace();
    projections.hidden = true; linksHost.hidden = false;
    function close() {
      closeWorkspace?.(); closeWorkspace = undefined;
      linksHost.hidden = true; projections.hidden = false;
      if (location.hash.startsWith('#records?')) history.replaceState(history.state, '', location.pathname + location.search);
      refresh().catch(error => message(error.message, true));
      document.getElementById('open-links').focus();
    }
    closeWorkspace = await mountLinkedWorkspace(linksHost, { execute, baseId: BASE_ID, initialTable: state.tableId, editField: fieldId, mountDataView, onClose: close });
  } catch (error) {
    projections.hidden = false; linksHost.hidden = true; message(error.message, true);
  } finally { opening = false; }
}
document.getElementById('open-links').onclick = () => openLinks();
window.addEventListener('hashchange', () => { if (location.hash.startsWith('#records?')) openLinks(); });
await loadExisting();
if (!dom.workspace.hidden && location.hash.startsWith('#records?')) await openLinks();
