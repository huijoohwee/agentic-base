/** How values compare and match. Stored records and relational tables share these rules, so one question has one answer. */
export const FILTER_OPERATORS = Object.freeze(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'isEmpty', 'notEmpty']);

const isMissing = value => value === null || value === undefined || Number.isNaN(value);
/** A list cell, or the target IDs of a relation cell. Null for a single value. */
export const cellList = value => Array.isArray(value) ? value
  : value !== null && typeof value === 'object' && Array.isArray(value.targetIds) ? value.targetIds : null;
export const isCellEmpty = value => value === null || value === undefined || value === '' || cellList(value)?.length === 0;

/** Order two values. Empty values come last in both directions, so a sort never opens on blanks. */
export function compareValues(left, right, direction = 'asc', numeric = false) {
  const leftMissing = isMissing(left), rightMissing = isMissing(right);
  if (leftMissing || rightMissing) return leftMissing && rightMissing ? 0 : leftMissing ? 1 : -1;
  const sameKind = typeof left === typeof right && (typeof left === 'number' || typeof left === 'boolean');
  const read = value => numeric || sameKind ? Number(value) : cellList(value)?.join('\0') ?? String(value);
  const a = read(left), b = read(right), order = a < b ? -1 : a > b ? 1 : 0;
  return direction === 'desc' ? -order : order;
}

/** Test one value. Text search ignores letter case unless `matchCase` is set. */
export function matchesValue(actual, operator, expected, matchCase = false) {
  if (operator === 'isEmpty') return isCellEmpty(actual);
  if (operator === 'notEmpty') return !isCellEmpty(actual);
  if (operator === 'eq' || operator === 'neq') {
    const equal = Array.isArray(actual) && Array.isArray(expected)
      ? actual.length === expected.length && actual.every((value, index) => value === expected[index]) : actual === expected;
    return equal === (operator === 'eq');
  }
  const list = cellList(actual);
  if (operator === 'contains' || operator === 'notContains') {
    const fold = value => matchCase ? String(value) : String(value).toLowerCase(), needle = fold(expected ?? '');
    const found = list ? list.some(value => value === expected || fold(value) === needle) : !isCellEmpty(actual) && fold(actual).includes(needle);
    return found === (operator === 'contains');
  }
  if (operator === 'in') return isCellEmpty(actual) ? expected.includes(null) : list ? list.some(value => expected.includes(value)) : expected.includes(actual);
  if (isCellEmpty(actual) || isCellEmpty(expected)) return false;
  const numeric = typeof actual === 'number' && typeof expected === 'number';
  if (numeric && (!Number.isFinite(actual) || !Number.isFinite(expected))) return false;
  const left = numeric ? actual : String(actual), right = numeric ? expected : String(expected);
  return operator === 'gt' ? left > right : operator === 'gte' ? left >= right : operator === 'lt' ? left < right : left <= right;
}
