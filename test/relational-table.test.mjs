import test from 'node:test';
import assert from 'node:assert/strict';
import * as rootExports from '../src/index.mjs';
import * as subpathExports from '@agentic-base/views-react/relational-table';
import {
  CONDITIONAL_TONES,
  FILTER_OPERATORS,
  RELATIONAL_COLUMN_KINDS,
  RELATIONAL_TABLE_LIMITS,
  ROLLUP_AGGREGATIONS,
  collectTableValidationErrors,
  defineRelationalTable,
  evaluateConditionalFormatting,
  queryRelationalTable,
  resolveRelationalLookups,
  tableFromWorksheetRange,
  validateTableValue,
  worksheetMatrixFromTable,
} from '../src/relational-table.mjs';

test('package root and ./relational-table subpath re-export identical relational table primitives', () => {
  assert.equal(rootExports.defineRelationalTable, defineRelationalTable);
  assert.equal(subpathExports.defineRelationalTable, defineRelationalTable);
  assert.equal(rootExports.queryRelationalTable, queryRelationalTable);
  assert.equal(subpathExports.queryRelationalTable, queryRelationalTable);
  assert.equal(rootExports.validateTableValue, validateTableValue);
  assert.equal(rootExports.collectTableValidationErrors, collectTableValidationErrors);
  assert.equal(rootExports.evaluateConditionalFormatting, evaluateConditionalFormatting);
  assert.equal(rootExports.resolveRelationalLookups, resolveRelationalLookups);
  assert.equal(rootExports.tableFromWorksheetRange, tableFromWorksheetRange);
  assert.equal(rootExports.worksheetMatrixFromTable, worksheetMatrixFromTable);
  assert.equal(RELATIONAL_COLUMN_KINDS.length, 12);
  assert.equal(FILTER_OPERATORS.length, 11);
  assert.deepEqual(CONDITIONAL_TONES, ['positive', 'warning', 'critical', 'accent', 'muted']);
  assert.deepEqual(ROLLUP_AGGREGATIONS, ['count', 'sum', 'avg', 'min', 'max']);
});

test('defineRelationalTable supports all 12 column kinds, formulas, immutability, uniqueness, and bounded limits', () => {
  const table = defineRelationalTable({
    id: 'invoices',
    name: 'Invoices',
    primaryKey: 'invoiceId',
    columns: [
      { id: 'invoiceId', name: 'Invoice ID', kind: 'text' },
      { id: 'units', name: 'Units', kind: 'number' },
      { id: 'unitPrice', name: 'Unit Price', kind: 'currency', currency: 'USD', decimals: 2 },
      { id: 'discount', name: 'Discount', kind: 'percent', decimals: 1 },
      { id: 'paid', name: 'Paid', kind: 'boolean' },
      { id: 'issuedOn', name: 'Issued On', kind: 'date' },
      { id: 'tier', name: 'Tier', kind: 'select', options: ['Core', 'Growth', 'Scale'] },
      { id: 'tags', name: 'Tags', kind: 'multiSelect', options: ['annual', 'renewal', 'priority'] },
      { id: 'account', name: 'Account', kind: 'relation', targetTableId: 'accounts' },
      { id: 'accountRegion', name: 'Account Region', kind: 'lookup', relationColumnId: 'account', targetColumnId: 'region' },
      { id: 'accountSeats', name: 'Account Seats', kind: 'rollup', relationColumnId: 'account', targetColumnId: 'seats', aggregation: 'sum' },
      { id: 'netTotal', name: 'Net Total', kind: 'formula', formula: '=units * unitPrice * (1 - discount)' },
    ],
    rows: [
      {
        invoiceId: 'INV-100',
        units: 10,
        unitPrice: 50,
        discount: 0.1,
        paid: true,
        issuedOn: '2026-02-10',
        tier: 'Scale',
        tags: ['annual', 'priority'],
        account: { targetTableId: 'accounts', targetIds: ['ACC-1'] },
      },
      {
        values: {
          invoiceId: 'INV-101',
          units: 4,
          unitPrice: 25,
          discount: 0,
          paid: false,
          issuedOn: '2026-02-12',
          tier: 'Core',
          tags: ['renewal'],
          account: ['ACC-2'],
        },
      },
    ],
  });

  assert.equal(Object.isFrozen(table), true);
  assert.equal(Object.isFrozen(table.columns), true);
  assert.equal(Object.isFrozen(table.rows[0]), true);
  assert.equal(Object.isFrozen(table.rows[0].tags), true);
  assert.equal(table.rows[0].netTotal, 450);
  assert.equal(table.rows[1].netTotal, 100);

  // Duplicate column IDs rejected
  assert.throws(() => defineRelationalTable({
    id: 'dup-cols',
    name: 'Dup Cols',
    columns: [{ id: 'a', name: 'A', kind: 'text' }, { id: 'a', name: 'A2', kind: 'number' }],
  }), /Duplicate column ID/u);

  // Duplicate primary-key values rejected
  assert.throws(() => defineRelationalTable({
    id: 'dup-pk',
    name: 'Dup PK',
    columns: [{ id: 'title', name: 'Title', kind: 'text' }],
    rows: [{ id: 'r1', title: 'One' }, { id: 'r1', title: 'Two' }],
  }), /Duplicate primary key/u);

  // Empty primary-key rejected
  assert.throws(() => defineRelationalTable({
    id: 'empty-pk',
    name: 'Empty PK',
    columns: [{ id: 'title', name: 'Title', kind: 'text' }],
    rows: [{ id: '   ', title: 'Blank' }],
  }), /primary key/iu);

  // Column limit (> 64) and row limit (> 2000) enforced
  const overCols = Array.from({ length: RELATIONAL_TABLE_LIMITS.maxColumns + 1 }, (_, idx) => ({
    id: `c_${idx}`, name: `Col ${idx}`, kind: 'text',
  }));
  assert.throws(() => defineRelationalTable({ id: 'over-cols', name: 'Over Cols', columns: overCols }), /columns|Invalid column count/iu);

  const overRows = Array.from({ length: RELATIONAL_TABLE_LIMITS.maxRows + 1 }, (_, idx) => ({ id: `r_${idx}`, title: 'x' }));
  assert.throws(() => defineRelationalTable({
    id: 'over-rows',
    name: 'Over Rows',
    columns: [{ id: 'title', name: 'Title', kind: 'text' }],
    rows: overRows,
  }), /rows|Row limit/iu);
});

test('queryRelationalTable evaluates all 11 filter operators, search, nulls-last sorts, and groupBy aggregates', () => {
  const deals = defineRelationalTable({
    id: 'deals',
    name: 'Deals',
    columns: [
      { id: 'title', name: 'Title', kind: 'text' },
      { id: 'region', name: 'Region', kind: 'select', options: ['West', 'East', 'Central'] },
      { id: 'amount', name: 'Amount', kind: 'currency' },
      { id: 'margin', name: 'Margin', kind: 'percent' },
      { id: 'closed', name: 'Closed', kind: 'boolean' },
      { id: 'closeDate', name: 'Close Date', kind: 'date' },
      { id: 'labels', name: 'Labels', kind: 'multiSelect' },
      { id: 'notes', name: 'Notes', kind: 'text' },
    ],
    rows: [
      { id: 'd1', title: 'Atlas Expansion', region: 'West', amount: 400, margin: 0.4, closed: true, closeDate: '2026-03-10', labels: ['vip', 'q1'], notes: 'Signed' },
      { id: 'd2', title: 'Beacon Starter', region: 'West', amount: 150, margin: 0.2, closed: false, closeDate: '2026-03-05', labels: ['q1'], notes: null },
      { id: 'd3', title: 'Crest Renewal', region: 'East', amount: 400, margin: 0.5, closed: true, closeDate: '2026-03-20', labels: ['vip', 'annual'], notes: 'Priority' },
      { id: 'd4', title: 'Delta Pilot', region: 'East', amount: null, margin: null, closed: false, closeDate: null, labels: [], notes: '' },
      { id: 'd5', title: 'Echo Platform', region: null, amount: 250, margin: 0.3, closed: true, closeDate: '2026-03-12', labels: ['annual'], notes: 'Expansion' },
    ],
  });

  // Operators: eq, neq, gt, gte, lt, lte, contains, notContains, in, isEmpty, notEmpty
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'region', operator: 'eq', value: 'West' }] }).rows.map(r => r.id), ['d1', 'd2']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'closed', operator: 'neq', value: true }] }).rows.map(r => r.id), ['d2', 'd4']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'amount', operator: 'gt', value: 200 }] }).rows.map(r => r.id), ['d1', 'd3', 'd5']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'amount', operator: 'gte', value: 250 }] }).rows.map(r => r.id), ['d1', 'd3', 'd5']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'amount', operator: 'lt', value: 250 }] }).rows.map(r => r.id), ['d2']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'closeDate', operator: 'lte', value: '2026-03-10' }] }).rows.map(r => r.id), ['d1', 'd2']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'title', operator: 'contains', value: 'expansion' }] }).rows.map(r => r.id), ['d1']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'labels', operator: 'contains', value: 'vip' }] }).rows.map(r => r.id), ['d1', 'd3']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'labels', operator: 'notContains', value: 'vip' }] }).rows.map(r => r.id), ['d2', 'd4', 'd5']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'region', operator: 'in', value: ['East'] }] }).rows.map(r => r.id), ['d3', 'd4']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'notes', operator: 'isEmpty' }] }).rows.map(r => r.id), ['d2', 'd4']);
  assert.deepEqual(queryRelationalTable(deals, { filters: [{ columnId: 'notes', operator: 'notEmpty' }] }).rows.map(r => r.id), ['d1', 'd3', 'd5']);

  // Multi-predicate + search
  assert.deepEqual(
    queryRelationalTable(deals, {
      filters: [{ columnId: 'closed', operator: 'eq', value: true }, { columnId: 'amount', operator: 'gte', value: 250 }],
      search: 'crest',
    }).rows.map(r => r.id),
    ['d3'],
  );

  // Multi-column typed sort with nulls last in BOTH asc and desc
  const ascAmount = queryRelationalTable(deals, {
    sorts: [{ columnId: 'amount', direction: 'asc' }, { columnId: 'margin', direction: 'desc' }],
  });
  assert.deepEqual(ascAmount.rows.map(r => r.id), ['d2', 'd5', 'd3', 'd1', 'd4']);

  const descAmount = queryRelationalTable(deals, {
    sorts: [{ columnId: 'amount', direction: 'desc' }, { columnId: 'title', direction: 'asc' }],
  });
  assert.deepEqual(descAmount.rows.map(r => r.id), ['d1', 'd3', 'd5', 'd2', 'd4']);

  // GroupBy with aggregates
  const grouped = queryRelationalTable(deals, {
    sorts: [{ columnId: 'amount', direction: 'desc' }],
    groupBy: 'region',
  });
  assert.equal(grouped.groups.length, 3);
  const west = grouped.groups.find(g => g.key === 'West');
  assert.equal(west.count, 2);
  assert.deepEqual(west.aggregates.amount, { sum: 550, avg: 275, min: 150, max: 400, count: 2 });
  const east = grouped.groups.find(g => g.key === 'East');
  assert.equal(east.count, 2);
  assert.deepEqual(east.aggregates.amount, { sum: 400, avg: 400, min: 400, max: 400, count: 1 });
  const unassigned = grouped.groups.find(g => g.key === null);
  assert.equal(unassigned.count, 1);
  assert.equal(unassigned.rows[0].id, 'd5');
});

test('validateTableValue and collectTableValidationErrors enforce all 6 rule kinds and safe bounded patterns', () => {
  assert.equal(validateTableValue('', { kind: 'required' }).ok, false);
  assert.equal(validateTableValue('   ', { kind: 'required' }).code, 'REQUIRED');
  assert.equal(validateTableValue('Ready', { kind: 'required' }).ok, true);

  assert.equal(validateTableValue('Draft', { kind: 'oneOf', options: ['Draft', 'Posted'] }).ok, true);
  assert.equal(validateTableValue('Void', { kind: 'oneOf', options: ['Draft', 'Posted'] }).code, 'INVALID_OPTION');
  assert.equal(validateTableValue(null, { kind: 'oneOf', options: ['Draft', 'Posted'] }).ok, true);

  assert.equal(validateTableValue(12, { kind: 'numberRange', min: 1, max: 20, integerOnly: true }).ok, true);
  assert.equal(validateTableValue(12.5, { kind: 'numberRange', min: 1, max: 20, integerOnly: true }).code, 'NOT_INTEGER');
  assert.equal(validateTableValue(25, { kind: 'numberRange', min: 1, max: 20 }).code, 'NUMBER_OUT_OF_RANGE');

  assert.equal(validateTableValue('2026-05-15', { kind: 'dateRange', minDate: '2026-01-01', maxDate: '2026-12-31' }).ok, true);
  assert.equal(validateTableValue('2026-02-30', { kind: 'dateRange', minDate: '2026-01-01' }).code, 'INVALID_DATE');
  assert.equal(validateTableValue('2025-12-31', { kind: 'dateRange', minDate: '2026-01-01' }).code, 'DATE_OUT_OF_RANGE');

  assert.equal(validateTableValue('SKU-10', { kind: 'textLength', minLength: 4, maxLength: 10 }).ok, true);
  assert.equal(validateTableValue('AB', { kind: 'textLength', minLength: 4, maxLength: 10 }).code, 'TEXT_LENGTH_OUT_OF_RANGE');

  assert.equal(validateTableValue('ORD-2048', { kind: 'pattern', pattern: '^ORD-\\d{4}$' }).ok, true);
  assert.equal(validateTableValue('ord-2048', { kind: 'pattern', pattern: '^ORD-\\d{4}$' }).code, 'PATTERN_MISMATCH');
  assert.equal(validateTableValue('x'.repeat(5000), { kind: 'pattern', pattern: '^x+$' }).code, 'PATTERN_INPUT_TOO_LONG');

  // Unsafe ReDoS / backreference patterns fail closed
  assert.throws(() => validateTableValue('aaaa', { kind: 'pattern', pattern: '(a+)+' }), /Nested quantifiers/u);
  assert.throws(() => validateTableValue('aa', { kind: 'pattern', pattern: '(a+)\\1' }), /Backreferences/u);

  const table = defineRelationalTable({
    id: 'entries',
    name: 'Entries',
    columns: [
      { id: 'code', name: 'Code', kind: 'text' },
      { id: 'qty', name: 'Qty', kind: 'number' },
      { id: 'status', name: 'Status', kind: 'select', options: ['Open', 'Closed'] },
      { id: 'dueDate', name: 'Due Date', kind: 'date' },
    ],
    rows: [
      { id: 'e1', code: 'LOT-1001', qty: 5, status: 'Open', dueDate: '2026-06-01' },
      { id: 'e2', code: '', qty: 2.5, status: 'Archived', dueDate: '2027-02-01' },
    ],
  });

  const report = collectTableValidationErrors(table, {
    code: [{ kind: 'required' }, { kind: 'pattern', pattern: '^LOT-\\d{4}$' }],
    qty: { kind: 'numberRange', min: 1, max: 100, integerOnly: true },
    status: { kind: 'oneOf', options: ['Open', 'Closed'] },
    dueDate: { kind: 'dateRange', minDate: '2026-01-01', maxDate: '2026-12-31' },
  });
  assert.equal(report.valid, false);
  assert.deepEqual(
    report.errors.map(err => `${err.rowId}:${err.columnId}:${err.code}`),
    ['e2:code:REQUIRED', 'e2:qty:NOT_INTEGER', 'e2:status:INVALID_OPTION', 'e2:dueDate:DATE_OUT_OF_RANGE'],
  );
});

test('evaluateConditionalFormatting computes semantic tones, row-scoped highlights, topN, and dataBar ratios without hex colors', () => {
  const metrics = defineRelationalTable({
    id: 'metrics',
    name: 'Metrics',
    columns: [
      { id: 'team', name: 'Team', kind: 'text' },
      { id: 'score', name: 'Score', kind: 'number' },
      { id: 'status', name: 'Status', kind: 'text' },
    ],
    rows: [
      { id: 'm1', team: 'Core Platform', score: 100, status: 'Healthy' },
      { id: 'm2', team: 'Data Pipeline', score: 50, status: 'Watch' },
      { id: 'm3', team: 'Legacy Sync', score: 20, status: 'Blocked alert' },
    ],
  });

  const formatted = evaluateConditionalFormatting(metrics, [
    { kind: 'dataBar', columnId: 'score', tone: 'accent' },
    { kind: 'greaterThan', columnId: 'score', value: 80, tone: 'positive', bold: true },
    { kind: 'between', columnId: 'score', min: 40, max: 60, tone: 'warning' },
    { kind: 'lessThan', columnId: 'score', value: 25, tone: 'critical' },
    { kind: 'equals', columnId: 'status', value: 'Healthy', tone: 'positive' },
    { kind: 'containsText', columnId: 'status', value: 'blocked', tone: 'critical', bold: true, scope: 'row' },
    { kind: 'topN', columnId: 'score', n: 1, tone: 'positive', bold: true },
  ]);

  assert.equal(formatted instanceof Map, true);
  assert.deepEqual(formatted.get('m1:score'), { tone: 'positive', bold: true, barRatio: 1 });
  assert.deepEqual(formatted.get('m2:score'), { tone: 'warning', barRatio: 0.5 });
  assert.deepEqual(formatted.get('m3:score'), { tone: 'critical', bold: true, barRatio: 0.2 });
  assert.deepEqual(formatted.get('m3:team'), { tone: 'critical', bold: true });
  assert.deepEqual(formatted.get('m1:status'), { tone: 'positive' });

  for (const style of formatted.values()) {
    assert.equal(CONDITIONAL_TONES.includes(style.tone), true);
    assert.doesNotMatch(JSON.stringify(style), /#[0-9a-f]{3,8}/iu);
  }

  // Hardcoded hex colors rejected as invalid tones
  assert.throws(() => evaluateConditionalFormatting(metrics, [
    { kind: 'greaterThan', columnId: 'score', value: 10, tone: '#ff0000' },
  ]), /tone|Invalid conditional formatting rule/iu);
});

test('resolveRelationalLookups computes lookup arrays and all 5 rollup aggregations via createRecordRelation', () => {
  const lineItems = defineRelationalTable({
    id: 'items',
    name: 'Line Items',
    columns: [
      { id: 'sku', name: 'SKU', kind: 'text' },
      { id: 'amount', name: 'Amount', kind: 'currency' },
    ],
    rows: [
      { id: 'i1', sku: 'PLAN-BASIC', amount: 120 },
      { id: 'i2', sku: 'ADDON-STORAGE', amount: 80 },
      { id: 'i3', sku: 'PLAN-PRO', amount: 300 },
    ],
  });

  const orders = defineRelationalTable({
    id: 'orders',
    name: 'Orders',
    columns: [
      { id: 'customer', name: 'Customer', kind: 'text' },
      { id: 'items', name: 'Items', kind: 'relation', targetTableId: 'items' },
      { id: 'skus', name: 'SKUs', kind: 'lookup', relationColumnId: 'items', targetColumnId: 'sku' },
      { id: 'itemCount', name: 'Count', kind: 'rollup', relationColumnId: 'items', aggregation: 'count' },
      { id: 'totalAmount', name: 'Total', kind: 'rollup', relationColumnId: 'items', targetColumnId: 'amount', aggregation: 'sum' },
      { id: 'avgAmount', name: 'Avg', kind: 'rollup', relationColumnId: 'items', targetColumnId: 'amount', aggregation: 'avg' },
      { id: 'minAmount', name: 'Min', kind: 'rollup', relationColumnId: 'items', targetColumnId: 'amount', aggregation: 'min' },
      { id: 'maxAmount', name: 'Max', kind: 'rollup', relationColumnId: 'items', targetColumnId: 'amount', aggregation: 'max' },
    ],
    rows: [
      { id: 'o1', customer: 'Apex', items: { targetTableId: 'items', targetIds: ['i1', 'i2', 'i3'] } },
      { id: 'o2', customer: 'Beacon', items: { targetTableId: 'items', targetIds: [] } },
    ],
  });

  const [resolvedItems, resolvedOrders] = resolveRelationalLookups([lineItems, orders]);
  assert.equal(resolvedItems.rows.length, 3);
  assert.deepEqual(resolvedOrders.rows[0].skus, ['PLAN-BASIC', 'ADDON-STORAGE', 'PLAN-PRO']);
  assert.equal(resolvedOrders.rows[0].itemCount, 3);
  assert.equal(resolvedOrders.rows[0].totalAmount, 500);
  assert.ok(Math.abs(resolvedOrders.rows[0].avgAmount - 500 / 3) < 1e-9);
  assert.equal(resolvedOrders.rows[0].minAmount, 80);
  assert.equal(resolvedOrders.rows[0].maxAmount, 300);

  assert.deepEqual(resolvedOrders.rows[1].skus, []);
  assert.equal(resolvedOrders.rows[1].itemCount, 0);
  assert.equal(resolvedOrders.rows[1].totalAmount, 0);
  assert.equal(resolvedOrders.rows[1].avgAmount, null);
  assert.equal(resolvedOrders.rows[1].minAmount, null);
  assert.equal(resolvedOrders.rows[1].maxAmount, null);

  // Also supports Map input
  const resolvedMap = resolveRelationalLookups(new Map([['items', lineItems], ['orders', orders]]));
  assert.equal(resolvedMap.get('orders').rows[0].totalAmount, 500);

  // Unknown linked target record throws via createRecordRelation
  const brokenOrders = defineRelationalTable({
    id: 'orders',
    name: 'Orders',
    columns: [{ id: 'items', name: 'Items', kind: 'relation', targetTableId: 'items' }],
    rows: [{ id: 'o-bad', items: { targetTableId: 'items', targetIds: ['missing-id'] } }],
  });
  assert.throws(() => resolveRelationalLookups([lineItems, brokenOrders]), /Unknown relationship endpoint/u);
});

test('tableFromWorksheetRange and worksheetMatrixFromTable convert 2D spreadsheet matrices losslessly', () => {
  const headers = ['ID', 'Account Name', 'MRR', 'Active', 'Renewal Date', 'Segments'];
  const data = [
    ['ACC-01', 'Summit Cloud', 2400.5, true, '2026-09-01', ['enterprise', 'us']],
    ['ACC-02', 'Harbor Labs', null, false, '2026-10-15', ['midmarket']],
  ];

  const table = tableFromWorksheetRange({ id: 'accounts', name: 'Accounts', headers, matrix: data });
  assert.deepEqual(table.columns.map(c => c.kind), ['text', 'text', 'number', 'boolean', 'date', 'multiSelect']);
  assert.equal(table.primaryKey, 'id');

  const matrixWithHeaders = worksheetMatrixFromTable(table);
  assert.deepEqual(matrixWithHeaders, [headers, ...data]);
  assert.deepEqual(worksheetMatrixFromTable(table, { includeHeaders: false }), data);

  // Round-trip from single combined 2D matrix (header row at index 0) and without an explicit ID column
  const rangeNoId = [
    ['Region', 'Units', 'Region'],
    ['North', 12, 'Sub-North'],
    ['South', 19, 'Sub-South'],
  ];
  const inferred = tableFromWorksheetRange({ id: 'regional', name: 'Regional', matrix: rangeNoId });
  assert.deepEqual(inferred.columns.map(c => c.id), ['region', 'units', 'region_2']);
  assert.deepEqual(worksheetMatrixFromTable(inferred), rangeNoId);
});

test('chained multi-hop rollups, object-map lookup resolution, composite validation rules, and formula edge cases', () => {
  const tasks = defineRelationalTable({
    id: 'tasks',
    name: 'Tasks',
    columns: [
      { id: 'hours', name: 'Hours', kind: 'number' },
      { id: 'rate', name: 'Rate', kind: 'currency' },
      { id: 'cost', name: 'Cost', kind: 'formula', formula: row => row.hours * row.rate },
      { id: 'ratio', name: 'Ratio', kind: 'formula', formula: '=hours / 0' },
    ],
    rows: [
      { id: 't1', hours: 5, rate: 100 },
      { id: 't2', hours: 3, rate: 150 },
    ],
  });
  assert.equal(tasks.rows[0].cost, 500);
  assert.equal(tasks.rows[0].ratio, null);

  const projects = defineRelationalTable({
    id: 'projects',
    name: 'Projects',
    columns: [
      { id: 'tasks', name: 'Tasks', kind: 'relation', targetTableId: 'tasks' },
      { id: 'budgetUsed', name: 'Budget Used', kind: 'rollup', relationColumnId: 'tasks', targetColumnId: 'cost', aggregation: 'sum' },
    ],
    rows: [{ id: 'p1', tasks: ['t1', 't2'] }],
  });

  const programs = defineRelationalTable({
    id: 'programs',
    name: 'Programs',
    columns: [
      { id: 'projects', name: 'Projects', kind: 'relation', targetTableId: 'projects' },
      { id: 'totalSpend', name: 'Total Spend', kind: 'rollup', relationColumnId: 'projects', targetColumnId: 'budgetUsed', aggregation: 'sum' },
    ],
    rows: [{ id: 'prog-1', projects: ['p1'] }],
  });

  const resolved = resolveRelationalLookups({ tasks, projects, programs });
  assert.equal(resolved.projects.rows[0].budgetUsed, 950);
  assert.equal(resolved.programs.rows[0].totalSpend, 950);

  // Composite object validation & RegExp pattern
  const compositeRule = { required: true, textLength: { minLength: 3, maxLength: 8 }, pattern: /^prj-\d+$/iu };
  assert.equal(validateTableValue('PRJ-42', compositeRule).ok, true);
  assert.equal(validateTableValue('PR', compositeRule).code, 'TEXT_LENGTH_OUT_OF_RANGE');
  assert.equal(collectTableValidationErrors(tasks).valid, true);

  // Explicit min/max dataBar bounds
  const bars = evaluateConditionalFormatting(tasks, [
    { kind: 'dataBar', columnId: 'hours', min: 3, max: 5, tone: 'muted' },
  ]);
  assert.equal(bars.get('t1:hours').barRatio, 1);
  assert.equal(bars.get('t2:hours').barRatio, 0);
});

test('splitBy adds an aligned cross-tab with empty cells, column totals and a grand total', () => {
  const orders = defineRelationalTable({ id: 'orders', name: 'Orders', columns: [{ id: 'id', kind: 'text' }, { id: 'region', kind: 'select' }, { id: 'stage', kind: 'select' }, { id: 'amount', kind: 'number' }],
    rows: [['a', 'East', 'Won', 10], ['b', 'West', 'Open', 5], ['c', 'East', 'Won', 30], ['d', 'East', 'Open', null], ['e', 'West', '', 7]].map(([id, region, stage, amount]) => ({ id, region, stage, amount })) });
  const table = queryRelationalTable(orders, { groupBy: 'region', splitBy: 'stage' });
  const sums = list => list.map(({ key, count, aggregates }) => [key, count, aggregates.amount.sum]);
  assert.deepEqual(table.groups.map(group => [group.key, sums(group.splits)]), [
    ['East', [['Won', 2, 40], ['Open', 1, 0], [null, 0, 0]]],
    ['West', [['Won', 0, 0], ['Open', 1, 5], [null, 1, 7]]],
  ]);
  assert.deepEqual(sums(table.splits), [['Won', 2, 40], ['Open', 2, 5], [null, 1, 7]]);
  assert.equal(table.groups[1].splits[0].aggregates.amount.avg, null);
  assert.equal(table.totals.amount.sum, 52); assert.equal(table.totals.amount.sum, table.groups.reduce((sum, group) => sum + group.aggregates.amount.sum, 0));
  assert.ok(Object.isFrozen(table.splits) && Object.isFrozen(table.groups[0].splits[0].rows));
  assert.deepEqual(Object.keys(queryRelationalTable(orders, { groupBy: 'region' })), ['rows', 'groups']);
  assert.equal(queryRelationalTable(orders, { filters: [{ columnId: 'amount', operator: 'gt', value: 6 }], groupBy: 'region', splitBy: 'stage' }).splits.length, 2);
  for (const query of [{ splitBy: 'stage' }, { groupBy: 'region', splitBy: 'region' }, { groupBy: 'region', splitBy: 'missing' }]) assert.throws(() => queryRelationalTable(orders, query), { code: 'INVALID_QUERY' });
  const wide = defineRelationalTable({ id: 'wide', name: 'Wide', columns: [{ id: 'id', kind: 'text' }, { id: 'kind', kind: 'text' }], rows: Array.from({ length: 65 }, (_, n) => ({ id: `r${n}`, kind: 'x' })) });
  assert.throws(() => queryRelationalTable(wide, { groupBy: 'kind', splitBy: 'id' }), { code: 'LIMIT_EXCEEDED' });
});
