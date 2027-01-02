import { BaseOperationError, assert, cloneJson, jsonBytes } from './errors.mjs';
import { applyRecordChanges, undoRecordChanges, validateRecordChanges } from './record-changes.mjs';
import { assertLinkSchemas, assertLinkTargets, fieldValue } from './record-fields.mjs';
import { matchRecords, pageRecords, selectRecords } from './query.mjs';
import { projectView } from './projectors.mjs';
import { assertSavedViews, resolveView, validateSavedView } from './saved-views.mjs';
import {
  allowedKeys, CONTRACT_VERSION, DEFAULT_LIMITS, lowerLimits, plainObject, validateFields,
  validateId, validateName, validateRequest, validateValues,
} from './schema.mjs';

const EMPTY_CHANGES = () => ({ putTables: [], deleteTableIds: [], putRecords: [], deleteRecordIds: [] });
const nowIso = () => new Date().toISOString();

function defaultIdFactory(kind) {
  const cryptoApi = globalThis.crypto;
  assert(typeof cryptoApi?.randomUUID === 'function', 'UNSUPPORTED_ENVIRONMENT', 'A secure UUID generator is required');
  return `${kind}_${cryptoApi.randomUUID()}`;
}

function expectedRevision(value, label = 'expectedRevision') {
  assert(Number.isSafeInteger(value) && value >= 1, 'INVALID_REVISION', `${label} must be a positive integer`);
  return value;
}

function baseRevision(snapshot, expected) {
  expectedRevision(expected);
  assert(snapshot.base.revision === expected, 'CONFLICT', 'The base revision changed; reload before writing', {
    expectedRevision: expected, actualRevision: snapshot.base.revision,
  });
}

function nextBase(snapshot, now, recordCount = snapshot.base.recordCount, serializedBytes = snapshot.base.serializedBytes) {
  return { ...snapshot.base, revision: snapshot.base.revision + 1, updatedAt: now, recordCount, serializedBytes };
}

/** Stored data is never dropped by surprise: the caller must ask for it by name. */
function discardAllowed(value, name, count, reason) {
  assert(value === undefined || typeof value === 'boolean', 'INVALID_REQUEST', `${name} must be boolean`);
  assert(value === true || count === 0, 'CONFLICT', `${reason}. Set ${name} to remove them`, { count });
}

function tableFor(snapshot, tableId) {
  const table = snapshot.tables.find(item => item.id === tableId);
  assert(table, 'NOT_FOUND', 'The table does not exist');
  return table;
}

function recordFor(snapshot, tableId, recordId) {
  const record = snapshot.records.find(item => item.id === recordId && item.tableId === tableId);
  assert(record, 'NOT_FOUND', 'The record does not exist');
  return record;
}

function readResult(data, limits) {
  assert(jsonBytes(data) <= limits.maxOperationBytes, 'LIMIT_EXCEEDED', 'Result exceeds the operation byte limit');
  return { ok: true, contractVersion: CONTRACT_VERSION, data: cloneJson(data) };
}

export function createBaseEngine({ adapter, authorize, idFactory = defaultIdFactory, now = nowIso, limits = {} } = {}) {
  assert(adapter && typeof adapter.load === 'function' && typeof adapter.commit === 'function',
    'INVALID_ADAPTER', 'A storage adapter must implement load and commit');
  assert(typeof authorize === 'function', 'AUTHORIZATION_REQUIRED', 'An explicit authorization callback is required');
  assert(typeof idFactory === 'function' && typeof now === 'function', 'INVALID_ENGINE', 'idFactory and now must be functions');
  const bounded = lowerLimits(limits);

  async function authorizeRequest(request, operation, baseId, tableId = null, recordId = null) {
    let allowed;
    try {
      allowed = await authorize({ actorId: request.actorId, operation, baseId, tableId, recordId });
    } catch {
      throw new BaseOperationError('AUTHORIZATION_FAILURE', 'The authorization check failed');
    }
    assert(allowed === true, 'FORBIDDEN', 'The caller is not authorized for this operation');
  }

  async function loadOwned(request, operation, baseId, tableId = null, recordId = null) {
    validateId(baseId, 'base ID');
    if (tableId !== null) validateId(tableId, 'table ID');
    if (recordId !== null) validateId(recordId, 'record ID');
    await authorizeRequest(request, operation, baseId, tableId, recordId);
    const snapshot = await adapter.load(baseId);
    assert(snapshot?.base, 'NOT_FOUND', 'The base does not exist');
    return snapshot;
  }

  async function write(baseId, expected, next, changes, extra = {}) {
    const receipt = readResult({ ...next.base, ...extra }, bounded);
    try {
      await adapter.commit(baseId, { expectedRevision: expected, snapshot: next, changes });
    } catch (error) {
      if (error instanceof BaseOperationError) throw error;
      throw new BaseOperationError('STORAGE_FAILURE', 'The storage adapter rejected the write');
    }
    return receipt;
  }

  async function checkLinkedRecord(request, table, record, records) {
    for (const field of table.fields) {
      if (field.type !== 'recordLink') continue;
      for (const id of fieldValue(record, field.id) ?? []) {
        await authorizeRequest(request, 'record.get', record.baseId, field.link.targetTableId, id);
      }
    }
    assertLinkTargets(table, record, records);
  }

  /** Save one table change as the next base revision. */
  function writeTable(snapshot, expected, prior, patch) {
    const timestamp = now();
    const table = { ...prior, ...patch, revision: prior.revision + 1, updatedAt: timestamp };
    const next = { ...snapshot, base: nextBase(snapshot, timestamp), tables: snapshot.tables.map(item => item.id === table.id ? table : item) };
    const changes = EMPTY_CHANGES();
    changes.putTables.push(table);
    return write(snapshot.base.id, expected, next, changes, { table });
  }

  /** Save one or more record changes as the next base revision. `receipt` picks what the caller gets back. */
  async function writeRecords(request, snapshot, recordChanges, receipt) {
    const { payload } = request;
    baseRevision(snapshot, payload.expectedRevision);
    const table = tableFor(snapshot, payload.tableId);
    const timestamp = now();
    const { records, touched } = applyRecordChanges({ snapshot, table, changes: recordChanges, limits: bounded, timestamp,
      createId: () => idFactory('record') });
    const changes = EMPTY_CHANGES();
    for (const { prior, record } of touched) {
      if (record) {
        await checkLinkedRecord(request, table, record, records);
        changes.putRecords.push(record);
      } else changes.deleteRecordIds.push(prior.id);
    }
    const bytes = jsonBytes(records);
    assert(bytes <= bounded.maxSerializedBytesPerBase, 'LIMIT_EXCEEDED', 'The base data-size limit was reached');
    const next = { ...snapshot, base: nextBase(snapshot, timestamp, records.length, bytes), records };
    return write(snapshot.base.id, payload.expectedRevision, next, changes, receipt(touched));
  }

  async function executeRaw(request) {
    const { operation, payload } = request;
    if (operation === 'base.create') {
      allowedKeys(payload, ['id', 'name'], ['name']);
      const baseId = validateId(payload.id ?? idFactory('base'), 'base ID');
      const name = validateName(payload.name, 'base name');
      await authorizeRequest(request, operation, baseId);
      const timestamp = now();
      const base = { id: baseId, name, contractVersion: CONTRACT_VERSION, schemaVersion: 1,
        revision: 1, recordCount: 0, serializedBytes: 2, createdAt: timestamp, updatedAt: timestamp };
      const snapshot = { base, tables: [], records: [] };
      return write(baseId, 0, snapshot, EMPTY_CHANGES());
    }

    if (operation === 'base.get') {
      allowedKeys(payload, ['baseId'], ['baseId']);
      const snapshot = await loadOwned(request, operation, payload.baseId);
      return readResult(snapshot.base, bounded);
    }

    if (operation === 'table.list') {
      allowedKeys(payload, ['baseId'], ['baseId']);
      const snapshot = await loadOwned(request, operation, payload.baseId);
      return readResult([...snapshot.tables].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0), bounded);
    }

    if (operation === 'table.create') {
      allowedKeys(payload, ['baseId', 'expectedRevision', 'id', 'name', 'fields'], ['baseId', 'expectedRevision', 'name', 'fields']);
      const snapshot = await loadOwned(request, operation, payload.baseId);
      baseRevision(snapshot, payload.expectedRevision);
      assert(snapshot.tables.length < bounded.maxTablesPerBase, 'LIMIT_EXCEEDED', 'The base table limit was reached');
      const tableId = validateId(payload.id ?? idFactory('table'), 'table ID');
      assert(!snapshot.tables.some(table => table.id === tableId), 'CONFLICT', 'The table ID already exists');
      const table = { id: tableId, baseId: snapshot.base.id, name: validateName(payload.name, 'table name'),
        fields: validateFields(payload.fields, bounded), revision: 1, createdAt: now(), updatedAt: now() };
      const next = { ...snapshot, base: nextBase(snapshot, now()) };
      next.tables = [...snapshot.tables, table];
      assertLinkSchemas(next.tables);
      const changes = EMPTY_CHANGES();
      changes.putTables.push(table);
      return write(snapshot.base.id, payload.expectedRevision, next, changes, { table });
    }

    if (operation === 'field.set') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'field'], ['baseId', 'tableId', 'expectedRevision', 'field']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      baseRevision(snapshot, payload.expectedRevision);
      const prior = tableFor(snapshot, payload.tableId);
      const field = plainObject(payload.field, 'field');
      const fields = prior.fields.some(item => item.id === field.id)
        ? prior.fields.map(item => item.id === field.id ? field : item) : [...prior.fields, field];
      const timestamp = now();
      const table = { ...prior, fields: validateFields(fields, bounded), revision: prior.revision + 1, updatedAt: timestamp };
      const tables = snapshot.tables.map(item => item.id === table.id ? table : item);
      assertLinkSchemas(tables);
      const previous = prior.fields.find(item => item.id === field.id);
      for (const record of snapshot.records.filter(item => item.tableId === table.id)) {
        const value = fieldValue(record, field.id);
        assert(!value || !previous?.link || previous.link.targetTableId === field.link?.targetTableId,
          'CONFLICT', 'Clear existing links before changing the target table');
        validateValues(table.fields, record.values);
      }
      assertSavedViews(table, bounded);
      const changes = EMPTY_CHANGES();
      changes.putTables.push(table);
      return write(snapshot.base.id, payload.expectedRevision, { ...snapshot, base: nextBase(snapshot, timestamp), tables }, changes, { table });
    }

    if (operation === 'field.delete') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'fieldId', 'discardValues'], ['baseId', 'tableId', 'expectedRevision', 'fieldId']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      baseRevision(snapshot, payload.expectedRevision);
      const prior = tableFor(snapshot, payload.tableId), fieldId = validateId(payload.fieldId, 'field ID');
      assert(prior.fields.some(item => item.id === fieldId), 'NOT_FOUND', 'The field does not exist');
      const timestamp = now();
      const table = { ...prior, fields: validateFields(prior.fields.filter(item => item.id !== fieldId), bounded),
        revision: prior.revision + 1, updatedAt: timestamp };
      const tables = snapshot.tables.map(item => item.id === table.id ? table : item);
      const reader = snapshot.tables.find(item => item.fields.some(({ link }) => link?.targetTableId === table.id
        && [link.displayFieldId, ...link.supportingFieldIds].includes(fieldId)));
      assert(!reader, 'CONFLICT', `Links in the table "${reader?.name}" show this field. Change them first`);
      assertSavedViews(table, bounded);
      const changes = EMPTY_CHANGES();
      changes.putTables.push(table);
      const records = snapshot.records.map(record => {
        if (record.tableId !== table.id || !Object.hasOwn(record.values, fieldId)) return record;
        const { [fieldId]: dropped, ...values } = record.values;
        const next = { ...record, values, revision: record.revision + 1, updatedAt: timestamp };
        changes.putRecords.push(next);
        return next;
      });
      const clearedRecords = changes.putRecords.length;
      discardAllowed(payload.discardValues, 'discardValues', clearedRecords, `${clearedRecords} record(s) hold a value in this field`);
      return write(snapshot.base.id, payload.expectedRevision,
        { ...snapshot, base: nextBase(snapshot, timestamp, records.length, jsonBytes(records)), tables, records }, changes, { table, clearedRecords });
    }

    if (operation === 'table.delete') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'discardRecords'], ['baseId', 'tableId', 'expectedRevision']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      baseRevision(snapshot, payload.expectedRevision);
      const { id } = tableFor(snapshot, payload.tableId);
      const reader = snapshot.tables.find(item => item.id !== id && item.fields.some(({ link }) => link?.targetTableId === id));
      assert(!reader, 'CONFLICT', `The table "${reader?.name}" links to this one. Remove that link field first`);
      const changes = EMPTY_CHANGES();
      changes.deleteTableIds.push(id);
      changes.deleteRecordIds.push(...snapshot.records.filter(record => record.tableId === id).map(record => record.id));
      const deletedRecords = changes.deleteRecordIds.length;
      discardAllowed(payload.discardRecords, 'discardRecords', deletedRecords, `This table holds ${deletedRecords} record(s)`);
      const records = snapshot.records.filter(record => record.tableId !== id);
      return write(snapshot.base.id, payload.expectedRevision, { ...snapshot, base: nextBase(snapshot, now(), records.length, jsonBytes(records)),
        tables: snapshot.tables.filter(item => item.id !== id), records }, changes, { deletedTableId: id, deletedRecords });
    }

    if (operation === 'table.rename') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'name'], ['baseId', 'tableId', 'expectedRevision', 'name']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      baseRevision(snapshot, payload.expectedRevision);
      const prior = tableFor(snapshot, payload.tableId);
      return writeTable(snapshot, payload.expectedRevision, prior, { name: validateName(payload.name, 'table name') });
    }

    if (operation === 'view.set') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'savedView'], ['baseId', 'tableId', 'expectedRevision', 'savedView']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      baseRevision(snapshot, payload.expectedRevision);
      const prior = tableFor(snapshot, payload.tableId), stored = prior.views ?? [];
      const saved = validateSavedView(payload.savedView, prior, bounded, () => idFactory('view'));
      const views = stored.some(item => item.id === saved.id)
        ? stored.map(item => item.id === saved.id ? saved : item) : [...stored, saved];
      assert(views.length <= bounded.maxViewsPerTable, 'LIMIT_EXCEEDED', 'The saved view limit was reached');
      return writeTable(snapshot, payload.expectedRevision, prior, { views });
    }

    if (operation === 'view.delete') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'viewId'], ['baseId', 'tableId', 'expectedRevision', 'viewId']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      baseRevision(snapshot, payload.expectedRevision);
      const prior = tableFor(snapshot, payload.tableId), stored = prior.views ?? [];
      const viewId = validateId(payload.viewId, 'view ID');
      assert(stored.some(item => item.id === viewId), 'NOT_FOUND', 'The saved view does not exist');
      return writeTable(snapshot, payload.expectedRevision, prior, { views: stored.filter(item => item.id !== viewId) });
    }

    if (operation === 'record.get') {
      allowedKeys(payload, ['baseId', 'tableId', 'recordId'], ['baseId', 'tableId', 'recordId']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId, payload.recordId);
      tableFor(snapshot, payload.tableId);
      return readResult(recordFor(snapshot, payload.tableId, payload.recordId), bounded);
    }

    if (operation === 'record.list') {
      allowedKeys(payload, ['baseId', 'tableId', 'filter', 'sort', 'limit', 'offset'], ['baseId', 'tableId']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      const table = tableFor(snapshot, payload.tableId);
      const query = { filter: payload.filter, sort: payload.sort, limit: payload.limit, offset: payload.offset };
      return readResult({ ...selectRecords(snapshot.records, table, query, bounded), revision: snapshot.base.revision }, bounded);
    }

    if (operation === 'record.create') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'id', 'values'], ['baseId', 'tableId', 'expectedRevision', 'values']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      return writeRecords(request, snapshot, [{ operation: 'create', id: payload.id, values: payload.values }],
        ([{ record }]) => ({ record }));
    }

    if (operation === 'record.update') {
      allowedKeys(payload, ['baseId', 'tableId', 'recordId', 'expectedRevision', 'expectedRecordRevision', 'values'],
        ['baseId', 'tableId', 'recordId', 'expectedRevision', 'expectedRecordRevision', 'values']);
      const { recordId, expectedRecordRevision, values } = payload;
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId, recordId);
      return writeRecords(request, snapshot, [{ operation: 'update', recordId, expectedRecordRevision, values }],
        ([{ record }]) => ({ record }));
    }

    if (operation === 'record.delete') {
      allowedKeys(payload, ['baseId', 'tableId', 'recordId', 'expectedRevision', 'expectedRecordRevision'],
        ['baseId', 'tableId', 'recordId', 'expectedRevision', 'expectedRecordRevision']);
      const { recordId, expectedRecordRevision } = payload;
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId, recordId);
      return writeRecords(request, snapshot, [{ operation: 'delete', recordId, expectedRecordRevision }],
        ([{ prior }]) => ({ deletedRecordId: prior.id }));
    }

    if (operation === 'record.batch') {
      allowedKeys(payload, ['baseId', 'tableId', 'expectedRevision', 'changes'], ['baseId', 'tableId', 'expectedRevision', 'changes']);
      validateId(payload.baseId, 'base ID');
      validateId(payload.tableId, 'table ID');
      const recordChanges = validateRecordChanges(payload.changes, bounded);
      // A batch never widens access: every change needs the same permission it would need on its own.
      for (const change of recordChanges) {
        await authorizeRequest(request, `record.${change.operation}`, payload.baseId, payload.tableId, change.recordId ?? null);
      }
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      return writeRecords(request, snapshot, recordChanges, touched => ({
        records: touched.flatMap(({ record }) => record ? [{ id: record.id, revision: record.revision }] : []),
        deletedRecordIds: touched.flatMap(({ prior, record }) => record ? [] : [prior.id]),
        undo: undoRecordChanges(touched),
      }));
    }

    if (operation === 'view.project') {
      allowedKeys(payload, ['baseId', 'tableId', 'viewId', 'view', 'query'], ['baseId', 'tableId', payload.viewId === undefined ? 'view' : 'viewId']);
      const snapshot = await loadOwned(request, operation, payload.baseId, payload.tableId);
      const table = tableFor(snapshot, payload.tableId);
      const { view, query } = resolveView(table, payload);
      const matched = matchRecords(snapshot.records, table, query, bounded);
      return readResult({ revision: snapshot.base.revision, total: matched.length,
        projection: projectView({ table, records: pageRecords(matched, query, bounded).items, matched, ordered: true, view }) }, bounded);
    }

    throw new BaseOperationError('UNSUPPORTED_OPERATION', `Unsupported operation: ${String(operation)}`);
  }

  return Object.freeze({
    contractVersion: CONTRACT_VERSION,
    limits: bounded,
    async execute(input) {
      try {
        const request = validateRequest(input, bounded);
        return await executeRaw(request);
      } catch (error) {
        const safe = error instanceof BaseOperationError
          ? error.toJSON()
          : error?.name === 'QuotaExceededError'
            ? { code: 'STORAGE_QUOTA', message: 'The browser storage quota was reached' }
            : { code: 'INTERNAL', message: 'The operation could not be completed' };
        return { ok: false, contractVersion: CONTRACT_VERSION, error: safe };
      }
    },
  });
}
