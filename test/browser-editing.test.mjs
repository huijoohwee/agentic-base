import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tsImport } from 'tsx/esm/api'

const { moveCalendarRecord, projectCalendarView } = await tsImport('../packages/views-react/src/calendar/calendarProjection.ts', import.meta.url)

const columns = ['title', 'start', 'end'].map(id => ({ id, name: id, kind: 'text' }))
const config = { startColumnId: 'start', endColumnId: 'end', timeZone: 'UTC', month: '2026-12' }
const view = (...cells) => ({ columns, rows: [{ id: 'one', cells }], titleColumnId: 'title', groupByColumnId: null })
const move = (cells, from, to, settings = config) => { const model = view(...cells); return moveCalendarRecord(model, settings, model.rows[0], from, to) }

test('moving a record shifts its whole span by the days between the two dates', () => {
  assert.deepEqual(move(['Trip', '2026-12-30', '2027-01-02'], '2026-12-31', '2027-01-01'), { start: '2026-12-31', end: '2027-01-03' })
  assert.deepEqual(move(['Leap', '2028-02-28', ''], '2028-02-28', '2028-02-29'), { start: '2028-02-29' })
  assert.deepEqual(move(['One day', '2026-12-05', ''], '2026-12-05', '2026-11-28', { ...config, endColumnId: null }), { start: '2026-11-28' })
  assert.deepEqual(move(['Later', '', ''], null, '2026-12-09'), { start: '2026-12-09' })
  const moved = move(['Trip', '2026-12-30', '2027-01-02'], '2026-12-30', '2026-12-28')
  const days = projectCalendarView(view('Trip', moved.start, moved.end), config).days.filter(day => day.rows.length).map(day => day.date)
  assert.deepEqual(days, ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'])
})

test('a move that a day alone cannot describe is not offered', () => {
  assert.equal(move(['Call', '2026-12-05T09:00:00Z', ''], '2026-12-05', '2026-12-06'), null)
  assert.equal(move(['Broken', 'soon', ''], null, '2026-12-06'), null)
  assert.equal(move(['Same', '2026-12-05', ''], '2026-12-05', '2026-12-05'), null)
  assert.equal(move(['Edge', '0000-01-01', ''], '0000-01-01', '2026-02-30'), null)
  assert.equal(move(['No column', '', ''], null, '2026-12-06', { ...config, startColumnId: null }), null)
})

test('the offline bundle offers calendar and editing only when the host asks', async () => {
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
    const base = {
      columns: [{ id: 'title', name: 'Title' }, { id: 'status', name: 'Status', kind: 'select', options: ['Todo', 'Done'] }, { id: 'due', name: 'Due', kind: 'date' }],
      rows: [{ id: 'heading', cells: ['Group', '', ''], readOnly: true }, { id: 'one', cells: ['One', 'Todo', '2026-12-08'] }],
    }
    const calendar = { ...base, layout: 'calendar', calendar: { startColumnId: 'due', month: '2026-12' }, onCalendarChange() {} }
    for (const [state, reason] of [
      [{ ...calendar, layout: 'table' }, /together/u], [{ ...base, layout: 'calendar' }, /together/u],
      [{ ...calendar, onCalendarChange: undefined }, /month callback/u],
      [{ ...calendar, calendar: { startColumnId: 'missing', month: '2026-12' } }, /calendar settings/u],
      [{ ...calendar, calendar: { startColumnId: 'due', month: '2026-13' } }, /calendar settings/u],
      [{ ...calendar, calendar: { startColumnId: 'due', endColumnId: 'due', month: '2026-12' } }, /calendar settings/u],
      [{ ...calendar, calendar: { startColumnId: 'due', month: '2026-12', timeZone: 'Nowhere/None' } }, /calendar settings/u],
      [{ ...base, onCreateRow() {} }, /edit callback/u], [{ ...base, onEditCells: true }, /edit callback/u],
      [{ ...base, columns: [{ id: 'a', name: 'A', options: ['x'] }], rows: [] }, /column options/u],
    ]) assert.throws(() => mountDataView(target, state), reason)

    const edits = [], months = [], opened = []
    const live = mountDataView(target, { ...calendar, onCalendarChange: next => months.push(next.month), onActivateRow: id => opened.push(id) })
    const record = await until(() => target.querySelector('[data-calendar-record="one"]'))
    assert.equal(record.closest('td').querySelector('time').dateTime, '2026-12-08')
    assert.equal(target.querySelector('[draggable="true"], .base-calendar-new-row'), null, 'a calendar without an edit callback is read-only')
    record.click()
    target.querySelector('[aria-label="Next month"]').click()
    assert.deepEqual([opened, months], [['one'], ['2027-01']])
    live.update({ ...calendar, onEditCells: edit => edits.push(edit) })
    await until(() => target.querySelector('[draggable="true"]'))
    target.querySelector('[data-calendar-record="one"]').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }))
    assert.deepEqual(edits, [{ rowId: 'one', values: { due: '2026-12-09' } }])
    live.update({ ...calendar, rows: [{ ...base.rows[1], readOnly: true }], onEditCells: edit => edits.push(edit) })
    await new Promise(resolve => setTimeout(resolve, 30))
    target.querySelector('[data-calendar-record="one"]').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }))
    assert.equal(edits.length, 1, 'a read-only record is never sent to the host')

    live.update(base)
    await until(() => target.querySelectorAll('tbody tr').length === 2)
    assert.equal(target.querySelector('td[tabindex]'), null, 'a table without an edit callback is read-only')
    live.update({ ...base, onEditCells: edit => edits.push(edit) })
    await until(() => target.querySelector('td[tabindex]'))
    assert.equal(target.querySelectorAll('tbody tr')[0].querySelector('td[tabindex]'), null)
    live.update({ ...base, layout: 'multiDimensional', orientation: 'columns', onOrientationChange() {}, onEditCells() {} })
    await until(() => target.querySelector('[aria-label^="Current table orientation"]'))
    assert.equal(target.querySelector('td[role="button"]'), null, 'the pivoted table stays read-only')
    live.destroy()

    const plain = { label: 'Records', layout: 'table', onLayoutChange() {}, actions: [] }
    const toolbar = mountRecordViewToolbar(target, plain)
    const labels = () => [...(target.querySelector('[aria-label="View layout"]')?.options ?? [])].map(option => option.value)
    await until(() => labels().length)
    assert.deepEqual(labels(), ['table', 'multiDimensional', 'kanban'], 'existing hosts keep their layouts')
    const picked = []
    toolbar.update({ ...plain, layout: 'calendar', layouts: ['table', 'calendar'],
      views: { items: [{ id: 'v1', label: 'Mine' }], selected: 'v1', noneLabel: 'All', onSelect: id => picked.push(id) } })
    const saved = await until(() => target.querySelector('[aria-label="Saved view"]'))
    assert.deepEqual([labels(), saved.value], [['table', 'calendar'], 'v1'])
    saved.value = ''
    saved.dispatchEvent(new window.Event('change', { bubbles: true }))
    assert.deepEqual(picked, [null])
    for (const bad of [{ layout: 'calendar' }, { layouts: [] }, { layouts: ['table', 'table'] }, { layouts: ['table', 'gallery'] },
      { views: { items: [{ id: 'v1', label: 'Mine' }], selected: 'v2', noneLabel: 'All', onSelect() {} } }]) {
      assert.throws(() => toolbar.update({ ...plain, ...bad }), TypeError)
    }
    toolbar.destroy()
  } finally {
    for (const [key, value] of kept) globalThis[key] = value
    dom.window.close()
  }
})
