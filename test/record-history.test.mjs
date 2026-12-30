import test from 'node:test';
import assert from 'node:assert/strict';
import { createRecordHistory } from '../src/index.mjs';
import { harness, seedTable } from '../test-support/helpers.mjs';

const ids = { baseId: 'base_local', tableId: 'table_tasks' };

async function open(options) {
  const { run } = harness();
  await seedTable(run);
  const send = async changes => {
    const { data: base } = await run('base.get', { baseId: ids.baseId });
    const result = await run('record.batch', { ...ids, expectedRevision: base.revision, changes });
    if (!result.ok) throw Object.assign(new Error(result.error.message), { code: result.error.code });
    return result.data;
  };
  const list = async () => (await run('record.list', { ...ids, limit: 250 })).data.items;
  const content = async () => Object.fromEntries((await list()).map(item => [item.id, item.values]));
  return { run, send, list, content, history: createRecordHistory(send, options) };
}
const create = id => ({ operation: 'create', id, values: { title: id, status: 'Todo' } });
const update = (record, title) => ({ operation: 'update', recordId: record.id, expectedRecordRevision: record.revision, values: { ...record.values, title } });
const remove = record => ({ operation: 'delete', recordId: record.id, expectedRecordRevision: record.revision });

test('several edits to one record undo and redo in order', async () => {
  const { history, list, content } = await open();
  const seen = [await content()];
  await history.apply([create('a')]);
  seen.push(await content());
  for (const title of ['second', 'third', 'fourth']) {
    await history.apply([update((await list())[0], title)]);
    seen.push(await content());
  }
  await history.apply([remove((await list())[0])]);
  seen.push(await content());
  for (let round = 0; round < 3; round += 1) {
    for (let index = seen.length - 2; index >= 0; index -= 1) {
      await history.undo();
      assert.deepEqual(await content(), seen[index], `undo to ${index} in round ${round}`);
    }
    assert.equal(history.canUndo, false);
    assert.equal(await history.undo(), null);
    for (let index = 1; index < seen.length; index += 1) {
      await history.redo();
      assert.deepEqual(await content(), seen[index], `redo to ${index} in round ${round}`);
    }
    assert.equal(history.canRedo, false);
  }
});

test('random batches always step back and forward through the same content', async () => {
  let seed = 20261230;
  const random = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
  const { history, list, content } = await open();
  const seen = [await content()];
  let position = 0, serial = 0;
  for (let turn = 0; turn < 160; turn += 1) {
    const choice = random(10);
    if (choice < 3 && position > 0) { await history.undo(); position -= 1; }
    else if (choice < 5 && position < seen.length - 1) { await history.redo(); position += 1; }
    else {
      const changes = [];
      for (const record of await list()) {
        const pick = random(4);
        if (pick === 0) changes.push(update(record, `edit ${turn}`));
        if (pick === 1) changes.push(remove(record));
      }
      changes.push(create(`r${serial += 1}`));
      await history.apply(changes);
      seen.length = position + 1;
      seen.push(await content());
      position += 1;
      if (position > 50) { seen.shift(); position -= 1; }
    }
    assert.deepEqual(await content(), seen[position], `turn ${turn}`);
  }
});

test('undo never overwrites a change made by someone else, and stays available', async () => {
  const { history, send, list, content } = await open();
  await history.apply([create('a'), create('b')]);
  await history.apply([update((await list())[0], 'mine')]);
  await send([update((await list())[0], 'theirs')]);
  await assert.rejects(history.undo(), error => error.code === 'CONFLICT');
  assert.equal((await content()).a.title, 'theirs');
  assert.equal(history.canUndo, true);
});

test('a restored record keeps counting, so a stale writer is refused', async () => {
  const { history, send, list } = await open();
  await history.apply([create('a')]);
  const stale = (await list())[0];
  await history.apply([remove(stale)]);
  await history.undo();
  assert.equal((await list())[0].revision, 2);
  await assert.rejects(send([update(stale, 'stale')]), error => error.code === 'CONFLICT');
  await assert.rejects(send([{ ...create('c'), afterRevision: 0 }]), error => error.code === 'INVALID_REVISION');
});

test('steps run one at a time, a new edit clears redo, and the oldest step is dropped', async () => {
  const { history, content } = await open({ limit: 2 });
  await Promise.all(['a', 'b', 'c'].map(id => history.apply([create(id)])));
  await Promise.all([history.undo(), history.undo(), history.undo()]);
  assert.deepEqual(Object.keys(await content()), ['a']);
  assert.equal(history.canRedo, true);
  await history.apply([create('d')]);
  assert.equal(history.canRedo, false);
  history.clear();
  assert.equal(history.canUndo, false);
  assert.throws(() => createRecordHistory(null), TypeError);
});
