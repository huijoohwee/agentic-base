import React from 'react'
import type { ViewModel, ViewRow } from '../kanban/KanbanHostContext'
import { calendarDateLabel, moveCalendarRecord } from './calendarProjection'
import { addCalendarDays, dayInCalendarTimeZone, isValidCalendarTimeZone } from './dates'
import {
  TIMELINE_SCALES, daysBetween, projectTimelineView, resizeTimelineRecord, shiftTimeline,
  type TimelineConfig, type TimelineItem, type TimelineScale,
} from './timelineProjection'
import './calendar.css'
import './timeline.css'

export type TimelineViewProps = {
  view: ViewModel
  config: TimelineConfig
  columnTypesById?: Record<string, string> | null
  canMutate: boolean
  onChangeConfig: (config: TimelineConfig) => void
  onNewRecord?: (seed?: Partial<Record<string, string>>) => void
  onActivateRow?: (rowId: string) => void
  /** Save new date cells after a bar is dragged, resized or moved with Alt and an arrow key. */
  onMoveRecord?: (move: { rowId: string; values: Record<string, string> }) => void
  actionClassName?: string
  inputClassName?: string
}

type Drag = { rowId: string; edge: 'move' | 'end'; originX: number; trackWidth: number; days: number }
const actionClass = 'base-calendar-action inline-flex min-h-10 items-center justify-center rounded border px-2 py-1 text-sm'
const inputClass = 'base-calendar-input min-h-10 min-w-0 rounded border px-2 py-1'
const percent = (share: number) => `${(share * 100).toFixed(4)}%`
const longDay = (day: string) => calendarDateLabel(day, { dateStyle: 'long' })

/** Records as bars on a shared time axis. Dates are read and moved by the calendar's rules. */
export const TimelineView = React.memo(function TimelineView(props: TimelineViewProps) {
  const { view, config, columnTypesById } = props
  const projection = React.useMemo(() => projectTimelineView(view, config), [view, config])
  const [selectedRowId, setSelectedRowId] = React.useState<string | null>(null)
  const [drag, setDrag] = React.useState<Drag | null>(null)
  const [message, setMessage] = React.useState('')
  const root = React.useRef<HTMLElement>(null)
  const dragged = React.useRef(false)
  const refocusRowId = React.useRef<string | null>(null)
  const titleIndex = view.columns.findIndex(column => column.id === view.titleColumnId)
  const titleFor = (row: ViewRow) => String(row.cells[titleIndex] ?? '').trim() || 'Untitled'
  const { range } = projection
  const isDate = (id: string | null) => Boolean(id) && (!columnTypesById || columnTypesById[id ?? ''] === 'date')
  const canMove = props.canMutate && Boolean(props.onMoveRecord) && isDate(config.startColumnId) && (!config.endColumnId || isDate(config.endColumnId))
  const canResize = canMove && Boolean(config.endColumnId)
  const canCreate = props.canMutate && Boolean(props.onNewRecord) && isDate(config.startColumnId)
  const today = isValidCalendarTimeZone(config.timeZone) ? dayInCalendarTimeZone(Date.now(), config.timeZone) : ''
  const todayShown = Boolean(range && today >= range.from && today <= range.to)

  React.useEffect(() => {
    const rowId = refocusRowId.current
    if (!rowId) return
    refocusRowId.current = null
    Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button[data-timeline-record]') ?? []).find(item => item.dataset.timelineRecord === rowId)?.focus()
  }, [view])

  const save = (item: TimelineItem, edge: Drag['edge'], days: number, refocus = false) => {
    if (!days || !(edge === 'end' ? canResize : canMove)) return
    const target = addCalendarDays(edge === 'end' ? item.lastDay : item.firstDay, days)
    const values = edge === 'end' ? resizeTimelineRecord(view, config, item.row, target) : moveCalendarRecord(view, config, item.row, item.firstDay, target)
    if (!values) { setMessage(`${titleFor(item.row)} cannot move to ${longDay(target)}`); return }
    if (refocus) refocusRowId.current = item.row.id
    setMessage(edge === 'end' ? `${titleFor(item.row)} now ends ${longDay(target)}` : `Moved ${titleFor(item.row)} to ${longDay(target)}`)
    props.onMoveRecord?.({ rowId: item.row.id, values })
  }
  const pointerDays = (event: React.PointerEvent, current: Drag) => Math.round((event.clientX - current.originX) / current.trackWidth * (range?.days ?? 0))
  const startDrag = (event: React.PointerEvent<HTMLElement>, item: TimelineItem) => {
    dragged.current = false
    // A finger scrolls the timeline. Mouse and pen move the bar.
    if (!canMove || event.button !== 0 || event.pointerType === 'touch') return
    const edge = (event.target as Element).closest?.('[data-timeline-end]') ? 'end' : 'move'
    const trackWidth = event.currentTarget.parentElement?.getBoundingClientRect().width ?? 0
    if (!trackWidth) return
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setDrag({ rowId: item.row.id, edge, originX: event.clientX, trackWidth, days: 0 })
  }
  const bar = (item: TimelineItem) => {
    const active = drag?.rowId === item.row.id ? drag : null, shift = active && range ? active.days / range.days : 0
    const width = Math.max(1 / (range?.days ?? 1), item.width + (active?.edge === 'end' ? shift : 0))
    const dates = item.firstDay === item.lastDay ? longDay(item.firstDay) : `${longDay(item.firstDay)} to ${longDay(item.lastDay)}`
    return <button type="button" className="base-timeline-bar" data-timeline-record={item.row.id} aria-pressed={selectedRowId === item.row.id}
      data-starts-before={item.startsBefore || undefined} data-ends-after={item.endsAfter || undefined} data-dragging={active ? '' : undefined} data-movable={canMove || undefined}
      style={{ insetInlineStart: percent(item.at + (active?.edge === 'move' ? shift : 0)), inlineSize: percent(width) }}
      aria-label={`Open record: ${titleFor(item.row)}, ${dates}`} title={`${titleFor(item.row)} · ${dates}`}
      aria-keyshortcuts={canMove ? `Alt+ArrowLeft Alt+ArrowRight${canResize ? ' Alt+Shift+ArrowLeft Alt+Shift+ArrowRight' : ''}` : undefined}
      onPointerDown={event => startDrag(event, item)}
      onPointerMove={active ? event => {
        const days = pointerDays(event, active)
        if (days === active.days) return
        dragged.current = true
        setDrag({ ...active, days })
      } : undefined}
      onPointerUp={active ? event => { setDrag(null); save(item, active.edge, pointerDays(event, active)) } : undefined}
      onPointerCancel={active ? () => setDrag(null) : undefined}
      onKeyDown={event => {
        dragged.current = false
        if (event.key === 'Escape' && active) { event.preventDefault(); setDrag(null); return }
        const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
        if (!step || !canMove || !(event.altKey || event.metaKey)) return
        event.preventDefault()
        save(item, event.shiftKey ? 'end' : 'move', step, true)
      }}
      onClick={() => {
        // Letting go after a drag also clicks. That click is not a request to open the record.
        if (dragged.current) { dragged.current = false; return }
        setSelectedRowId(item.row.id)
        props.onActivateRow?.(item.row.id)
      }}>
      <span aria-hidden="true">{titleFor(item.row)}</span>
      {canResize && !item.endsAfter && <span data-timeline-end="" aria-hidden="true" />}
    </button>
  }
  const showDate = (day: string) => props.onChangeConfig({ ...config, from: day })
  const plainList = (label: string, rows: readonly { row: ViewRow; note?: string; open: () => void }[]) => <details>
    <summary className="cursor-pointer p-2">{label} ({rows.length})</summary>
    <ol className="m-0 space-y-1 p-0" aria-label={`${label} records`}>{rows.map(({ row, note, open }) => <li key={row.id} className="list-none min-w-0">
      <button type="button" className="base-calendar-record" aria-label={`${note ? 'Show' : 'Open'} record: ${titleFor(row)}${note ? `, ${note}` : ''}`} onClick={open}>{titleFor(row)}{note && ` · ${note}`}</button>
    </li>)}</ol>
  </details>
  const activate = (row: ViewRow) => () => { setSelectedRowId(row.id); props.onActivateRow?.(row.id) }
  const action = props.actionClassName ?? actionClass, input = props.inputClassName ?? inputClass
  const previous = shiftTimeline(config.from, config.scale, -1), next = shiftTimeline(config.from, config.scale, 1)
  // One line per mark, drawn once as a background so that a long list adds no elements.
  const gridlines = range && `linear-gradient(to right, ${range.ticks.slice(1).flatMap(({ at }) => [
    `transparent ${percent(at)}`, `var(--agentic-base-border) ${percent(at)} calc(${percent(at)} + 1px)`, `transparent calc(${percent(at)} + 1px)`]).join(', ')})`

  return <section ref={root} aria-label="Timeline view" className="base-data-calendar base-data-timeline min-w-0 space-y-3 p-2">
    <p role="status" className="base-calendar-status">{message}</p>
    <header className="base-calendar-navigation">
      <p className="base-timeline-range">{range ? `${longDay(range.from)} – ${longDay(range.to)}` : 'Timeline'}</p>
      <label className="text-xs">Starts<input className={input} type="date" aria-label="Timeline start" value={config.from}
        onChange={event => { if (event.target.value) showDate(event.target.value) }} /></label>
      <label className="text-xs">Shows<select className={input} aria-label="Timeline scale" value={config.scale}
        onChange={event => props.onChangeConfig({ ...config, scale: event.target.value as TimelineScale })}>
        {Object.entries(TIMELINE_SCALES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <nav aria-label="Timeline navigation" className="flex items-center gap-1">
        <button type="button" className={action} aria-label="Earlier dates" disabled={previous === config.from} onClick={() => showDate(previous)}>‹</button>
        <button type="button" className={action} disabled={!today} onClick={() => showDate(today)}>Today</button>
        <button type="button" className={action} aria-label="Later dates" disabled={next === config.from} onClick={() => showDate(next)}>›</button>
      </nav>
      {canCreate && range && <button type="button" className={action} onClick={() => props.onNewRecord?.({
        [view.titleColumnId]: 'Untitled', [config.startColumnId ?? '']: todayShown ? today : range.from })}>New record</button>}
      <output aria-label="Display timezone" className="text-xs">{config.timeZone}</output>
    </header>
    {!config.startColumnId && <p role="status">Choose a start date column to place records on the timeline.</p>}
    {projection.error && <p role="alert">{projection.error}</p>}
    {range && <section className="overflow-x-auto" aria-label="Timeline records">
      <table className="base-timeline-grid" aria-label={`Timeline ${range.from} to ${range.to}`}>
        <thead><tr><th scope="col">Record</th><th scope="col"><div className="base-timeline-axis">
          {range.ticks.map(tick => <time key={tick.date} dateTime={tick.date} style={{ insetInlineStart: percent(tick.at) }}>{tick.label}</time>)}
        </div></th></tr></thead>
        {projection.groups.map(group => <tbody key={group.key}>
          {group.label !== null && <tr className="base-timeline-group"><th scope="rowgroup" colSpan={2}>{group.label} <span>{group.items.length}</span></th></tr>}
          {group.items.map(item => <tr key={item.row.id}><th scope="row" title={titleFor(item.row)}>{titleFor(item.row)}</th>
            <td><div className="base-timeline-track" style={{ backgroundImage: gridlines ?? undefined }}>
              {todayShown && <span className="base-timeline-today" aria-hidden="true" style={{ insetInlineStart: percent((daysBetween(range.from, today) + .5) / range.days) }} />}
              {bar(item)}
            </div></td></tr>)}
        </tbody>)}
      </table>
      {!projection.groups.length && Boolean(config.startColumnId) && <p className="p-2 text-xs">No records between these dates.</p>}
    </section>}
    {Boolean(projection.outside.length) && plainList('Other dates', projection.outside.map(({ row, firstDay }) => ({ row, note: longDay(firstDay), open: () => showDate(firstDay) })))}
    {plainList('Unscheduled', projection.unscheduled.map(row => ({ row, open: activate(row) })))}
    {Boolean(projection.invalid.length) && plainList('Invalid dates', projection.invalid.map(({ row }) => ({ row, open: activate(row) })))}
  </section>
})
