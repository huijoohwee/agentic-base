import test from 'node:test';
import assert from 'node:assert/strict';
import { queryRelationalTable, defineRelationalTable } from '../src/relational-table.mjs';
import { addRecord, harness, seedTable, taskFields } from '../test-support/helpers.mjs';

const ids = { baseId: 'base_local', tableId: 'table_tasks' };
async function seeded(options) {
  const setup = harness(options);
  let { revision } = await seedTable(setup.run, [...taskFields, { id: 'spare', name: 'Spare', type: 'text' }]);
  for (const [id, title, due, region] of [['r1', 'Alpha', '2027-01-05', 'North'], ['r2', 'beta', null, 'north'], ['r3', 'Gamma', '2027-01-01', null]]) {
    ({ revision } = await addRecord(setup.run, { revision, id, values: { title, status: 'Todo', due, region } }));
  }
  return { ...setup, revision };
}

test('deleting a field asks before it drops values and then changes every record once', async () => {
  const { adapter, run, revision } = await seeded();
  const remove = (fieldId, expectedRevision, extra) => run('field.delete', { ...ids, expectedRevision, fieldId, ...extra });
  const empty = await remove('spare', revision);
  assert.equal(empty.data.clearedRecords, 0);
  const refused = await remove('region', empty.data.revision);
  assert.deepEqual([refused.error.code, refused.error.details.count], ['CONFLICT', 2]);
  assert.equal((await adapter.load(ids.baseId)).base.revision, empty.data.revision);
  const removed = await remove('region', empty.data.revision, { discardValues: true });
  assert.equal(removed.data.clearedRecords, 2);
  const { base, tables, records } = await adapter.load(ids.baseId);
  assert.equal(tables[0].fields.some(field => field.id === 'region'), false);
  assert.deepEqual(records.map(({ id, revision: own, values }) => [id, own, 'region' in values]).sort(), [['r1', 2, false], ['r2', 2, false], ['r3', 1, false]]);
  assert.equal(base.serializedBytes, Buffer.byteLength(JSON.stringify(records)));
  assert.equal((await remove('region', removed.data.revision)).error.code, 'NOT_FOUND');
  assert.equal((await remove('due', removed.data.revision, { discardValues: 'yes' })).error.code, 'INVALID_REQUEST');
});

test('a field or table that something else uses stays until that use is removed', async () => {
  const { run, revision } = await seeded();
  const view = await run('view.set', { ...ids, expectedRevision: revision, savedView: { id: 'v1', name: 'By date', view: { kind: 'table' }, query: { sort: [{ fieldId: 'due', direction: 'asc' }] } } });
  const inView = await run('field.delete', { ...ids, expectedRevision: view.data.revision, fieldId: 'due', discardValues: true });
  assert.match(inView.error.message, /By date/u);
  const linked = await run('table.create', { baseId: ids.baseId, expectedRevision: view.data.revision, id: 'notes', name: 'Notes', fields: [
    { id: 'task', name: 'Task', type: 'recordLink', link: { targetTableId: ids.tableId, displayFieldId: 'title', multiple: false } }, { id: 'body', name: 'Body', type: 'text' }] });
  const shown = await run('field.delete', { ...ids, expectedRevision: linked.data.revision, fieldId: 'title', discardValues: true });
  assert.match(shown.error.message, /Notes/u);
  const drop = (tableId, expectedRevision, extra) => run('table.delete', { baseId: ids.baseId, tableId, expectedRevision, ...extra });
  assert.match((await drop(ids.tableId, linked.data.revision, { discardRecords: true })).error.message, /Notes/u);
  const unlinked = await run('field.delete', { baseId: ids.baseId, tableId: 'notes', expectedRevision: linked.data.revision, fieldId: 'task' });
  const last = await run('field.delete', { baseId: ids.baseId, tableId: 'notes', expectedRevision: unlinked.data.revision, fieldId: 'body' });
  assert.equal(last.error.code, 'INVALID_SCHEMA');
  assert.equal((await drop(ids.tableId, unlinked.data.revision)).error.details.count, 3);
  const gone = await drop(ids.tableId, unlinked.data.revision, { discardRecords: true });
  assert.deepEqual([gone.data.deletedTableId, gone.data.deletedRecords, gone.data.recordCount], [ids.tableId, 3, 0]);
  assert.deepEqual((await run('table.list', { baseId: ids.baseId })).data.map(table => table.id), ['notes']);
});

test('each deletion needs its own permission', async () => {
  const { run, revision } = await seeded({ authorize: ({ operation }) => !operation.endsWith('.delete') });
  assert.equal((await run('table.delete', { baseId: ids.baseId, tableId: ids.tableId, expectedRevision: revision, discardRecords: true })).error.code, 'FORBIDDEN');
  assert.equal((await run('field.delete', { ...ids, expectedRevision: revision, fieldId: 'spare' })).error.code, 'FORBIDDEN');
});

test('stored records and relational tables give the same answer to the same question', async () => {
  const { run } = await seeded();
  const rows = [['r1', 'Alpha', '2027-01-05', 'North'], ['r2', 'beta', null, 'north'], ['r3', 'Gamma', '2027-01-01', null]].map(([id, title, due, region]) => ({ id, title, due, region }));
  const table = defineRelationalTable({ id: 't', name: 'T', columns: [{ id: 'title', kind: 'text' }, { id: 'due', kind: 'date' }, { id: 'region', kind: 'text' }], rows });
  for (const [filter, direction, expected] of [
    [null, 'asc', ['r3', 'r1', 'r2']], [null, 'desc', ['r1', 'r3', 'r2']],
    [['region', 'contains', 'NORTH'], 'asc', ['r1', 'r2']], [['region', 'contains', 'NORTH', true], 'asc', []],
    [['region', 'notContains', 'north'], 'asc', ['r3']], [['region', 'neq', 'North'], 'asc', ['r3', 'r2']],
    [['region', 'eq', null], 'asc', ['r3']], [['region', 'in', ['North', null]], 'asc', ['r3', 'r1']],
    [['due', 'notEmpty'], 'asc', ['r3', 'r1']], [['due', 'isEmpty'], 'asc', ['r2']], [['due', 'gt', '2027-01-01'], 'asc', ['r1']],
  ]) {
    const [id, operator, value, matchCase] = filter ?? [], rest = { operator, ...(value === undefined ? {} : { value }), ...(matchCase ? { matchCase } : {}) };
    const stored = await run('record.list', { ...ids, ...(filter ? { filter: { fieldId: id, ...rest } } : {}), sort: [{ fieldId: 'due', direction }] });
    const relational = queryRelationalTable(table, { filters: filter ? [{ columnId: id, ...rest }] : [], sorts: [{ columnId: 'due', direction }] });
    assert.deepEqual(stored.data?.items.map(item => item.id), expected, JSON.stringify([filter, stored.error]));
    assert.deepEqual(relational.rows.map(row => row.id), expected, JSON.stringify(filter));
  }
  for (const filter of [{ fieldId: 'due', operator: 'contains', value: '2027' }, { fieldId: 'region', operator: 'in', value: 'North' }, { fieldId: 'region', operator: 'eq', value: 'North', matchCase: true }]) {
    assert.equal((await run('record.list', { ...ids, filter })).error.code, 'INVALID_QUERY');
  }
});
