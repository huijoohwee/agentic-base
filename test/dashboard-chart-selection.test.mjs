import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('../packages/views-react/src/dashboard/DashboardCharts.tsx', import.meta.url), 'utf8')

test('focused dashboard bars use the shared selection outline utility', () => {
  assert.match(source, /focusedPointLabel === point\.label \? 'agentic-selection-outline' : undefined/u)
  assert.match(source, /onFocus=\{event => \{ setFocusedPointLabel\(point\.label\); showTooltip\(event\) \}\}/u)
  assert.match(source, /setFocusedPointLabel\(current => current === point\.label \? null : current\)/u)
  assert.doesNotMatch(source, /outline\s*:/u)
})
