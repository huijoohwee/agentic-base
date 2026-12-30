/**
 * Undo and redo for `record.batch`. `send(changes)` saves one batch and resolves to its result data, or throws.
 *
 * Undoing gives a record a new revision with old content. Older steps still name the revision that first had that
 * content, so each step remembers which revision it brings back, and the rest are pointed at the new number. A record
 * changed by anyone else keeps its own revision, so a step that would overwrite that change is refused with CONFLICT.
 */
export function createRecordHistory(send, { limit = 50 } = {}) {
  if (typeof send !== 'function' || !Number.isSafeInteger(limit) || limit < 1) throw new TypeError('A record history needs a send function and a positive limit');
  const past = [], future = [];
  let tail = Promise.resolve();
  // One step at a time: a second click waits for the first result instead of sending the same step twice.
  const queue = task => {
    const result = tail.then(task);
    tail = result.catch(() => {});
    return result;
  };

  function step(applied, data) {
    const bringsBack = new Map();
    for (const change of applied) if (change.operation !== 'create') bringsBack.set(change.recordId, change.expectedRecordRevision);
    return { changes: data.undo.map(change => ({ ...change })), bringsBack };
  }

  function follow(recordId, from, to) {
    for (const entry of [...past, ...future]) {
      if (entry.bringsBack.get(recordId) === from) entry.bringsBack.set(recordId, to);
      for (const change of entry.changes) {
        if (change.recordId === recordId && change.expectedRecordRevision === from) change.expectedRecordRevision = to;
      }
    }
  }

  const perform = (from, to) => queue(async () => {
    const entry = from.at(-1);
    if (!entry) return null;
    const data = await send(entry.changes);
    from.pop();
    for (const { id, revision } of data.records) if (entry.bringsBack.has(id)) follow(id, entry.bringsBack.get(id), revision);
    to.push(step(entry.changes, data));
    return data;
  });

  return Object.freeze({
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    /** Save a new batch. It clears the redo steps, and the oldest undo step once the limit is reached. */
    apply: changes => queue(async () => {
      const data = await send(changes);
      future.length = 0;
      past.push(step(changes, data));
      if (past.length > limit) past.shift();
      return data;
    }),
    undo: () => perform(past, future),
    redo: () => perform(future, past),
    clear() { past.length = 0; future.length = 0; },
  });
}
