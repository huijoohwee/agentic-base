import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true })
Object.assign(globalThis, { window: dom.window, document: dom.window.document })
for (const name of ['HTMLElement', 'SVGElement', 'Element', 'Node', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) globalThis[name] ??= dom.window[name]
const { DASHBOARD_CHART_KINDS, mountDashboardChart } = await import('../packages/views-react/dist/browser-data-view.js')
// The hover panel refuses to open on a page without its stylesheet. jsdom cannot parse the whole file or inherit its tokens, so every element gets
// the hover tokens and the panel's own position from the stylesheet that ships with the charts.
const shipped = readFileSync(new URL('../packages/views-react/dist/browser-data-view.css', import.meta.url), 'utf8')
const [panel = ''] = /\.agentic-hover-panel\[[^\]]*\]\{position:fixed[^}]*\}/u.exec(shipped) ?? []
const sheet = document.createElement('style')
sheet.textContent = `*{${shipped.match(/--agentic-hover-[\w-]+:[^;}]+/gu).join(';')}}${panel}`
document.head.append(sheet)
const SERIES = [{ label: 'North', value: 30, x: 1, detail: 'Two stores' }, { label: 'South', value: 10, x: 4 }, { label: 'West', value: 60, x: 2 }]
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

/** Draw one chart and read its marks. */
async function draw(t, type, series = SERIES, options = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const view = mountDashboardChart(host, { type, series, tone: 'blue', gridEnabled: true, ...options })
  t.after(() => { view.destroy(); host.remove() })
  await settle()
  return { host, view, marks: () => [...host.querySelectorAll('[data-agentic-base-dashboard-chart-hit]')] }
}
const number = (node, name) => Number(node.getAttribute(name))

test('every chart kind names its marks, and a focused mark has the shared selection outline', async t => {
  assert.deepEqual(DASHBOARD_CHART_KINDS, ['line', 'area', 'column', 'bar', 'pie', 'scatter'])
  for (const type of DASHBOARD_CHART_KINDS) {
    const { host, marks } = await draw(t, type)
    const names = { pie: ['North: 30 (30%), Two stores', 'South: 10 (10%)', 'West: 60 (60%)'], scatter: ['North: 1, 30, Two stores', 'South: 4, 10', 'West: 2, 60'] }[type] ?? ['North: 30, Two stores', 'South: 10', 'West: 60']
    assert.deepEqual(marks().map(mark => mark.getAttribute('aria-label')), names, type)
    assert.match(host.querySelector('svg').getAttribute('aria-label'), /^Dashboard [a-z ]+ chart$/u)
    assert.ok(marks().every(mark => mark.getAttribute('tabindex') === '0' && mark.getAttribute('role') === 'button'), type)
    marks()[1].focus(); await settle()
    assert.deepEqual(marks().map(mark => mark.getAttribute('class')), [null, 'agentic-selection-outline', null], type)
    marks()[1].blur(); await settle()
    assert.equal(host.querySelector('.agentic-selection-outline'), null, type)
  }
  assert.doesNotMatch(readFileSync(new URL('../packages/views-react/src/dashboard/DashboardCharts.tsx', import.meta.url), 'utf8'), /outline\s*:/u)
})

test('horizontal bars grow along the bottom axis from zero, and upright bars are unchanged', async t => {
  const bars = ({ host }) => [...host.querySelectorAll('rect[fill^="color-mix"]')]
  const flat = bars(await draw(t, 'bar', [{ label: 'Up', value: 20 }, { label: 'Down', value: -20 }]))
  assert.equal(number(flat[0], 'width'), number(flat[1], 'width'))
  assert.ok(Math.abs(number(flat[1], 'x') + number(flat[1], 'width') - number(flat[0], 'x')) < 0.01, 'both start at zero')
  assert.ok(number(flat[1], 'y') > number(flat[0], 'y'), 'the first row is on top')
  const upright = bars(await draw(t, 'column'))
  assert.ok(number(upright[2], 'height') > number(upright[0], 'height') && number(upright[2], 'x') > number(upright[0], 'x'))
  const { host } = await draw(t, 'bar', [{ label: 'A name that is far too long for the axis', value: 3 }])
  assert.equal(host.querySelector('text[font-size="9"][text-anchor="end"]').textContent, 'A name that i…')
})

test('a pie keeps each color to one slice and says what the last slice holds', async t => {
  const { host, marks, view } = await draw(t, 'pie', Array.from({ length: 12 }, (_, i) => ({ label: `Item ${i + 1}`, value: 12 - i })), { tone: 'rose' })
  const colors = marks().map(mark => mark.getAttribute('fill'))
  assert.deepEqual([marks().length, new Set(colors).size, colors[0]], [8, 8, 'var(--agentic-dashboard-danger)'])
  assert.equal(marks().at(-1).getAttribute('aria-label'), '5 others: 15 (19.2%), Item 8, Item 9, Item 10, Item 11, Item 12')
  view.update({ type: 'pie', tone: 'blue', gridEnabled: true, series: [{ label: 'All', value: 5 }, { label: 'None', value: 0 }] }); await settle()
  assert.deepEqual(marks().map(mark => mark.getAttribute('aria-label')), ['All: 5 (100%)'])
  assert.equal(host.querySelectorAll('g[aria-hidden] text').length, 1)
})

test('a scatter chart places dots by both numbers, without forcing zero into view', async t => {
  const { host, marks } = await draw(t, 'scatter', [{ label: 'a', value: 1000, x: 2020 }, { label: 'b', value: 1010, x: 2024 }])
  const [a, b] = marks()
  assert.ok(number(b, 'cx') > number(a, 'cx') + 150 && number(b, 'cy') < number(a, 'cy') - 50, 'the data fills the plot')
  assert.ok([...host.querySelectorAll('text')].every(text => text.textContent !== '0'))
  const same = await draw(t, 'scatter', [{ label: 'a', value: 7, x: 3 }])
  assert.ok(Number.isFinite(number(same.marks()[0], 'cx')) && Number.isFinite(number(same.marks()[0], 'cy')))
})

test('settings that a kind cannot draw are refused, and the old kinds accept what they did before', () => {
  const host = document.createElement('div'), mount = (type, series) => () => mountDashboardChart(host, { type, series, tone: 'blue', gridEnabled: true })
  assert.throws(mount('donut', SERIES), /Invalid dashboard chart settings/u)
  assert.throws(mount('scatter', [{ label: 'a', value: 1 }]), /needs an x value for every point/u)
  assert.throws(mount('column', [{ label: 'a', value: 1, x: Number.NaN }]), /Invalid dashboard chart point/u)
  assert.throws(mount('pie', [{ label: 'a', value: 4 }, { label: 'b', value: -1 }]), /values above zero and none below/u)
  assert.throws(mount('pie', [{ label: 'a', value: 0 }]), /values above zero and none below/u)
  const view = mount('line', [{ label: 'a', value: -1 }])()
  view.destroy()
})
