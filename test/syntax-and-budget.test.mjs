import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_DIST_CHUNK_BYTES,
  MAX_SOURCE_FILE_LINES,
  checkSyntaxAndBudgets,
  countLines,
  evaluateBaseBudgets,
  isDistChunkPath,
} from '../scripts/check-syntax.mjs';

test('tracked Base modules and dist chunks satisfy <=600L and <500,000 B budgets', () => {
  const summary = checkSyntaxAndBudgets();
  assert.ok(summary.checkedModules > 0);
  assert.ok(summary.checkedFiles > 0);
  assert.ok(summary.checkedDistChunks > 0);
  assert.equal(isDistChunkPath('packages/views-react/dist/browser-data-view.js'), true);
  assert.equal(isDistChunkPath('sheets/dist/app.mjs'), true);
  assert.equal(isDistChunkPath('packages/views-react/src/table/TableView.tsx'), false);
  assert.equal(countLines(Buffer.from('')), 0);
  assert.equal(countLines(Buffer.from('one\ntwo\n')), 2);
});

test('Base budget evaluator fails closed on >600L source files and >=500,000 B or empty dist chunks', () => {
  const okSource = Buffer.from('x\n'.repeat(MAX_SOURCE_FILE_LINES));
  const overSource = Buffer.from('x\n'.repeat(MAX_SOURCE_FILE_LINES + 1));
  const overDist = Buffer.alloc(MAX_DIST_CHUNK_BYTES, 0x61);

  assert.deepEqual(evaluateBaseBudgets([
    { path: 'packages/views-react/src/table/TableView.tsx', bytes: okSource },
    { path: 'packages/views-react/dist/browser-data-view.js', bytes: overSource },
  ]), []);

  for (const path of ['src/index.mjs', 'packages/views-react/src/kanban/KanbanView.tsx']) {
    assert.match(evaluateBaseBudgets([{ path, bytes: overSource }])[0], /601L > 600L budget/);
  }
  assert.match(
    evaluateBaseBudgets([{ path: 'packages/views-react/dist/browser-data-view.js', bytes: overDist }])[0],
    /500000 B violates/
  );
  assert.match(
    evaluateBaseBudgets([{ path: 'sheets/dist/app.mjs', bytes: Buffer.alloc(0) }])[0],
    /0 B violates/
  );
});
