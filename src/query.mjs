import { assert, jsonBytes } from './errors.mjs';
import { plainObject, validateFilter, validateSort } from './schema.mjs';
import { compareValues, matchesValue } from './value-rules.mjs';

function matches(node, values) {
  if (node === null) return true;
  if (node.all) return node.all.every(child => matches(child, values));
  if (node.any) return node.any.some(child => matches(child, values));
  // Stored link IDs are exact. Only text ignores letter case.
  const actual = values[node.fieldId] ?? null;
  return matchesValue(actual, node.operator === 'ne' ? 'neq' : node.operator, node.value, node.matchCase === true || Array.isArray(actual));
}

/** Every record that satisfies the query, in a total order. */
export function matchRecords(records, table, query = {}, limits) {
  plainObject(query, 'query');
  assert(Object.keys(query).every(key => ['filter', 'sort', 'limit', 'offset'].includes(key)),
    'INVALID_QUERY', 'Query contains an unsupported property');
  const filter = validateFilter(query.filter, table.fields, limits);
  const sort = validateSort(query.sort, table.fields, limits);
  const ordered = records.filter(record => record.tableId === table.id && matches(filter, record.values));
  ordered.sort((left, right) => {
    for (const key of sort) {
      const compared = compareValues(left.values[key.fieldId], right.values[key.fieldId], key.direction);
      if (compared !== 0) return compared;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  return ordered;
}

export function pageRecords(ordered, query = {}, limits) {
  const limit = query.limit ?? Math.min(100, limits.maxPageSize);
  const offset = query.offset ?? 0;
  assert(Number.isSafeInteger(limit) && limit > 0 && limit <= limits.maxPageSize,
    'LIMIT_EXCEEDED', `limit must be between 1 and ${limits.maxPageSize}`);
  assert(Number.isSafeInteger(offset) && offset >= 0 && offset <= limits.maxRecordsPerBase,
    'INVALID_QUERY', 'offset is outside the base record limit');
  const total = ordered.length;
  const items = ordered.slice(offset, offset + limit);
  const nextOffset = offset + items.length < total ? offset + items.length : null;
  assert(jsonBytes(items) <= limits.maxOperationBytes, 'LIMIT_EXCEEDED', 'Selected records exceed the output byte limit');
  return { items, total, offset, nextOffset };
}

export function selectRecords(records, table, query = {}, limits) {
  return pageRecords(matchRecords(records, table, query, limits), query, limits);
}
