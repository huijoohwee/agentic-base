import type { ViewModel, ViewRow } from '../kanban/KanbanHostContext'
import { projectDataViewGroups } from '../kanban/grouping'
import { calendarDateLabel, readRecordSpan, shiftCalendarMonth, type CalendarConfig, type RecordSpan } from './calendarProjection'
import { addCalendarDays, isValidCalendarTimeZone, parseCalendarDate } from './dates'

/** How much time one screen shows. Each scale opens on a whole week or month, so its marks fall on round dates. */
export const TIMELINE_SCALES = { weeks: '6 weeks', months: '3 months', year: '1 year' } as const
export type TimelineScale = keyof typeof TIMELINE_SCALES
export type TimelineConfig = Omit<CalendarConfig, 'month'> & { groupColumnId: string | null; from: string; scale: TimelineScale }
export type TimelineRange = { from: string; to: string; days: number; ticks: { date: string; at: number; label: string }[] }
/** `at` and `width` are shares of the shown range, from 0 to 1. */
export type TimelineItem = RecordSpan & { row: ViewRow; at: number; width: number; startsBefore: boolean; endsAfter: boolean }
export type TimelineProjection = {
  range: TimelineRange | null
  groups: { key: string; label: string | null; items: TimelineItem[] }[]
  unscheduled: ViewRow[]
  invalid: { row: ViewRow; reason: string }[]
  outside: (RecordSpan & { row: ViewRow })[]
  error: string | null
}

export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
const monthsShown: Record<Exclude<TimelineScale, 'weeks'>, number> = { months: 3, year: 12 }

export function timelineRange(from: string, scale: TimelineScale): TimelineRange | null {
  if (!parseCalendarDate(from) || !Object.hasOwn(TIMELINE_SCALES, scale)) return null
  const first = scale === 'weeks' ? addCalendarDays(from, -new Date(`${from}T00:00:00Z`).getUTCDay()) : `${from.slice(0, 7)}-01`
  const after = scale === 'weeks' ? addCalendarDays(first, 42) : `${shiftCalendarMonth(first.slice(0, 7), monthsShown[scale])}-01`
  // The first and last supported years have no whole range on one side.
  if (!parseCalendarDate(first) || !parseCalendarDate(after) || after <= first) return null
  const days = daysBetween(first, after)
  const ticks: TimelineRange['ticks'] = []
  for (let date = first; date < after; date = scale === 'year' ? `${shiftCalendarMonth(date.slice(0, 7), 1)}-01` : addCalendarDays(date, 7)) {
    ticks.push({ date, at: daysBetween(first, date) / days,
      label: calendarDateLabel(date, scale === 'year' ? { month: 'short' } : { day: 'numeric', month: 'short' }) })
  }
  return { from: first, to: addCalendarDays(after, -1), days, ticks }
}

/** The start of the range before (-1) or after (1) this one. Unchanged at the edge of the supported years. */
export function shiftTimeline(from: string, scale: TimelineScale, direction: -1 | 1): string {
  const range = timelineRange(from, scale)
  if (!range) return from
  const next = scale === 'weeks' ? addCalendarDays(range.from, direction * 42) : `${shiftCalendarMonth(range.from.slice(0, 7), direction * monthsShown[scale])}-01`
  return timelineRange(next, scale) ? next : from
}

export function projectTimelineView(view: ViewModel, config: TimelineConfig): TimelineProjection {
  const result: TimelineProjection = { range: null, groups: [], unscheduled: [], invalid: [], outside: [], error: null }
  const range = isValidCalendarTimeZone(config.timeZone) ? timelineRange(config.from, config.scale) : null
  if (!range) return { ...result, error: 'Choose a valid start date, scale and display timezone.' }
  result.range = range
  const startIndex = view.columns.findIndex(column => column.id === config.startColumnId)
  const endIndex = view.columns.findIndex(column => column.id === config.endColumnId)
  if (startIndex < 0) return result
  const items = new Map<string, TimelineItem>()
  for (const row of view.rows) {
    const reading = readRecordSpan(row, startIndex, endIndex, config.timeZone)
    if ('unscheduled' in reading) { result.unscheduled.push(row); continue }
    if ('reason' in reading) { result.invalid.push({ row, reason: reading.reason }); continue }
    const { firstDay, lastDay } = reading.span
    if (lastDay < range.from || firstDay > range.to) { result.outside.push({ row, firstDay, lastDay }); continue }
    const startsBefore = firstDay < range.from, endsAfter = lastDay > range.to
    const shownFirst = startsBefore ? range.from : firstDay, shownLast = endsAfter ? range.to : lastDay
    items.set(row.id, { row, firstDay, lastDay, startsBefore, endsAfter,
      at: daysBetween(range.from, shownFirst) / range.days, width: (daysBetween(shownFirst, shownLast) + 1) / range.days })
  }
  const pick = (rows: readonly ViewRow[]) => rows.flatMap(row => items.get(row.id) ?? [])
  result.groups = (config.groupColumnId
    ? projectDataViewGroups(view, config.groupColumnId, 'Ungrouped').map(group => ({ key: group.key, label: group.label as string | null, items: pick(group.rows) }))
    : [{ key: 'all', label: null, items: pick(view.rows) }]).filter(group => group.items.length)
  return result
}

/** The end cell after moving a record's last day. Null without an end column, for timestamps, or before the start. */
export function resizeTimelineRecord(view: ViewModel, config: Pick<TimelineConfig, 'startColumnId' | 'endColumnId'>, row: ViewRow, lastDay: string): Record<string, string> | null {
  const read = (id: string | null) => String(row.cells[view.columns.findIndex(column => column.id === id)] ?? '').trim()
  if (!config.endColumnId || !parseCalendarDate(lastDay)) return null
  const start = parseCalendarDate(read(config.startColumnId)), endRaw = read(config.endColumnId)
  if (start?.kind !== 'civil' || (endRaw && parseCalendarDate(endRaw)?.kind !== 'civil') || lastDay < start.day || lastDay === (endRaw || start.day)) return null
  return { [config.endColumnId]: lastDay }
}
