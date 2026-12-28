import { assert, fail } from './errors.mjs';
import { createRecordRelation } from './record-links.mjs';
import { plainObject, validDateOnly } from './schema.mjs';

export const RELATIONAL_TABLE_LIMITS = Object.freeze({ maxColumns: 64, maxRows: 2_000, maxPatternLength: 256, maxPatternInputLength: 4_096 });
export const RELATIONAL_COLUMN_KINDS = Object.freeze(['text', 'number', 'currency', 'percent', 'boolean', 'date', 'select', 'multiSelect', 'relation', 'lookup', 'rollup', 'formula']);
export const FILTER_OPERATORS = Object.freeze(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'isEmpty', 'notEmpty']);
export const CONDITIONAL_TONES = Object.freeze(['positive', 'warning', 'critical', 'accent', 'muted']);
export const ROLLUP_AGGREGATIONS = Object.freeze(['count', 'sum', 'avg', 'min', 'max']);

const COLUMN_KIND_SET = new Set(RELATIONAL_COLUMN_KINDS), FILTER_OPERATOR_SET = new Set(FILTER_OPERATORS);
const TONE_SET = new Set(CONDITIONAL_TONES), ROLLUP_SET = new Set(ROLLUP_AGGREGATIONS), NUMERIC_KINDS = new Set(['number', 'currency', 'percent', 'rollup']);
const OK_RESULT = Object.freeze({ ok: true, code: 'OK', message: '' }), hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
const isFiniteNum = v => typeof v === 'number' && Number.isFinite(v);
const isRelationRef = v => v !== null && typeof v === 'object' && !Array.isArray(v) && Array.isArray(v.targetIds);
const cellList = v => Array.isArray(v) ? v : isRelationRef(v) ? v.targetIds : null;
const invalidResult = (code, message) => Object.freeze({ ok: false, code, message });
const isCellEmpty = v => v === null || v === undefined || v === '' || (Array.isArray(v) ? v.length === 0 : isRelationRef(v) ? v.targetIds.length === 0 : false);

function requireText(value, label, code = 'INVALID_SCHEMA') {
  assert(typeof value === 'string' && value.trim().length > 0 && !/[\uD800-\uDFFF]/u.test(value), code, `${label} must be a non-empty string`);
  return value;
}
function normalizePk(value, primaryKey) {
  if (typeof value === 'string') return requireText(value, `Row primary key "${primaryKey}"`, 'INVALID_PRIMARY_KEY');
  if (isFiniteNum(value)) return value;
  fail('INVALID_PRIMARY_KEY', `Row primary key "${primaryKey}" must be a non-empty string or finite number`);
}

function freezeCellValue(value, kind) {
  if (value === undefined || value === null) return null;
  if (kind === 'relation') {
    if (isRelationRef(value)) {
      const targetTableId = value.targetTableId !== undefined ? requireText(value.targetTableId, 'targetTableId', 'INVALID_RECORD') : undefined;
      const targetIds = Object.freeze(value.targetIds.map(id => String(normalizePk(id, 'targetIds'))));
      return Object.freeze(targetTableId ? { targetTableId, targetIds } : { targetIds });
    }
    if (Array.isArray(value)) return Object.freeze(value.map(id => String(normalizePk(id, 'targetIds'))));
    if (typeof value === 'string' || isFiniteNum(value)) return Object.freeze([String(value)]);
    fail('INVALID_RECORD', 'Relation cell must be { targetTableId, targetIds } or an array of target IDs');
  }
  if (Array.isArray(value)) return Object.freeze(value.map(item => item && typeof item === 'object' ? Object.freeze({ ...item }) : item));
  if (typeof value === 'object') { plainObject(value, 'cell value'); return Object.freeze({ ...value }); }
  return value;
}

function normalizeColumn(raw) {
  plainObject(raw, 'column');
  const id = requireText(raw.id, 'column id');
  if (raw.name !== undefined) requireText(raw.name, `column "${id}" name`);
  const name = (raw.name !== undefined ? raw.name : requireText(raw.label ?? id, `column "${id}" name`)).trim(), kind = raw.kind ?? raw.type;
  assert(COLUMN_KIND_SET.has(kind), 'INVALID_SCHEMA', `Unsupported column kind "${String(kind)}" on column "${id}"`);
  const col = { id, name, kind };
  if (raw.options !== undefined) {
    assert(Array.isArray(raw.options) && raw.options.length <= 128, 'INVALID_SCHEMA', `Invalid options on column "${id}"`);
    const options = raw.options.map(opt => requireText(opt, `column "${id}" option`));
    assert(new Set(options).size === options.length, 'INVALID_SCHEMA', `Duplicate option on column "${id}"`);
    col.options = Object.freeze(options);
  }
  if (raw.currency !== undefined) col.currency = requireText(raw.currency, `column "${id}" currency`);
  if (raw.decimals !== undefined) {
    assert(Number.isSafeInteger(raw.decimals) && raw.decimals >= 0 && raw.decimals <= 12, 'INVALID_SCHEMA', 'Invalid decimals');
    col.decimals = raw.decimals;
  }
  if (raw.targetTableId !== undefined) col.targetTableId = requireText(raw.targetTableId, 'targetTableId');
  const relCol = raw.relationColumnId ?? raw.relationFieldId ?? raw.sourceColumnId;
  if (relCol !== undefined) col.relationColumnId = requireText(relCol, 'relationColumnId');
  const targetCol = raw.targetColumnId ?? raw.targetFieldId ?? raw.fieldId;
  if (targetCol !== undefined) col.targetColumnId = requireText(targetCol, 'targetColumnId');
  if (kind === 'rollup') {
    const agg = raw.aggregation ?? raw.aggregate ?? raw.op ?? 'count';
    assert(ROLLUP_SET.has(agg), 'INVALID_SCHEMA', `Unsupported rollup aggregation "${String(agg)}"`);
    col.aggregation = agg;
  }
  if (raw.formula !== undefined) {
    assert(typeof raw.formula === 'string' || typeof raw.formula === 'function', 'INVALID_SCHEMA', 'Invalid formula');
    col.formula = raw.formula;
  }
  return Object.freeze(col);
}
function evalSafeArithmetic(expr, row) {
  const src = (expr.startsWith('=') ? expr.slice(1) : expr).trim(), tokens = [];
  let lastIndex = 0;
  for (const m of src.matchAll(/\{([^}]+)\}|(\d+(?:\.\d+)?)|([A-Za-z_][A-Za-z0-9_:-]*)|([+\-*/()])|\s+/gu)) {
    if (m.index !== lastIndex) return null;
    lastIndex = m.index + m[0].length;
    if (m[1]) tokens.push({ id: m[1].trim() }); else if (m[2]) tokens.push(Number(m[2]));
    else if (m[3]) tokens.push({ id: m[3] }); else if (m[4]) tokens.push(m[4]);
  }
  if (lastIndex !== src.length || !tokens.length) return null;
  let pos = 0;
  const parseFactor = () => {
    const tok = tokens[pos++];
    if (tok === '+') return parseFactor();
    if (tok === '-') { const v = parseFactor(); return v === null ? null : -v; }
    if (tok === '(') { const v = parseExpr(); return tokens[pos++] === ')' ? v : null; }
    return typeof tok === 'number' ? tok : (tok && typeof tok === 'object' ? (isFiniteNum(row[tok.id]) ? row[tok.id] : 0) : null);
  };
  const parseTerm = () => {
    let left = parseFactor();
    while (tokens[pos] === '*' || tokens[pos] === '/') {
      const op = tokens[pos++], right = parseFactor();
      left = left === null || right === null || (op === '/' && right === 0) ? null : (op === '*' ? left * right : left / right);
    }
    return left;
  };
  function parseExpr() {
    let left = parseTerm();
    while (tokens[pos] === '+' || tokens[pos] === '-') {
      const op = tokens[pos++], right = parseTerm();
      left = left === null || right === null ? null : (op === '+' ? left + right : left - right);
    }
    return left;
  }
  const out = parseExpr();
  return pos === tokens.length && isFiniteNum(out) ? out : null;
}
export function defineRelationalTable({ id, name, primaryKey = 'id', columns, rows = [] } = {}) {
  const tableId = requireText(id, 'table id'), tableName = requireText(name, 'table name').trim(), pkField = requireText(primaryKey, 'primaryKey');
  assert(Array.isArray(columns) && columns.length > 0 && columns.length <= RELATIONAL_TABLE_LIMITS.maxColumns, 'LIMIT_EXCEEDED', 'Invalid column count');
  assert(Array.isArray(rows) && rows.length <= RELATIONAL_TABLE_LIMITS.maxRows, 'LIMIT_EXCEEDED', 'Row limit exceeded');
  const normalizedColumns = [], columnIds = new Set(), seenPks = new Set(), normalizedRows = [];
  for (const rawCol of columns) {
    const col = normalizeColumn(rawCol);
    assert(!columnIds.has(col.id), 'DUPLICATE_COLUMN', `Duplicate column ID "${col.id}"`);
    columnIds.add(col.id); normalizedColumns.push(col);
  }
  for (const rawRow of rows) {
    plainObject(rawRow, 'row');
    const nested = !columnIds.has('values') && rawRow.values && typeof rawRow.values === 'object' && !Array.isArray(rawRow.values) ? rawRow.values : null;
    const pkValue = normalizePk(hasOwn(rawRow, pkField) ? rawRow[pkField] : nested?.[pkField], pkField), pkKey = String(pkValue);
    assert(!seenPks.has(pkKey), 'DUPLICATE_PRIMARY_KEY', `Duplicate primary key "${pkKey}"`);
    seenPks.add(pkKey);
    const nextRow = { [pkField]: pkValue };
    for (const col of normalizedColumns) {
      if (col.id === pkField && !hasOwn(rawRow, col.id) && !(nested && hasOwn(nested, col.id))) { nextRow[col.id] = pkValue; continue; }
      const rawCell = hasOwn(rawRow, col.id) ? rawRow[col.id] : nested && hasOwn(nested, col.id) ? nested[col.id] : undefined;
      const val = rawCell === undefined && col.kind === 'formula' && col.formula !== undefined
        ? (typeof col.formula === 'function' ? col.formula(nextRow) : evalSafeArithmetic(col.formula, nextRow)) : rawCell;
      nextRow[col.id] = freezeCellValue(val, col.kind);
    }
    normalizedRows.push(Object.freeze(nextRow));
  }
  return Object.freeze({ id: tableId, name: tableName, primaryKey: pkField, columns: Object.freeze(normalizedColumns), rows: Object.freeze(normalizedRows) });
}

function matchesPredicate(row, predicate, columnMap, primaryKey) {
  plainObject(predicate, 'filter predicate');
  const columnId = requireText(predicate.columnId ?? predicate.fieldId, 'filter columnId', 'INVALID_QUERY');
  assert(columnMap.has(columnId) || columnId === primaryKey, 'INVALID_QUERY', `Unknown filter column "${columnId}"`);
  const op = predicate.operator ?? predicate.op;
  assert(FILTER_OPERATOR_SET.has(op), 'INVALID_QUERY', `Unsupported filter operator "${String(op)}"`);
  const actual = row[columnId], expected = predicate.value;
  if (op === 'isEmpty') return isCellEmpty(actual);
  if (op === 'notEmpty') return !isCellEmpty(actual);
  if (op === 'eq' || op === 'neq') {
    const eq = Array.isArray(actual) && Array.isArray(expected) ? actual.length === expected.length && actual.every((v, i) => v === expected[i]) : actual === expected;
    return op === 'eq' ? eq : !eq;
  }
  if (op === 'gt' || op === 'gte' || op === 'lt' || op === 'lte') {
    if (isCellEmpty(actual) || expected === null || expected === undefined || expected === '') return false;
    const num = typeof actual === 'number' && typeof expected === 'number';
    if (num && (!Number.isFinite(actual) || !Number.isFinite(expected))) return false;
    const l = num ? actual : String(actual), r = num ? expected : String(expected);
    return op === 'gt' ? l > r : op === 'gte' ? l >= r : op === 'lt' ? l < r : l <= r;
  }
  if (op === 'contains' || op === 'notContains') {
    const needle = String(expected ?? ''), lower = needle.toLowerCase(), list = cellList(actual);
    const found = list
      ? list.some(v => v === expected || (predicate.matchCase ? String(v) === needle : String(v).toLowerCase() === lower))
      : (!isCellEmpty(actual) && (predicate.matchCase ? String(actual).includes(needle) : String(actual).toLowerCase().includes(lower)));
    return op === 'contains' ? found : !found;
  }
  assert(Array.isArray(expected), 'INVALID_QUERY', 'Filter operator "in" requires an array value');
  if (isCellEmpty(actual)) return expected.includes(null);
  const list = cellList(actual);
  return list ? list.some(v => expected.includes(v)) : expected.includes(actual);
}

function compareTypedValues(left, right, kind, direction) {
  const lNull = left === null || left === undefined || Number.isNaN(left), rNull = right === null || right === undefined || Number.isNaN(right);
  if (lNull || rNull) return lNull && rNull ? 0 : lNull ? 1 : -1;
  let cmp = 0;
  if (NUMERIC_KINDS.has(kind) || (typeof left === 'number' && typeof right === 'number')) {
    const a = Number(left), b = Number(right); cmp = a < b ? -1 : a > b ? 1 : 0;
  } else if (kind === 'boolean' || (typeof left === 'boolean' && typeof right === 'boolean')) cmp = Number(Boolean(left)) - Number(Boolean(right));
  else {
    const a = cellList(left)?.join('\0') ?? String(left), b = cellList(right)?.join('\0') ?? String(right);
    cmp = a < b ? -1 : a > b ? 1 : 0;
  }
  return direction === 'desc' ? -cmp : cmp;
}
function computeGroupAggregates(groupRows, columns) {
  const aggregates = {};
  for (const col of columns) {
    if (!NUMERIC_KINDS.has(col.kind) && !(col.kind === 'formula' && groupRows.some(r => isFiniteNum(r[col.id])))) continue;
    let sum = 0, min = Infinity, max = -Infinity, count = 0;
    for (const row of groupRows) {
      const val = row[col.id];
      if (!isFiniteNum(val)) continue;
      sum += val; count += 1; if (val < min) min = val; if (val > max) max = val;
    }
    aggregates[col.id] = Object.freeze({ sum, avg: count ? sum / count : null, min: count ? min : null, max: count ? max : null, count });
  }
  return Object.freeze(aggregates);
}

/** Collect rows by one column's value, in the order each value first appears. */
function bucketRows(rows, columnId) {
  const buckets = new Map();
  for (const row of rows) {
    const rawVal = row[columnId], list = cellList(rawVal), key = list ? list.join(', ') : (rawVal === undefined || rawVal === '' ? null : rawVal);
    const mapKey = key === null ? 'null:' : `${typeof key}:${String(key)}`;
    if (!buckets.has(mapKey)) buckets.set(mapKey, { key, rows: [] });
    buckets.get(mapKey).rows.push(row);
  }
  return buckets;
}

/**
 * Filter, search, sort and group a table. `splitBy` adds a cross-tab: every group and the result itself carry one entry per
 * value of that column, in the same order, so a host can lay out groups as rows and splits as columns with totals.
 */
export function queryRelationalTable(table, { filters = [], sorts = [], groupBy = null, splitBy = null, search = '' } = {}) {
  plainObject(table, 'table');
  assert(Array.isArray(table.columns) && Array.isArray(table.rows), 'INVALID_SCHEMA', 'Expected a relational table');
  assert(Array.isArray(filters) && Array.isArray(sorts) && typeof search === 'string', 'INVALID_QUERY', 'Invalid query parameters');
  const columnMap = new Map(table.columns.map(col => [col.id, col]));
  const normalizedSorts = sorts.map(item => {
    plainObject(item, 'sort key');
    const columnId = requireText(item.columnId ?? item.fieldId, 'sort columnId', 'INVALID_QUERY'), direction = item.direction ?? 'asc';
    assert(columnMap.has(columnId) || columnId === table.primaryKey, 'INVALID_QUERY', `Unknown sort column "${columnId}"`);
    assert(direction === 'asc' || direction === 'desc', 'INVALID_QUERY', 'Sort direction must be "asc" or "desc"');
    return { columnId, direction, kind: columnMap.get(columnId)?.kind ?? 'text' };
  });
  if (groupBy !== null && groupBy !== undefined && groupBy !== '') {
    requireText(groupBy, 'groupBy', 'INVALID_QUERY');
    assert(columnMap.has(groupBy) || groupBy === table.primaryKey, 'INVALID_QUERY', `Unknown groupBy column "${groupBy}"`);
  }
  if (splitBy !== null && splitBy !== undefined && splitBy !== '') {
    requireText(splitBy, 'splitBy', 'INVALID_QUERY');
    assert(groupBy && splitBy !== groupBy && (columnMap.has(splitBy) || splitBy === table.primaryKey), 'INVALID_QUERY', 'splitBy needs a groupBy and a different known column');
  }
  const needle = search.trim().toLowerCase();
  const matched = table.rows.filter(row => {
    if (!filters.every(pred => matchesPredicate(row, pred, columnMap, table.primaryKey))) return false;
    if (!needle || String(row[table.primaryKey] ?? '').toLowerCase().includes(needle)) return true;
    return table.columns.some(c => row[c.id] !== null && row[c.id] !== undefined && (cellList(row[c.id])?.join(' ') ?? String(row[c.id])).toLowerCase().includes(needle));
  });
  const indexed = matched.map((row, idx) => ({ row, idx }));
  if (normalizedSorts.length) {
    indexed.sort((a, b) => {
      for (const s of normalizedSorts) {
        const cmp = compareTypedValues(a.row[s.columnId], b.row[s.columnId], s.kind, s.direction);
        if (cmp !== 0) return cmp;
      }
      return a.idx - b.idx;
    });
  }
  const orderedRows = Object.freeze(indexed.map(e => e.row));
  if (groupBy === null || groupBy === undefined || groupBy === '') return Object.freeze({ rows: orderedRows, groups: Object.freeze([]) });
  const summarize = (key, rows) => ({ key, count: rows.length, rows: Object.freeze(rows), aggregates: computeGroupAggregates(rows, table.columns) });
  const splitKeys = splitBy ? bucketRows(orderedRows, splitBy) : null;
  assert(!splitKeys || splitKeys.size <= RELATIONAL_TABLE_LIMITS.maxColumns, 'LIMIT_EXCEEDED', `splitBy supports up to ${RELATIONAL_TABLE_LIMITS.maxColumns} different values`);
  const split = rows => {
    const own = bucketRows(rows, splitBy);
    return Object.freeze([...splitKeys].map(([mapKey, { key }]) => Object.freeze(summarize(key, own.get(mapKey)?.rows ?? []))));
  };
  const groups = Object.freeze([...bucketRows(orderedRows, groupBy).values()].map(({ key, rows }) => Object.freeze({ ...summarize(key, rows), ...(splitKeys ? { splits: split(rows) } : {}) })));
  return Object.freeze({ rows: orderedRows, groups, ...(splitKeys ? { splits: split(orderedRows), totals: computeGroupAggregates(orderedRows, table.columns) } : {}) });
}

function assertSafeBoundedPattern(source, flags = '') {
  assert(typeof source === 'string' && source.length > 0 && source.length <= RELATIONAL_TABLE_LIMITS.maxPatternLength, 'INVALID_RULE', 'Invalid pattern length');
  assert(typeof flags === 'string' && /^[iu]*$/u.test(flags), 'INVALID_RULE', 'Pattern flags may only use "i" and "u"');
  const stack = [];
  let inClass = false;
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '\\') { assert(!/^[1-9k]/u.test(source[i + 1] ?? ''), 'UNSAFE_PATTERN', 'Backreferences are not permitted'); i += 1; continue; }
    if (ch === '[' || (ch === ']' && inClass)) { inClass = ch === '['; continue; }
    if (inClass) continue;
    if (ch === '(') stack.push(false);
    else if (ch === ')') {
      const inner = stack.pop() ?? false, repeated = '+*{'.includes(source[i + 1] ?? 'x');
      assert(!(inner && repeated), 'UNSAFE_PATTERN', 'Nested quantifiers are not permitted');
      if ((inner || repeated) && stack.length) stack[stack.length - 1] = true;
    } else if ('+*{'.includes(ch) && stack.length) stack[stack.length - 1] = true;
  }
  assert(!/\.\*(?:[^?]|$).*\.\*/u.test(source), 'UNSAFE_PATTERN', 'Unbounded repeated wildcards are not permitted');
  try { return new RegExp(source, flags); } catch { fail('INVALID_RULE', 'Invalid regular expression pattern'); }
}
function expandValidationRules(rule) {
  if (Array.isArray(rule)) return rule.flatMap(expandValidationRules);
  plainObject(rule, 'validation rule');
  const kind = rule.kind ?? rule.type;
  if (kind !== undefined) return kind !== 'required' && rule.required === true ? [{ kind: 'required', message: rule.requiredMessage }, { ...rule, kind }] : [{ ...rule, kind }];
  const out = [];
  if (rule.required === true) out.push({ kind: 'required', message: rule.message });
  if (rule.oneOf !== undefined) out.push(Array.isArray(rule.oneOf) ? { kind: 'oneOf', options: rule.oneOf, message: rule.message } : { ...rule.oneOf, kind: 'oneOf' });
  if (rule.numberRange !== undefined) out.push({ ...rule.numberRange, kind: 'numberRange' });
  if (rule.dateRange !== undefined) out.push({ ...rule.dateRange, kind: 'dateRange' });
  if (rule.textLength !== undefined) out.push({ ...rule.textLength, kind: 'textLength' });
  if (rule.pattern !== undefined) out.push(typeof rule.pattern === 'string' || rule.pattern instanceof RegExp ? { kind: 'pattern', pattern: rule.pattern, flags: rule.flags, message: rule.message } : { ...rule.pattern, kind: 'pattern' });
  assert(out.length > 0, 'INVALID_RULE', 'Unsupported validation rule');
  return out;
}

function evaluateSingleRule(value, rule) {
  if (rule.kind === 'required') {
    return rule.required === false || (!isCellEmpty(value) && !(typeof value === 'string' && !value.trim().length))
      ? OK_RESULT : invalidResult('REQUIRED', rule.message ?? 'Value is required.');
  }
  if (rule.kind === 'oneOf') {
    const options = rule.options ?? rule.values;
    assert(Array.isArray(options) && options.length > 0, 'INVALID_RULE', 'oneOf rule requires a non-empty options list');
    if (value === null || value === undefined) return OK_RESULT;
    return (Array.isArray(value) ? value.every(v => options.includes(v)) : options.includes(value))
      ? OK_RESULT : invalidResult('INVALID_OPTION', rule.message ?? `Value must be one of: ${options.join(', ')}.`);
  }
  if (rule.kind === 'numberRange') {
    const { min, max, integerOnly = false } = rule;
    assert((min === undefined || isFiniteNum(min)) && (max === undefined || isFiniteNum(max)) && (min === undefined || max === undefined || min <= max), 'INVALID_RULE', 'Invalid numberRange bounds');
    if (value === null || value === undefined) return OK_RESULT;
    if (!isFiniteNum(value)) return invalidResult('INVALID_NUMBER', rule.message ?? 'Value must be a finite number.');
    if (integerOnly && !Number.isInteger(value)) return invalidResult('NOT_INTEGER', rule.message ?? 'Value must be an integer.');
    return (min !== undefined && value < min) || (max !== undefined && value > max) ? invalidResult('NUMBER_OUT_OF_RANGE', rule.message ?? 'Number is out of range.') : OK_RESULT;
  }
  if (rule.kind === 'dateRange') {
    const minDate = rule.minDate ?? rule.min, maxDate = rule.maxDate ?? rule.max;
    assert((minDate === undefined || validDateOnly(minDate)) && (maxDate === undefined || validDateOnly(maxDate)) && (minDate === undefined || maxDate === undefined || minDate <= maxDate), 'INVALID_RULE', 'Invalid dateRange bounds');
    if (value === null || value === undefined) return OK_RESULT;
    if (!validDateOnly(value)) return invalidResult('INVALID_DATE', rule.message ?? 'Value must be a valid YYYY-MM-DD date.');
    return (minDate !== undefined && value < minDate) || (maxDate !== undefined && value > maxDate) ? invalidResult('DATE_OUT_OF_RANGE', rule.message ?? 'Date is out of range.') : OK_RESULT;
  }
  if (rule.kind === 'textLength') {
    const minLength = rule.minLength ?? rule.min, maxLength = rule.maxLength ?? rule.max;
    assert((minLength === undefined || (Number.isSafeInteger(minLength) && minLength >= 0)) && (maxLength === undefined || (Number.isSafeInteger(maxLength) && maxLength >= 0)) && (minLength === undefined || maxLength === undefined || minLength <= maxLength), 'INVALID_RULE', 'Invalid textLength bounds');
    if (value === null || value === undefined) return OK_RESULT;
    if (typeof value !== 'string') return invalidResult('INVALID_TEXT', rule.message ?? 'Value must be text.');
    return (minLength !== undefined && value.length < minLength) || (maxLength !== undefined && value.length > maxLength) ? invalidResult('TEXT_LENGTH_OUT_OF_RANGE', rule.message ?? 'Text length is out of range.') : OK_RESULT;
  }
  if (rule.kind === 'pattern') {
    const source = rule.pattern instanceof RegExp ? rule.pattern.source : rule.pattern;
    const regex = assertSafeBoundedPattern(source, rule.pattern instanceof RegExp ? rule.pattern.flags.replace(/[gy]/gu, '') : (rule.flags ?? ''));
    if (value === null || value === undefined) return OK_RESULT;
    if (typeof value !== 'string') return invalidResult('INVALID_TEXT', rule.message ?? 'Value must be text.');
    if (value.length > RELATIONAL_TABLE_LIMITS.maxPatternInputLength) return invalidResult('PATTERN_INPUT_TOO_LONG', rule.message ?? 'Text exceeds bounded pattern input limit.');
    return regex.test(value) ? OK_RESULT : invalidResult('PATTERN_MISMATCH', rule.message ?? 'Value does not match required pattern.');
  }
  fail('INVALID_RULE', `Unsupported validation rule kind "${String(rule.kind)}"`);
}

export function validateTableValue(value, rule) {
  for (const atomic of expandValidationRules(rule)) {
    const res = evaluateSingleRule(value, atomic);
    if (!res.ok) return res;
  }
  return OK_RESULT;
}
export function collectTableValidationErrors(table, rulesByColumn = {}) {
  plainObject(table, 'table'); plainObject(rulesByColumn, 'rulesByColumn');
  const columnMap = new Map(table.columns.map(col => [col.id, col])), expandedByCol = new Map(), errors = [];
  for (const [columnId, rawRule] of Object.entries(rulesByColumn)) {
    assert(columnMap.has(columnId) || columnId === table.primaryKey, 'INVALID_RULE', `Unknown validation column "${columnId}"`);
    expandedByCol.set(columnId, expandValidationRules(rawRule));
  }
  for (const row of table.rows) {
    const rowId = String(row[table.primaryKey]);
    for (const [columnId, atomicRules] of expandedByCol.entries()) {
      for (const atomic of atomicRules) {
        const res = evaluateSingleRule(row[columnId] ?? null, atomic);
        if (!res.ok) {
          errors.push(Object.freeze({ rowId, columnId, code: res.code, message: res.message }));
          if (res.code === 'REQUIRED') break;
        }
      }
    }
  }
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function evaluateConditionalFormatting(table, rules = []) {
  plainObject(table, 'table');
  assert(Array.isArray(rules), 'INVALID_RULE', 'Conditional formatting rules must be an array');
  const columnMap = new Map(table.columns.map(col => [col.id, col])), allColumnIds = table.columns.map(col => col.id), formatMap = new Map();
  const applyFormat = (rowId, targetCols, patch) => {
    for (const colId of targetCols) {
      const key = `${rowId}:${colId}`, prev = formatMap.get(key);
      formatMap.set(key, Object.freeze({
        tone: patch.tone,
        ...(prev?.bold !== undefined ? { bold: prev.bold } : {}), ...(patch.bold !== undefined ? { bold: patch.bold } : {}),
        ...(prev?.barRatio !== undefined ? { barRatio: prev.barRatio } : {}), ...(patch.barRatio !== undefined ? { barRatio: patch.barRatio } : {}),
      }));
    }
  };
  for (const rule of rules) {
    plainObject(rule, 'conditional formatting rule');
    const kind = rule.kind ?? rule.type ?? rule.operator, columnId = requireText(rule.columnId ?? rule.fieldId, 'rule columnId', 'INVALID_RULE'), tone = rule.tone ?? 'accent';
    assert((columnMap.has(columnId) || columnId === table.primaryKey) && TONE_SET.has(tone) && (rule.bold === undefined || typeof rule.bold === 'boolean'), 'INVALID_RULE', 'Invalid conditional formatting rule');
    const targetCols = (rule.scope === 'row' || rule.applyTo === 'row' || rule.entireRow === true) ? allColumnIds : [rule.targetColumnId ?? columnId];
    for (const colId of targetCols) assert(columnMap.has(colId) || colId === table.primaryKey, 'INVALID_RULE', `Unknown column "${colId}"`);
    const basePatch = rule.bold !== undefined ? { tone, bold: rule.bold } : { tone };
    if (kind === 'topN') {
      const n = rule.n ?? rule.count ?? rule.value ?? 3;
      assert(Number.isSafeInteger(n) && n > 0, 'INVALID_RULE', 'topN requires a positive integer n');
      for (const row of table.rows.filter(r => isFiniteNum(r[columnId])).sort((a, b) => b[columnId] - a[columnId]).slice(0, n)) applyFormat(String(row[table.primaryKey]), targetCols, basePatch);
      continue;
    }
    if (kind === 'dataBar') {
      const numRows = table.rows.filter(r => isFiniteNum(r[columnId]));
      if (!numRows.length) continue;
      const vals = numRows.map(r => r[columnId]), low = rule.min !== undefined ? rule.min : Math.min(0, ...vals), high = rule.max !== undefined ? rule.max : Math.max(0, ...vals), span = high - low;
      for (const row of numRows) applyFormat(String(row[table.primaryKey]), targetCols, { ...basePatch, barRatio: Math.max(0, Math.min(1, span > 0 ? (row[columnId] - low) / span : (row[columnId] > 0 ? 1 : 0))) });
      continue;
    }
    for (const row of table.rows) {
      const actual = row[columnId];
      let matched = false;
      if (kind === 'greaterThan' || kind === 'lessThan') {
        matched = typeof actual === 'number' && typeof rule.value === 'number'
          ? (kind === 'greaterThan' ? actual > rule.value : actual < rule.value)
          : (!isCellEmpty(actual) && (kind === 'greaterThan' ? String(actual) > String(rule.value) : String(actual) < String(rule.value)));
      } else if (kind === 'between') {
        const min = rule.min ?? rule.values?.[0], max = rule.max ?? rule.values?.[1];
        assert(min !== undefined && max !== undefined && min <= max, 'INVALID_RULE', 'between rule requires min <= max');
        matched = typeof actual === 'number' && typeof min === 'number' && typeof max === 'number'
          ? actual >= min && actual <= max : (!isCellEmpty(actual) && String(actual) >= String(min) && String(actual) <= String(max));
      } else if (kind === 'equals') matched = actual === rule.value;
      else if (kind === 'containsText') {
        const needle = String(rule.value ?? rule.text ?? '');
        assert(needle.length > 0, 'INVALID_RULE', 'containsText requires non-empty text');
        const haystack = cellList(actual)?.join(' ') ?? (actual === null || actual === undefined ? '' : String(actual));
        matched = rule.matchCase ? haystack.includes(needle) : haystack.toLowerCase().includes(needle.toLowerCase());
      } else fail('INVALID_RULE', `Unsupported conditional formatting rule "${String(kind)}"`);
      if (matched) applyFormat(String(row[table.primaryKey]), targetCols, basePatch);
    }
  }
  return formatMap;
}

function extractRelationDescriptor(cellValue, relCol) {
  if (isRelationRef(cellValue)) {
    const targetTableId = cellValue.targetTableId ?? relCol.targetTableId;
    assert(targetTableId, 'INVALID_SCHEMA', `Relation column "${relCol.id}" requires targetTableId`);
    return { targetTableId, targetIds: cellValue.targetIds };
  }
  if (Array.isArray(cellValue)) {
    assert(relCol.targetTableId, 'INVALID_SCHEMA', `Relation column "${relCol.id}" requires targetTableId`);
    return { targetTableId: relCol.targetTableId, targetIds: cellValue };
  }
  if (cellValue === null || cellValue === undefined) return relCol.targetTableId ? { targetTableId: relCol.targetTableId, targetIds: [] } : null;
  fail('INVALID_RECORD', `Invalid relation value on column "${relCol.id}"`);
}
function computeRollupValue(linkedRows, targetColumnId, aggregation) {
  if (aggregation === 'count') return targetColumnId ? linkedRows.filter(r => !isCellEmpty(r[targetColumnId])).length : linkedRows.length;
  assert(targetColumnId, 'INVALID_SCHEMA', `Rollup "${aggregation}" requires targetColumnId`);
  const values = linkedRows.map(r => r[targetColumnId]).filter(v => v !== null && v !== undefined && v !== '');
  if (!values.length) return aggregation === 'sum' ? 0 : null;
  const nums = values.filter(isFiniteNum);
  if (aggregation === 'sum') return nums.reduce((acc, n) => acc + n, 0);
  if (aggregation === 'avg') return nums.length ? nums.reduce((acc, n) => acc + n, 0) / nums.length : null;
  if (nums.length === values.length) return aggregation === 'min' ? Math.min(...nums) : Math.max(...nums);
  const sorted = values.map(String).sort();
  return aggregation === 'min' ? sorted[0] : sorted[sorted.length - 1];
}
export function resolveRelationalLookups(tables) {
  const isArray = Array.isArray(tables), isMap = tables instanceof Map;
  if (!isArray && !isMap) plainObject(tables, 'tables');
  const inputList = isArray ? tables : isMap ? [...tables.values()] : Object.values(tables), byId = new Map();
  for (const table of inputList) {
    plainObject(table, 'table');
    assert(!byId.has(table.id), 'DUPLICATE_TABLE', `Duplicate table ID "${table.id}"`);
    byId.set(table.id, table);
  }
  const passes = inputList.some(t => t.columns.some(c => c.kind === 'lookup' || c.kind === 'rollup')) ? 2 : 1;
  for (let pass = 0; pass < passes; pass += 1) {
    const rowMaps = new Map([...byId.entries()].map(([id, t]) => [id, new Map(t.rows.map(r => [String(r[t.primaryKey]), r]))]));
    for (const table of inputList) {
      const current = byId.get(table.id), colById = new Map(current.columns.map(c => [c.id, c]));
      const derivedCols = current.columns.filter(c => c.kind === 'lookup' || c.kind === 'rollup');
      const relationCols = current.columns.filter(c => c.kind === 'relation');
      if (!relationCols.length && !derivedCols.length) continue;
      const relationIndices = new Map(), sourceIds = current.rows.map(r => String(r[current.primaryKey]));
      for (const relCol of relationCols) {
        const linksByTarget = new Map(relCol.targetTableId ? [[relCol.targetTableId, []]] : []);
        for (const row of current.rows) {
          const source = String(row[current.primaryKey]), desc = extractRelationDescriptor(row[relCol.id], relCol);
          if (!desc) continue;
          if (!linksByTarget.has(desc.targetTableId)) linksByTarget.set(desc.targetTableId, []);
          for (const target of desc.targetIds) linksByTarget.get(desc.targetTableId).push({ source, target: String(target) });
        }
        const perTarget = new Map();
        for (const [targetTableId, links] of linksByTarget.entries()) {
          const targetTable = byId.get(targetTableId);
          assert(targetTable, 'INVALID_SCHEMA', `Unknown target table "${targetTableId}" referenced by "${relCol.id}"`);
          perTarget.set(targetTableId, createRecordRelation({ sources: sourceIds, targets: targetTable.rows.map(r => String(r[targetTable.primaryKey])), links }));
        }
        relationIndices.set(relCol.id, perTarget);
      }
      if (!derivedCols.length) continue;
      const nextRows = current.rows.map(row => {
        const sourceId = String(row[current.primaryKey]), updated = { ...row };
        for (const col of derivedCols) {
          const relCol = colById.get(col.relationColumnId);
          assert(relCol?.kind === 'relation', 'INVALID_SCHEMA', `Column "${col.id}" must reference a relation column`);
          const desc = extractRelationDescriptor(row[relCol.id], relCol);
          const relation = desc ? relationIndices.get(relCol.id)?.get(desc.targetTableId) : null;
          const targetRowMap = desc ? rowMaps.get(desc.targetTableId) : null;
          const linkedRows = relation ? relation.from(sourceId).map(edge => targetRowMap.get(edge.target)) : [];
          if (col.kind === 'lookup') {
            assert(col.targetColumnId, 'INVALID_SCHEMA', `Lookup column "${col.id}" requires targetColumnId`);
            updated[col.id] = Object.freeze(linkedRows.map(r => r[col.targetColumnId] ?? null));
          } else updated[col.id] = computeRollupValue(linkedRows, col.targetColumnId, col.aggregation ?? 'count');
        }
        return Object.freeze(updated);
      });
      byId.set(current.id, defineRelationalTable({ id: current.id, name: current.name, primaryKey: current.primaryKey, columns: current.columns, rows: nextRows }));
    }
  }
  if (isArray) return Object.freeze(inputList.map(t => byId.get(t.id)));
  if (isMap) return new Map([...tables.keys()].map(key => [key, byId.get(tables.get(key).id)]));
  return Object.freeze(Object.fromEntries(Object.entries(tables).map(([key, t]) => [key, byId.get(t.id)])));
}

function inferWorksheetColumnKind(values) {
  const nonEmpty = values.filter(v => v !== null && v !== undefined && v !== '');
  if (!nonEmpty.length) return 'text';
  if (nonEmpty.every(isFiniteNum)) return 'number';
  if (nonEmpty.every(v => typeof v === 'boolean')) return 'boolean';
  if (nonEmpty.every(v => validDateOnly(v))) return 'date';
  return nonEmpty.every(Array.isArray) ? 'multiSelect' : nonEmpty.every(isRelationRef) ? 'relation' : 'text';
}
export function tableFromWorksheetRange({ id, name, headers, matrix, primaryKey } = {}) {
  const tableId = requireText(id, 'id'), tableName = name !== undefined ? requireText(name, 'name').trim() : tableId;
  assert(Array.isArray(matrix), 'INVALID_SCHEMA', 'matrix must be a 2D array');
  const headerRow = headers ?? matrix[0], dataRows = headers !== undefined ? matrix : matrix.slice(1);
  assert(Array.isArray(headerRow) && headerRow.length > 0 && headerRow.length <= RELATIONAL_TABLE_LIMITS.maxColumns, 'LIMIT_EXCEEDED', 'Invalid header count');
  const usedIds = new Set();
  const columns = headerRow.map((rawHeader, colIdx) => {
    const colName = String(rawHeader ?? '').trim() || `Column ${colIdx + 1}`;
    const base = colName.replace(/[^A-Za-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '').toLowerCase() || `column_${colIdx + 1}`;
    let colId = base, suffix = 2;
    while (usedIds.has(colId)) colId = `${base}_${suffix++}`;
    usedIds.add(colId);
    const colValues = dataRows.map(row => { assert(Array.isArray(row), 'INVALID_SCHEMA', 'Each matrix row must be an array'); return colIdx < row.length ? row[colIdx] : null; });
    return { id: colId, name: colName, kind: inferWorksheetColumnKind(colValues) };
  });
  const candidatePk = primaryKey ?? (columns.find(col => col.id === 'id')?.id ?? null);
  let resolvedPk = candidatePk ?? '__row_id';
  if (candidatePk) {
    const colIdx = columns.findIndex(col => col.id === candidatePk);
    if (colIdx >= 0) {
      const seen = new Set();
      const validUnique = dataRows.every(row => {
        const val = row[colIdx];
        if ((typeof val !== 'string' || !val.trim().length) && !isFiniteNum(val)) return false;
        const key = String(val);
        if (seen.has(key)) return false;
        seen.add(key); return true;
      });
      if (!validUnique && primaryKey === undefined) resolvedPk = '__row_id';
    }
  }
  while (usedIds.has(resolvedPk) && resolvedPk === '__row_id') resolvedPk = `${resolvedPk}_pk`;
  const hasPkCol = columns.some(col => col.id === resolvedPk);
  const rows = dataRows.map((matrixRow, rowIdx) => {
    const record = hasPkCol ? {} : { [resolvedPk]: `row-${rowIdx + 1}` };
    for (let colIdx = 0; colIdx < columns.length; colIdx += 1) record[columns[colIdx].id] = colIdx < matrixRow.length && matrixRow[colIdx] !== undefined ? matrixRow[colIdx] : null;
    return record;
  });
  return defineRelationalTable({ id: tableId, name: tableName, primaryKey: resolvedPk, columns, rows });
}
export function worksheetMatrixFromTable(table, { includeHeaders = true } = {}) {
  plainObject(table, 'table');
  assert(Array.isArray(table.columns) && Array.isArray(table.rows), 'INVALID_SCHEMA', 'Expected a relational table');
  const out = includeHeaders ? [Object.freeze(table.columns.map(col => col.name))] : [];
  for (const row of table.rows) {
    out.push(Object.freeze(table.columns.map(col => {
      const val = row[col.id];
      return val === undefined || val === null ? null : Array.isArray(val) ? Object.freeze([...val]) : typeof val === 'object' ? Object.freeze({ ...val }) : val;
    })));
  }
  return Object.freeze(out);
}
