import test from 'node:test';
import assert from 'node:assert/strict';
import { addRecord, harness, seedTable } from '../test-support/helpers.mjs';

const ids = { baseId: 'base_local', tableId: 'table_tasks' };

async function seeded(options) {
  const setup = harness(options);
  let { revision } = await seedTable(setup.run);
  for (const [id, status, points] of [['record_a', 'Todo', 1], ['record_b', 'Todo', 2], ['record_c', 'Doing', 3]]) {
    ({ revision } = await addRecord(setup.run, { revision, id, values: { title: id, status, points } }));
  }
  const values = async () => Object.fromEntries((await setup.run('record.list', ids)).data.items.map(item => [item.id, item.values]));
  return { ...setup, revision, values };
}

const mixed = [
  { operation: 'update', recordId: 'record_a', expectedRecordRevision: 1, values: { title: 'record_a', status: 'Done', points: 1 } },
  { operation: 'delete', recordId: 'record_b', expectedRecordRevision: 1 },
  { operation: 'create', id: 'record_d', values: { title: 'record_d', status: 'Todo' } },
];

test('a batch saves creates, updates and deletes as one base revision', async () => {
  const { run, revision, values } = await seeded();
  const result = await run('record.batch', { ...ids, expectedRevision: revision, changes: mixed });
  assert.equal(result.ok, true, result.error?.message);
  assert.equal(result.data.revision, revision + 1);
  assert.equal(result.data.recordCount, 3);
  assert.deepEqual(result.data.records, [{ id: 'record_a', revision: 2 }, { id: 'record_d', revision: 1 }]);
  assert.deepEqual(result.data.deletedRecordIds, ['record_b']);
  assert.deepEqual(Object.keys(await values()), ['record_a', 'record_c', 'record_d']);
});

test('the returned undo restores every value, and its own undo repeats the change', async () => {
  const { run, revision, values } = await seeded();
  const before = await values();
  const done = await run('record.batch', { ...ids, expectedRevision: revision, changes: mixed });
  const after = await values();
  const undone = await run('record.batch', { ...ids, expectedRevision: done.data.revision, changes: done.data.undo });
  assert.equal(undone.ok, true, undone.error?.message);
  assert.deepEqual(await values(), before);
  const redone = await run('record.batch', { ...ids, expectedRevision: undone.data.revision, changes: undone.data.undo });
  assert.equal(redone.ok, true, redone.error?.message);
  assert.deepEqual(await values(), after);
});

test('one bad change leaves the whole batch unsaved', async () => {
  const { adapter, run, revision, values } = await seeded();
  const before = await values();
  const good = { operation: 'update', recordId: 'record_a', expectedRecordRevision: 1, values: { title: 'Changed', status: 'Done' } };
  for (const [bad, code] of [
    [{ operation: 'update', recordId: 'record_c', expectedRecordRevision: 7, values: { title: 'Stale', status: 'Done' } }, 'CONFLICT'],
    [{ operation: 'update', recordId: 'record_c', expectedRecordRevision: 1, values: { title: 'Bad', status: 'Unknown' } }, 'INVALID_RECORD'],
    [{ operation: 'delete', recordId: 'record_missing', expectedRecordRevision: 1 }, 'NOT_FOUND'],
    [{ operation: 'create', id: 'record_c', values: { title: 'Taken', status: 'Todo' } }, 'CONFLICT'],
    [{ operation: 'delete', recordId: 'record_a', expectedRecordRevision: 1 }, 'INVALID_REQUEST'],
    [{ operation: 'archive', recordId: 'record_c' }, 'INVALID_REQUEST'],
    [{ operation: 'delete', recordId: 'record_c', expectedRecordRevision: 1, force: true }, 'INVALID_REQUEST'],
  ]) {
    const result = await run('record.batch', { ...ids, expectedRevision: revision, changes: [good, bad] });
    assert.equal(result.error?.code, code, JSON.stringify(bad));
  }
  const stale = await run('record.batch', { ...ids, expectedRevision: revision - 1, changes: [good] });
  assert.equal(stale.error.code, 'CONFLICT');
  assert.deepEqual(await values(), before);
  assert.equal((await adapter.load('base_local')).base.revision, revision);
});

test('a batch needs the same permission as each change it contains, checked before any read', async () => {
  let reads = 0;
  const denied = new Set();
  const { adapter, run, revision } = await seeded({ authorize: ({ operation }) => !denied.has(operation) });
  const load = adapter.load.bind(adapter);
  adapter.load = id => { reads += 1; return load(id); };
  for (const operation of ['record.batch', 'record.create', 'record.update', 'record.delete']) {
    denied.clear();
    denied.add(operation);
    reads = 0;
    const result = await run('record.batch', { ...ids, expectedRevision: revision, changes: mixed });
    assert.equal(result.error?.code, 'FORBIDDEN', operation);
    assert.equal(reads, 0, operation);
  }
});

test('batch size and record count stay within the base limits', async () => {
  const create = id => ({ operation: 'create', id, values: { title: id, status: 'Todo' } });
  const { run, revision } = await seeded({ limits: { maxBatchChanges: 2, maxRecordsPerBase: 4 } });
  const send = changes => run('record.batch', { ...ids, expectedRevision: revision, changes });
  assert.equal((await send([create('x'), create('y'), create('z')])).error.code, 'LIMIT_EXCEEDED');
  assert.equal((await send([create('x'), create('y')])).error.code, 'LIMIT_EXCEEDED');
  assert.equal((await send([])).error.code, 'INVALID_REQUEST');
  // Replacing a record fits even though the base is one record from full.
  assert.equal((await send([create('x'), { operation: 'delete', recordId: 'record_a', expectedRecordRevision: 1 }])).ok, true);
});

test('links are checked against the finished batch', async () => {
  const { run } = harness();
  let { revision } = await seedTable(run, [
    { id: 'title', name: 'Title', type: 'text' },
  ]);
  const field = { id: 'parent', name: 'Parent', type: 'recordLink', link: { targetTableId: 'table_tasks', displayFieldId: 'title', multiple: false } };
  revision = (await run('field.set', { ...ids, expectedRevision: revision, field })).data.revision;
  const linked = await run('record.batch', { ...ids, expectedRevision: revision, changes: [
    { operation: 'create', id: 'child', values: { title: 'Child', parent: ['root'] } },
    { operation: 'create', id: 'root', values: { title: 'Root' } },
  ] });
  assert.equal(linked.ok, true, linked.error?.message);
  const remove = id => ({ operation: 'delete', recordId: id, expectedRecordRevision: 1 });
  const orphan = await run('record.batch', { ...ids, expectedRevision: linked.data.revision, changes: [remove('root')] });
  assert.equal(orphan.error.code, 'CONFLICT');
  const both = await run('record.batch', { ...ids, expectedRevision: linked.data.revision, changes: [remove('root'), remove('child')] });
  assert.equal(both.ok, true, both.error?.message);
  const undone = await run('record.batch', { ...ids, expectedRevision: both.data.revision, changes: both.data.undo });
  assert.equal(undone.ok, true, undone.error?.message);
  assert.equal(undone.data.recordCount, 2);
});
