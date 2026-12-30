import { allowedKeys, plainObject, validateId, validateValues } from './schema.mjs';
import { assert } from './errors.mjs';
import { fieldValue } from './record-fields.mjs';

const CHANGE_KEYS = {
  create: { allowed: ['operation', 'id', 'values', 'afterRevision'], required: ['values'] },
  update: { allowed: ['operation', 'recordId', 'expectedRecordRevision', 'values'], required: ['recordId', 'expectedRecordRevision', 'values'] },
  delete: { allowed: ['operation', 'recordId', 'expectedRecordRevision'], required: ['recordId', 'expectedRecordRevision'] },
};

function revisionNumber(value, label) {
  assert(Number.isSafeInteger(value) && value >= 1, 'INVALID_REVISION', `${label} must be a positive integer`);
  return value;
}

/** Check the shape of a batch so that each change can be authorized before the store is read. */
export function validateRecordChanges(changes, limits) {
  assert(Array.isArray(changes) && changes.length > 0, 'INVALID_REQUEST', 'A batch needs one or more record changes');
  assert(changes.length <= limits.maxBatchChanges, 'LIMIT_EXCEEDED', `A batch is limited to ${limits.maxBatchChanges} record changes`);
  for (const change of changes) {
    plainObject(change, 'record change');
    assert(Object.hasOwn(CHANGE_KEYS, change.operation), 'INVALID_REQUEST', 'A record change must create, update or delete');
    allowedKeys(change, CHANGE_KEYS[change.operation].allowed, CHANGE_KEYS[change.operation].required);
    if (change.operation !== 'create') validateId(change.recordId, 'record ID');
    if (change.afterRevision !== undefined) revisionNumber(change.afterRevision, 'afterRevision');
  }
  return changes;
}

/**
 * Apply record changes to a copy of the snapshot's records. Nothing is written here: the caller checks the result
 * and commits it as one base revision, so either every change is saved or none is.
 */
export function applyRecordChanges({ snapshot, table, changes, limits, timestamp, createId }) {
  const records = new Map(snapshot.records.map(record => [record.id, record]));
  const touched = new Map();
  for (const { operation, recordId, expectedRecordRevision, values, ...change } of changes) {
    const id = operation === 'create' ? validateId(change.id ?? createId(), 'record ID') : recordId;
    assert(!touched.has(id), 'INVALID_REQUEST', 'A batch can change each record only once');
    const prior = records.get(id);
    if (operation === 'create') {
      assert(!prior, 'CONFLICT', 'The record ID already exists');
      // A restored record continues its old revisions, so nobody can mistake it for an earlier version.
      const record = { id, baseId: snapshot.base.id, tableId: table.id, revision: (change.afterRevision ?? 0) + 1,
        values: validateValues(table.fields, values), createdAt: timestamp, updatedAt: timestamp };
      records.set(id, record);
      touched.set(id, { prior: null, record });
      continue;
    }
    assert(prior?.tableId === table.id, 'NOT_FOUND', 'The record does not exist');
    revisionNumber(expectedRecordRevision, 'expectedRecordRevision');
    assert(prior.revision === expectedRecordRevision, 'CONFLICT', `The record revision changed; reload before ${operation === 'delete' ? 'deleting' : 'writing'}`, {
      expectedRevision: expectedRecordRevision, actualRevision: prior.revision,
    });
    const record = operation === 'delete' ? null
      : { ...prior, values: validateValues(table.fields, values), revision: prior.revision + 1, updatedAt: timestamp };
    if (record) records.set(id, record); else records.delete(id);
    touched.set(id, { prior, record });
  }
  assert(records.size <= limits.maxRecordsPerBase, 'LIMIT_EXCEEDED', 'The base record limit was reached');
  const next = [...records.values()];
  assertNoLinksToDeleted(snapshot.tables, table.id, next, touched);
  return { records: next, touched: [...touched.values()] };
}

function assertNoLinksToDeleted(tables, tableId, records, touched) {
  const deleted = [...touched].filter(([, { record }]) => record === null).map(([id]) => id);
  if (!deleted.length) return;
  const incoming = new Map(tables.map(table => [table.id, table.fields.filter(field => field.link?.targetTableId === tableId)]));
  assert(!records.some(record => incoming.get(record.tableId)?.some(field =>
    fieldValue(record, field.id)?.some(id => deleted.includes(id)))),
  'CONFLICT', 'Remove incoming record links before deleting this record');
}

/** The changes that put every touched record back, sent as one more batch. `createRecordHistory` steps through several. */
export function undoRecordChanges(touched) {
  return touched.map(({ prior, record }) => {
    if (!prior) return { operation: 'delete', recordId: record.id, expectedRecordRevision: record.revision };
    if (!record) return { operation: 'create', id: prior.id, values: prior.values, afterRevision: prior.revision };
    return { operation: 'update', recordId: record.id, expectedRecordRevision: record.revision, values: prior.values };
  });
}
