import type { ViewModel, ViewRow } from '../kanban/KanbanHostContext'
import { addCalendarDays, dayInCalendarTimeZone, isValidCalendarTimeZone, parseCalendarDate } from './dates'

export type CalendarConfig = { startColumnId: string | null; endColumnId: string | null; timeZone: string; month: string }
export type CalendarDay = { date: string; inMonth: boolean; rows: ViewRow[] }
export type CalendarProjection = { days: CalendarDay[]; unscheduled: ViewRow[]; invalid: { row: ViewRow; reason: string }[]; error: string | null }

export const CALENDAR_PAGE_SIZE = 20
export const CALENDAR_DAY_PREVIEW_SIZE = 3

export function defaultCalendarConfig(): CalendarConfig {
  return { startColumnId: null, endColumnId: null, timeZone: 'UTC', month: new Date().toISOString().slice(0, 7) }
}

export function shiftCalendarMonth(month: string, amount: number): string {
  const value = new Date(`${month}-01T00:00:00Z`)
  if (!Number.isFinite(value.getTime())) return month
  value.setUTCMonth(value.getUTCMonth() + amount)
  const next = value.toISOString().slice(0, 7)
  return /^\d{4}-\d{2}$/.test(next) ? next : month
}

export function calendarMonthDays(month: string): CalendarDay[] {
  const first = `${month}-01`
  if (!parseCalendarDate(first)) return []
  const start = Date.parse(`${first}T00:00:00Z`) - new Date(`${first}T00:00:00Z`).getUTCDay() * 86_400_000
  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start + index * 86_400_000).toISOString().slice(0, 10)
    return { date, inMonth: date.startsWith(month), rows: [] }
  })
}

export function visibleCalendarDays(days: CalendarDay[]): CalendarDay[] {
  const last = days.reduce((index, day, current) => day.inMonth ? current : index, -1)
  return days.slice(0, Math.ceil((last + 1) / 7) * 7)
}

export function calendarDateLabel(date: string, options: Intl.DateTimeFormatOptions, locale?: string): string {
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`))
}

/**
 * The date cells that move a record from one day to another. A span keeps its length, and `from: null` schedules a
 * record that has no start. Timestamps return null: a day alone cannot say which time they should move to.
 */
export function moveCalendarRecord(view: ViewModel, config: Pick<CalendarConfig, 'startColumnId' | 'endColumnId'>, row: ViewRow, from: string | null, to: string): Record<string, string> | null {
  const read = (id: string | null) => String(row.cells[view.columns.findIndex(column => column.id === id)] ?? '').trim()
  const startRaw = read(config.startColumnId), endRaw = config.endColumnId ? read(config.endColumnId) : ''
  if (!config.startColumnId || !parseCalendarDate(to) || from === to) return null
  if (!startRaw) return from === null ? { [config.startColumnId]: to } : null
  const start = parseCalendarDate(startRaw), end = endRaw ? parseCalendarDate(endRaw) : null, day = from ? parseCalendarDate(from) : null
  if (start?.kind !== 'civil' || !day || (endRaw && end?.kind !== 'civil')) return null
  const shift = Math.round((Date.parse(`${to}T00:00:00Z`) - day.value) / 86_400_000)
  const next: Record<string, string> = { [config.startColumnId]: addCalendarDays(start.day, shift) }
  if (config.endColumnId && end) next[config.endColumnId] = addCalendarDays(end.day, shift)
  return Object.values(next).every(value => parseCalendarDate(value)) ? next : null
}

export type RecordSpan = { firstDay: string; lastDay: string }
type SpanReading = { span: RecordSpan } | { unscheduled: true } | { reason: string }

/** Read one record's dates as whole days. The calendar and the timeline place records by this one rule. */
export function readRecordSpan(row: ViewRow, startIndex: number, endIndex: number, timeZone: string): SpanReading {
  const startRaw = String(row.cells[startIndex] ?? '').trim()
  const endRaw = endIndex < 0 ? '' : String(row.cells[endIndex] ?? '').trim()
  if (!startRaw) return { unscheduled: true }
  const start = parseCalendarDate(startRaw)
  const end = endRaw ? parseCalendarDate(endRaw) : null
  if (!start || (endRaw && !end)) return { reason: 'Use YYYY-MM-DD or an RFC3339 timestamp with offset.' }
  if (end && (end.kind !== start.kind || end.value < start.value)) return { reason: 'End must use the same date format and be on or after start.' }
  const firstDay = start.kind === 'civil' ? start.day : dayInCalendarTimeZone(start.value, timeZone)
  const lastDay = !end ? firstDay : end.kind === 'civil' ? end.day
    : dayInCalendarTimeZone(end.value > start.value ? end.value - 1 : end.value, timeZone)
  return { span: { firstDay, lastDay } }
}

export function projectCalendarView(view: ViewModel, config: CalendarConfig): CalendarProjection {
  const result: CalendarProjection = { days: [], unscheduled: [], invalid: [], error: null }
  if (!parseCalendarDate(`${config.month}-01`) || !isValidCalendarTimeZone(config.timeZone)) {
    return { ...result, error: 'Choose a valid month and display timezone.' }
  }
  result.days = calendarMonthDays(config.month)
  const startIndex = view.columns.findIndex(column => column.id === config.startColumnId)
  const endIndex = view.columns.findIndex(column => column.id === config.endColumnId)
  if (startIndex < 0) return result
  for (const row of view.rows) {
    const reading = readRecordSpan(row, startIndex, endIndex, config.timeZone)
    if ('unscheduled' in reading) result.unscheduled.push(row)
    else if ('reason' in reading) result.invalid.push({ row, reason: reading.reason })
    else for (const day of result.days) if (day.date >= reading.span.firstDay && day.date <= reading.span.lastDay) day.rows.push(row)
  }
  return result
}
