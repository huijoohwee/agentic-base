import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tsImport } from 'tsx/esm/api'
import { projectTimeline } from '../src/projectors.mjs'
import { addRecord, harness, seedTable, taskFields } from '../test-support/helpers.mjs'

const { projectTimelineView, resizeTimelineRecord, shiftTimeline, timelineRange } = await tsImport('../packages/views-react/src/calendar/timelineProjection.ts', import.meta.url)
const fields = [...taskFields, { id: 'until', name: 'Until', type: 'date' }]
const table = { id: 'table_tasks', fields }
const spans = { kind: 'timeline', dateFieldId: 'due', endFieldId: 'until', from: '2027-01-01', to: '2027-01-31' }
const record = (id, status, due, until = null) => ({ id, revision: 1, values: { title: id, status, due, until } })

test('a timeline lays records out as spans in option order and names every record it leaves out', () => {
  const records = [record('a', 'Doing', '2026-12-30', '2027-01-04'), record('b', 'Todo', '2027-01-31', '2027-02-02'), record('c', 'Todo', '2027-01-09'),
    record('d', null, '2027-01-10'), record('e', 'Todo', null), record('f', 'Todo', '2027-01-09', '2027-01-08'), record('g', 'Done', '2027-02-01')]
  const grouped = projectTimeline({ table, records, view: { ...spans, groupFieldId: 'status' } })
  assert.deepEqual(grouped.lanes.map(lane => [lane.value, lane.items.map(item => item.id)]), [['Todo', ['b', 'c']], ['Doing', ['a']], ['Done', []], [null, ['d']]])
  const [late, day] = grouped.lanes[0].items
  assert.deepEqual([late.start, late.end, late.startsBefore, late.endsAfter], ['2027-01-31', '2027-02-02', false, true])
  assert.deepEqual([day.start, day.end], ['2027-01-09', '2027-01-09'])
  assert.equal(grouped.lanes[1].items[0].startsBefore, true)
  assert.deepEqual([grouped.unscheduled, grouped.invalid, grouped.outsideRange].map(list => list.map(item => item.id)), [['e'], ['f'], ['g']])
  assert.deepEqual(projectTimeline({ table, records, view: spans }).lanes.map(lane => lane.items.length), [4])
  for (const view of [{ ...spans, to: '2026-12-31' }, { ...spans, from: 'soon' }, { ...spans, dateFieldId: 'title' }, { ...spans, endFieldId: 'due' }, { ...spans, groupFieldId: 'missing' }]) {
    assert.throws(() => projectTimeline({ table, records, view }), { code: 'INVALID_VIEW' })
  }
})

test('a saved timeline leaves only its dates to the reader', async () => {
  const ids = { baseId: 'base_local', tableId: 'table_tasks' }, { run } = harness()
  let { revision } = await seedTable(run, fields);
  ({ revision } = await addRecord(run, { revision, id: 'a', values: { title: 'A', status: 'Todo', due: '2027-01-05', until: '2027-01-07' } }))
  const { from, to, ...view } = spans, savedView = { id: 'view_plan', name: 'Plan', view: { ...view, groupFieldId: 'status' } }
  assert.equal((await run('view.set', { ...ids, expectedRevision: revision, savedView: { ...savedView, view: spans } })).error.code, 'INVALID_VIEW')
  assert.equal((await run('view.set', { ...ids, expectedRevision: revision, savedView })).ok, true)
  const shown = await run('view.project', { ...ids, viewId: 'view_plan', view: { from, to } })
  assert.deepEqual(shown.data.projection.lanes[0].items.map(item => item.id), ['a'])
  for (const change of [{ from }, { from, to, groupFieldId: 'region' }, { month: '2027-01' }]) {
    assert.equal((await run('view.project', { ...ids, viewId: 'view_plan', view: change })).error.code, 'INVALID_VIEW')
  }
})

const columns = ['title', 'start', 'end', 'team'].map(id => ({ id, name: id, kind: 'text' }))
const view = (...rows) => ({ columns, rows: rows.map((cells, index) => ({ id: `r${index}`, cells })), titleColumnId: 'title', groupByColumnId: null })
const config = { startColumnId: 'start', endColumnId: 'end', groupColumnId: 'team', timeZone: 'UTC', from: '2027-02-10', scale: 'months' }

test('each scale opens on a whole week or month and steps by what it shows', () => {
  const read = (from, scale) => { const { days, ticks, ...range } = timelineRange(from, scale); return [range.from, range.to, days, ticks.length] }
  assert.deepEqual(read('2027-02-10', 'weeks'), ['2027-02-07', '2027-03-20', 42, 6])
  assert.deepEqual(read('2027-12-15', 'months'), ['2027-12-01', '2028-02-29', 91, 13])
  assert.deepEqual(read('2028-02-29', 'year'), ['2028-02-01', '2029-01-31', 366, 12])
  assert.equal(shiftTimeline('2027-02-10', 'months', -1), '2026-11-01')
  assert.equal(shiftTimeline('2027-02-10', 'weeks', 1), '2027-03-21')
  assert.equal(shiftTimeline('9999-10-01', 'year', 1), '9999-10-01')
  for (const [from, scale] of [['2027-02-30', 'weeks'], ['2027-02-10', 'days'], ['', 'year']]) assert.equal(timelineRange(from, scale), null)
})

test('bars cover whole days, are clipped to the range and keep their group order', () => {
  const shown = projectTimelineView(view(['Whole', '2027-02-01', '2027-04-30', 'B'], ['Early', '2027-01-20', '2027-02-02', 'A'], ['Call', '2027-02-10T23:30:00-05:00', '', 'B'],
    ['Later', '2027-06-01', '', 'A'], ['None', '', '', 'A'], ['Broken', 'soon', '', 'A']), config)
  assert.deepEqual(shown.groups.map(group => [group.label, group.items.map(item => item.row.cells[0])]), [['B', ['Whole', 'Call']], ['A', ['Early']]])
  const [whole, call] = shown.groups[0].items, [early] = shown.groups[1].items
  assert.deepEqual([whole.at, whole.width], [0, 1])
  assert.equal(call.firstDay, '2027-02-11')
  assert.deepEqual([early.at, early.width * 89, early.startsBefore], [0, 2, true])
  assert.deepEqual([shown.outside.length, shown.unscheduled.length, shown.invalid.length], [1, 1, 1])
  assert.ok(projectTimelineView(view(), { ...config, timeZone: 'Nowhere/None' }).error)
})

test('a new end is refused before the start, without an end column and for timestamps', () => {
  const resize = (cells, day, settings = config) => { const model = view(cells); return resizeTimelineRecord(model, settings, model.rows[0], day) }
  assert.deepEqual(resize(['Trip', '2027-02-05', '2027-02-08', ''], '2027-02-05'), { end: '2027-02-05' })
  assert.deepEqual(resize(['Open', '2027-02-05', '', ''], '2027-02-09'), { end: '2027-02-09' })
  assert.equal(resize(['Trip', '2027-02-05', '2027-02-08', ''], '2027-02-04'), null)
  assert.equal(resize(['Same', '2027-02-05', '2027-02-08', ''], '2027-02-08'), null)
  assert.equal(resize(['Trip', '2027-02-05', '2027-02-08', ''], '2027-02-09', { ...config, endColumnId: null }), null)
  assert.equal(resize(['Call', '2027-02-05T09:00:00Z', '', ''], '2027-02-09'), null)
})

test('the offline timeline checks its settings and saves moves through the host', async () => {
  const { JSDOM } = await import('jsdom')
  const dom = new JSDOM('<main></main>', { pretendToBeVisual: true })
  const kept = ['window', 'document', 'Element'].map(key => [key, globalThis[key]])
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, Element: dom.window.Element })
  dom.window.matchMedia = () => ({ matches: false })
  try {
    const { mountDataView, mountRecordViewToolbar } = await import('../packages/views-react/dist/browser-data-view.js')
    const target = document.querySelector('main')
    const until = async find => {
      for (let turn = 0; turn < 100; turn += 1) { const found = find(); if (found) return found; await new Promise(resolve => setTimeout(resolve, 5)) }
      return assert.fail('Expected browser state')
    }
    const edits = [], ranges = [], opened = []
    const state = { layout: 'timeline', columns: [{ id: 'title', name: 'Title' }, { id: 'start', name: 'Start', kind: 'date' }, { id: 'end', name: 'End', kind: 'date' }],
      rows: [{ id: 'one', cells: ['One', '2027-02-08', '2027-02-10'] }, { id: 'locked', cells: ['Locked', '2027-02-09', ''], readOnly: true }],
      timeline: { startColumnId: 'start', endColumnId: 'end', from: '2027-02-01' }, onTimelineChange: next => ranges.push([next.from, next.scale]),
      onEditCells: edit => edits.push(edit), onActivateRow: id => opened.push(id) }
    for (const [change, reason] of [[{ layout: 'table' }, /together/u], [{ timeline: undefined }, /together/u], [{ onTimelineChange: undefined }, /date callback/u],
      ...[{ from: '2027-02-30' }, { scale: 'days' }, { startColumnId: 'missing' }, { endColumnId: 'start' }, { groupColumnId: 'missing' }, { timeZone: 'Nowhere/None' }]
        .map(change => [{ timeline: { ...state.timeline, ...change } }, /timeline settings/u])]) assert.throws(() => mountDataView(target, { ...state, ...change }), reason)
    const live = mountDataView(target, state)
    const bar = id => target.querySelector(`[data-timeline-record="${id}"]`)
    const press = (id, key, shiftKey = false) => bar(id).dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, shiftKey, altKey: true, bubbles: true, cancelable: true }))
    await until(() => bar('one'))
    press('one', 'ArrowRight'); press('one', 'ArrowLeft', true); press('locked', 'ArrowRight')
    assert.deepEqual(edits, [{ rowId: 'one', values: { start: '2027-02-09', end: '2027-02-11' } }, { rowId: 'one', values: { end: '2027-02-09' } }])
    bar('one').click()
    assert.deepEqual(opened, ['one'])
    target.querySelector('[aria-label="Later dates"]').click()
    assert.deepEqual(ranges, [['2027-05-01', 'months']])
    live.update({ ...state, onEditCells: undefined })
    await until(() => !bar('one').hasAttribute('data-movable'))
    press('one', 'ArrowRight')
    assert.equal(edits.length, 2)
    live.destroy()
    const toolbar = mountRecordViewToolbar(target, { label: 'Views', layout: 'timeline', layouts: ['table', 'timeline'], actions: [], onLayoutChange() {} })
    await until(() => [...target.querySelectorAll('option')].some(option => option.textContent === 'Timeline'))
    toolbar.destroy()
  } finally { for (const [key, value] of kept) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value }; dom.window.close() }
})
