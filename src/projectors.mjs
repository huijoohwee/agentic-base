import { assert } from './errors.mjs';
import { compareValues } from './value-rules.mjs';
import { plainObject, validateFieldValue, validateId, validateName, validDateOnly } from './schema.mjs';

const fieldFor = (fields, fieldId) => fields.find(field => field.id === fieldId);
const stableValueKey = value => value === null || value === undefined ? 'null:' : `${typeof value}:${String(value)}`;
const recordOrder = (left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
// A caller that already sorted its records says so. Everyone else gets stable record-ID order.
const arrange = (records, ordered) => ordered ? records : [...records].sort(recordOrder);
const publicRecord = record => ({ id: record.id, revision: record.revision, values: record.values });

function validateColumns(columns, fields) {
  assert(Array.isArray(columns) && columns.length > 0 && columns.length <= fields.length,
    'INVALID_VIEW', 'A table view needs one or more visible columns');
  const result = columns.map(id => validateId(id, 'column field ID'));
  assert(result.every(id => fieldFor(fields, id)), 'INVALID_VIEW', 'A table view references an unknown field');
  assert(new Set(result).size === result.length, 'INVALID_VIEW', 'A table view cannot repeat columns');
  return result;
}

function validateMonth(month) {
  assert(typeof month === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/u.test(month),
    'INVALID_VIEW', 'Calendar month must use YYYY-MM');
  return month;
}

export function projectTable({ table, records, view, ordered = false }) {
  plainObject(view, 'view');
  assert(view.kind === 'table', 'INVALID_VIEW', 'Expected a table view');
  const columns = validateColumns(view.columns ?? table.fields.map(field => field.id), table.fields);
  const fields = columns.map(id => table.fields.find(field => field.id === id));
  return {
    kind: 'table', tableId: table.id, fields,
    rows: arrange(records, ordered).map(record => ({ ...publicRecord(record), cells: columns.map(id => record.values[id] ?? null) })),
  };
}

export function projectMatrix({ table, records, view }) {
  plainObject(view, 'view');
  assert(view.kind === 'matrix', 'INVALID_VIEW', 'Expected a matrix view');
  const rowFieldId = validateId(view.rowFieldId, 'row dimension field ID');
  const columnFieldId = validateId(view.columnFieldId, 'column dimension field ID');
  assert(rowFieldId !== columnFieldId, 'INVALID_VIEW', 'Matrix dimensions must use different fields');
  const rowField = fieldFor(table.fields, rowFieldId);
  const columnField = fieldFor(table.fields, columnFieldId);
  assert(rowField && columnField, 'INVALID_VIEW', 'Matrix dimensions must reference table fields');
  const rowValues = new Map();
  const columnValues = new Map();
  const cells = new Map();
  for (const record of records) {
    const rowValue = record.values[rowFieldId] ?? null;
    const columnValue = record.values[columnFieldId] ?? null;
    const rowKey = stableValueKey(rowValue);
    const columnKey = stableValueKey(columnValue);
    rowValues.set(rowKey, rowValue);
    columnValues.set(columnKey, columnValue);
    const key = JSON.stringify([rowKey, columnKey]);
    if (!cells.has(key)) cells.set(key, { rowKey, columnKey, recordIds: [], count: 0 });
    const cell = cells.get(key);
    cell.recordIds.push(record.id);
    cell.count += 1;
  }
  const axes = map => [...map.entries()].map(([key, value]) => ({ key, value }))
    .sort((left, right) => compareValues(left.value, right.value));
  const rows = axes(rowValues);
  const columns = axes(columnValues);
  const projectedCells = [...cells.values()].map(cell => ({ ...cell, recordIds: cell.recordIds.sort() }))
    .sort((left, right) => left.rowKey < right.rowKey ? -1 : left.rowKey > right.rowKey ? 1
      : left.columnKey < right.columnKey ? -1 : left.columnKey > right.columnKey ? 1 : 0);
  return { kind: 'matrix', tableId: table.id, rowField, columnField, rows, columns, cells: projectedCells };
}

/** `matched` is every record the query found. Lane counts use it when `records` is one page of them. */
export function projectKanban({ table, records, view, ordered = false, matched = records }) {
  plainObject(view, 'view');
  assert(view.kind === 'kanban', 'INVALID_VIEW', 'Expected a Kanban view');
  const groupFieldId = validateId(view.groupFieldId, 'group field ID');
  const groupField = fieldFor(table.fields, groupFieldId);
  assert(groupField, 'INVALID_VIEW', 'Kanban grouping must reference a table field');
  const configured = view.lanes ?? groupField.options?.map(value => ({ value, label: value })) ?? [];
  assert(Array.isArray(configured) && configured.length <= 64, 'LIMIT_EXCEEDED', 'Kanban has too many configured lanes');
  const lanes = configured.map(item => {
    plainObject(item, 'Kanban lane');
    const value = validateFieldValue({ ...groupField, required: false }, item.value);
    return { key: stableValueKey(value), value, label: validateName(item.label ?? String(value), 'lane label'), configured: true };
  });
  assert(new Set(lanes.map(lane => lane.key)).size === lanes.length, 'INVALID_VIEW', 'Kanban lanes must be unique');
  const values = new Map(lanes.map(lane => [lane.key, lane.value]));
  const counts = new Map();
  for (const record of matched) {
    const value = record.values[groupFieldId] ?? null;
    const key = stableValueKey(value);
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (!values.has(key) && value !== null) values.set(key, value);
  }
  const configuredKeys = new Set(lanes.map(lane => lane.key));
  const extraLanes = [...values.entries()].filter(([key, value]) => !configuredKeys.has(key) && value !== null)
    .map(([key, value]) => ({ key, value, label: String(value), configured: false }))
    .sort((left, right) => compareValues(left.value, right.value));
  const allLanes = [...lanes, ...extraLanes, { key: 'null:', value: null, label: 'Unassigned', configured: true }];
  return {
    kind: 'kanban', tableId: table.id, groupField,
    lanes: allLanes.map(lane => ({ ...lane, count: counts.get(lane.key) ?? 0,
      cards: arrange(records.filter(record => stableValueKey(record.values[groupFieldId] ?? null) === lane.key), ordered)
        .map(publicRecord),
    })),
  };
}

function readDateFields(table, view, name) {
  const dateFieldId = validateId(view.dateFieldId, `${name} date field ID`), dateField = fieldFor(table.fields, dateFieldId);
  assert(dateField?.type === 'date', 'INVALID_VIEW', `A ${name} must use a date field`);
  const endFieldId = view.endFieldId === undefined ? null : validateId(view.endFieldId, `${name} end field ID`);
  const endField = endFieldId === null ? null : fieldFor(table.fields, endFieldId);
  assert(endFieldId === null || (endFieldId !== dateFieldId && endField?.type === 'date'),
    'INVALID_VIEW', `A ${name} end must use a different date field`);
  return { dateField, endField };
}

/** Sort records by what their dates say, and hand each usable span to `place`. */
function readSpans(records, { dateField, endField }, place) {
  const unscheduled = [], invalid = [];
  for (const record of records) {
    const start = record.values[dateField.id], end = (endField && record.values[endField.id]) || start;
    if (start === null || start === undefined || start === '') unscheduled.push(publicRecord(record));
    else if (!validDateOnly(start)) invalid.push({ ...publicRecord(record), value: start });
    else if (!validDateOnly(end) || end < start) invalid.push({ ...publicRecord(record), value: end });
    else place(record, start, end);
  }
  return { unscheduled, invalid };
}

export function projectCalendar({ table, records, view, ordered = false }) {
  plainObject(view, 'view');
  assert(view.kind === 'calendar', 'INVALID_VIEW', 'Expected a calendar view');
  const dates = readDateFields(table, view, 'calendar');
  const month = validateMonth(view.month);
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(0);
  lastDay.setUTCHours(0, 0, 0, 0);
  lastDay.setUTCFullYear(year, monthNumber, 0);
  const dayCount = lastDay.getUTCDate();
  const days = Array.from({ length: dayCount }, (_, index) => {
    const day = index + 1;
    return { date: `${month}-${String(day).padStart(2, '0')}`, day, records: [] };
  });
  const outsideMonth = [];
  const { unscheduled, invalid } = readSpans(arrange(records, ordered), dates, (record, start, end) => {
    if (end < days[0].date || start > days[dayCount - 1].date) outsideMonth.push(publicRecord(record));
    else for (const day of days) if (day.date >= start && day.date <= end) day.records.push(publicRecord(record));
  });
  return { kind: 'calendar', tableId: table.id, dateField: dates.dateField, ...(dates.endField ? { endField: dates.endField } : {}), month, days,
    unscheduled, invalid, outsideMonth };
}

/** Records as spans between two dates, in lanes when a field groups them. A lane keeps the query's order. */
export function projectTimeline({ table, records, view, ordered = false }) {
  plainObject(view, 'view');
  assert(view.kind === 'timeline', 'INVALID_VIEW', 'Expected a timeline view');
  const dates = readDateFields(table, view, 'timeline'), { from, to } = view;
  assert(validDateOnly(from) && validDateOnly(to) && from <= to, 'INVALID_VIEW', 'A timeline needs from and to dates in YYYY-MM-DD, in order');
  const groupField = view.groupFieldId === undefined ? null : fieldFor(table.fields, validateId(view.groupFieldId, 'timeline group field ID'));
  assert(groupField !== undefined, 'INVALID_VIEW', 'Timeline grouping must reference a table field');
  const lanes = new Map(), outsideRange = [];
  const laneFor = value => {
    const key = stableValueKey(value);
    if (!lanes.has(key)) lanes.set(key, { key, value, items: [] });
    return lanes.get(key);
  };
  for (const option of groupField?.options ?? []) laneFor(option);
  const { unscheduled, invalid } = readSpans(arrange(records, ordered), dates, (record, start, end) => {
    if (end < from || start > to) { outsideRange.push({ ...publicRecord(record), start, end }); return; }
    laneFor(groupField ? record.values[groupField.id] ?? null : null)
      .items.push({ ...publicRecord(record), start, end, startsBefore: start < from, endsAfter: end > to });
  });
  // Options keep their own order. Other values follow by value, and blanks come last.
  const options = groupField?.options ?? [], rank = value => options.includes(value) ? options.indexOf(value) : options.length;
  return { kind: 'timeline', tableId: table.id, dateField: dates.dateField, ...(dates.endField ? { endField: dates.endField } : {}),
    ...(groupField ? { groupField } : {}), from, to,
    lanes: [...lanes.values()].sort((left, right) => rank(left.value) - rank(right.value) || compareValues(left.value, right.value)),
    unscheduled, invalid, outsideRange };
}

export function projectView({ table, records, view, ordered, matched }) {
  switch (view?.kind) {
    case 'table': return projectTable({ table, records, view, ordered });
    case 'matrix': return projectMatrix({ table, records, view });
    case 'kanban': return projectKanban({ table, records, view, ordered, matched });
    case 'calendar': return projectCalendar({ table, records, view, ordered });
    case 'timeline': return projectTimeline({ table, records, view, ordered });
    default: assert(false, 'INVALID_VIEW', `Unsupported view kind: ${String(view?.kind)}`);
  }
}
