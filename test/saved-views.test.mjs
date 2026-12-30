import test from 'node:test';
import assert from 'node:assert/strict';
import { addRecord, harness, seedTable, taskFields } from '../test-support/helpers.mjs';

const ids = { baseId: 'base_local', tableId: 'table_tasks' };
const board = { id: 'view_board', name: 'Open work', view: { kind: 'kanban', groupFieldId: 'status' }, query: {
  filter: { fieldId: 'status', operator: 'ne', value: 'Done' }, sort: [{ fieldId: 'points', direction: 'desc' }],
} };

async function seeded(options) {
  const setup = harness(options);
  let { revision } = await seedTable(setup.run, [...taskFields, { id: 'until', name: 'Until', type: 'date' }]);
  for (const [id, status, points, due, until] of [
    ['record_a', 'Todo', 1, '2026-12-30', '2027-01-02'], ['record_b', 'Todo', 9, '2027-01-05', null],
    ['record_c', 'Done', 5, null, null], ['record_d', 'Todo', 4, '2027-01-09', '2027-01-08'],
  ]) ({ revision } = await addRecord(setup.run, { revision, id, values: { title: id, status, points, due, until } }));
  return { ...setup, revision };
}
const save = (run, revision, savedView) => run('view.set', { ...ids, expectedRevision: revision, savedView });
const project = (run, payload) => run('view.project', { ...ids, ...payload });

test('a saved view keeps its filter and order with the table and replaces itself by ID', async () => {
  const { adapter, run, revision } = await seeded();
  const saved = await save(run, revision, board);
  assert.equal(saved.ok, true, saved.error?.message);
  const shown = await project(run, { viewId: 'view_board' });
  assert.equal(shown.data.total, 3);
  assert.deepEqual(shown.data.projection.lanes[0].cards.map(card => card.id), ['record_b', 'record_d', 'record_a']);

  const renamed = await save(run, saved.data.revision, { ...board, name: 'Everything', query: {} });
  assert.deepEqual(renamed.data.table.views.map(view => [view.id, view.name]), [['view_board', 'Everything']]);
  assert.equal((await project(run, { viewId: 'view_board' })).data.total, 4);
  assert.equal((await run('table.list', { baseId: ids.baseId })).data[0].views.length, 1);
  assert.equal((await adapter.load(ids.baseId)).tables[0].views[0].name, 'Everything');

  const removed = await run('view.delete', { ...ids, expectedRevision: renamed.data.revision, viewId: 'view_board' });
  assert.deepEqual(removed.data.table.views, []);
  assert.equal((await project(run, { viewId: 'view_board' })).error.code, 'NOT_FOUND');
  const again = await run('view.delete', { ...ids, expectedRevision: removed.data.revision, viewId: 'view_board' });
  assert.equal(again.error.code, 'NOT_FOUND');
});

test('a saved calendar leaves the month to the reader', async () => {
  const { run, revision } = await seeded();
  const calendar = { id: 'view_plan', name: 'Plan', view: { kind: 'calendar', dateFieldId: 'due', endFieldId: 'until' } };
  assert.equal((await save(run, revision, { ...calendar, view: { ...calendar.view, month: '2027-01' } })).error.code, 'INVALID_VIEW');
  assert.equal((await save(run, revision, calendar)).ok, true);
  const days = async month => (await project(run, { viewId: 'view_plan', view: { month } })).data.projection;
  const placed = result => result.days.filter(day => day.records.length).map(day => [day.date, day.records.map(item => item.id)]);
  assert.deepEqual(placed(await days('2026-12')), [['2026-12-30', ['record_a']], ['2026-12-31', ['record_a']]]);
  const january = await days('2027-01');
  assert.deepEqual(placed(january), [['2027-01-01', ['record_a']], ['2027-01-02', ['record_a']], ['2027-01-05', ['record_b']]]);
  assert.deepEqual(january.invalid.map(item => [item.id, item.value]), [['record_d', '2027-01-08']]);
  assert.deepEqual(january.unscheduled.map(item => item.id), ['record_c']);
  assert.equal((await days('2027-02')).outsideMonth.length, 2);
  assert.equal((await project(run, { viewId: 'view_plan' })).error.code, 'INVALID_VIEW');
});

test('a saved view is read as stored, apart from its page', async () => {
  const { run, revision } = await seeded();
  await save(run, revision, board);
  const page = await project(run, { viewId: 'view_board', query: { limit: 1 } });
  assert.equal(page.data.total, 3);
  assert.deepEqual(page.data.projection.lanes[0].cards.map(card => card.id), ['record_b']);
  assert.deepEqual(page.data.projection.lanes.map(lane => [lane.label, lane.count]), [['Todo', 3], ['Doing', 0], ['Done', 0], ['Unassigned', 0]]);
  assert.equal((await project(run, { viewId: 'view_board', query: { filter: null } })).error.code, 'INVALID_QUERY');
  assert.equal((await project(run, { viewId: 'view_board', view: { kind: 'table' } })).error.code, 'INVALID_VIEW');
  assert.equal((await project(run, {})).error.code, 'INVALID_REQUEST');
});

test('invalid settings are refused and nothing is saved', async () => {
  const { adapter, run, revision } = await seeded({ limits: { maxViewsPerTable: 1 } });
  for (const [savedView, code] of [
    [{ ...board, view: { kind: 'gallery' } }, 'INVALID_VIEW'],
    [{ ...board, view: { kind: 'kanban', groupFieldId: 'missing' } }, 'INVALID_VIEW'],
    [{ ...board, view: { ...board.view, color: 'red' } }, 'INVALID_VIEW'],
    [{ ...board, view: { kind: 'calendar', dateFieldId: 'title' } }, 'INVALID_VIEW'],
    [{ ...board, view: { kind: 'calendar', dateFieldId: 'due', endFieldId: 'due' } }, 'INVALID_VIEW'],
    [{ ...board, query: { limit: 5 } }, 'INVALID_QUERY'],
    [{ ...board, query: { filter: { fieldId: 'missing', operator: 'isEmpty' } } }, 'INVALID_QUERY'],
    [{ ...board, name: ' ' }, 'INVALID_SCHEMA'],
    [{ ...board, owner: 'someone' }, 'INVALID_REQUEST'],
  ]) assert.equal((await save(run, revision, savedView)).error?.code, code, JSON.stringify(savedView));
  assert.equal((await adapter.load(ids.baseId)).base.revision, revision);
  const first = await save(run, revision, board);
  assert.equal((await save(run, first.data.revision, { ...board, id: 'view_two' })).error.code, 'LIMIT_EXCEEDED');
});

test('a field that a saved view needs cannot change underneath it', async () => {
  const { run, revision } = await seeded();
  const saved = await save(run, revision, board);
  const options = values => run('field.set', { ...ids, expectedRevision: saved.data.revision,
    field: { id: 'status', name: 'Status', type: 'select', required: true, options: values } });
  const unrelated = await run('field.set', { ...ids, expectedRevision: saved.data.revision, field: { id: 'points', name: 'Points', type: 'number' } });
  assert.equal(unrelated.ok, true, 'an unrelated edit still saves');
  const next = await run('view.set', { ...ids, expectedRevision: unrelated.data.revision, savedView: { ...board,
    view: { ...board.view, lanes: [{ value: 'Doing', label: 'In progress' }] } } });
  assert.equal(next.ok, true, next.error?.message);
  const lost = await run('field.set', { ...ids, expectedRevision: next.data.revision,
    field: { id: 'status', name: 'Status', type: 'select', required: true, options: ['Todo', 'Done'] } });
  assert.equal(lost.error.code, 'CONFLICT');
  assert.match(lost.error.message, /Open work/u);
  assert.equal(lost.error.details.viewId, 'view_board');
  assert.equal((await options(['Todo', 'Doing', 'Done', 'Later'])).error.code, 'CONFLICT', 'a stale revision is still refused');
});

test('every view follows the requested order and falls back to record ID', async () => {
  const { run } = await seeded();
  const query = { sort: [{ fieldId: 'points', direction: 'desc' }] };
  const table = await project(run, { query, view: { kind: 'table' } });
  assert.deepEqual(table.data.projection.rows.map(row => row.id), ['record_b', 'record_c', 'record_d', 'record_a']);
  const kanban = await project(run, { query, view: { kind: 'kanban', groupFieldId: 'status' } });
  assert.deepEqual(kanban.data.projection.lanes[0].cards.map(card => card.id), ['record_b', 'record_d', 'record_a']);
  const calendar = await project(run, { query, view: { kind: 'calendar', dateFieldId: 'due', month: '2027-02' } });
  assert.deepEqual(calendar.data.projection.outsideMonth.map(item => item.id), ['record_b', 'record_d', 'record_a']);
  const unsorted = await project(run, { view: { kind: 'table' } });
  assert.deepEqual(unsorted.data.projection.rows.map(row => row.id), ['record_a', 'record_b', 'record_c', 'record_d']);
});
