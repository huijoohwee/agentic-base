import React from 'react'
import { mountBrowserView } from './mountBrowserView'
import { TableHostProvider } from '../table/TableHostContext'
import { KanbanHostProvider, KanbanView } from '../kanban/KanbanView'
import { browserKanbanHost } from './BrowserKanbanHost'
import { CalendarView } from '../calendar/CalendarView'
import { parseCalendarDate, isValidCalendarTimeZone } from '../calendar/dates'
import type { CalendarConfig } from '../calendar/calendarProjection'
import { TimelineView } from '../calendar/TimelineView'
import { timelineRange, type TimelineConfig } from '../calendar/timelineProjection'
import { TableView } from '../table/TableView'
import { MultiDimTableView } from '../table/MultiDimTableView'
import { createBaseTableHost } from '../table/BaseTableHost'
import { readBaseDataViewCellPaddingClassName, readBaseDataViewHeaderPaddingClassName } from '../table/dataViewDensity'
import type { ViewColumnKind, ViewModel } from '../kanban/KanbanHostContext'
import type { ViewColumnType } from '../table/ViewColumnType'

export const DATA_VIEW_BROWSER_LIMITS = Object.freeze({
  columns: 64,
  rows: 1000,
  cellChars: 4096,
  idChars: 128,
  labelChars: 256,
  payloadBytes: 196608,
  options: 64,
})

/** Column kinds a cell editor needs to know about. Values are still literal text. */
const typedKinds = ['number', 'date', 'checkbox'] as const
const columnKinds: readonly string[] = ['text', 'select', 'multi-select', ...typedKinds]
const layouts: readonly string[] = ['table', 'multiDimensional', 'kanban', 'calendar', 'timeline']

export type DataViewBrowserState = {
  columns: readonly { id: string; name: string; kind?: ViewColumnKind | typeof typedKinds[number]; format?: 'code-list'; options?: readonly string[] }[]
  rows: readonly { id: string; cells: readonly string[]; depth?: number; readOnly?: boolean }[]
  wrapText?: boolean
  selectedRowId?: string | null
  revealSelection?: boolean
  selectedRowIds?: readonly string[]
  onEditField?: (columnId: string) => void
  onActivateRow?: (rowId: string) => void
  onDeselectRow?: (rowId: string) => void
  onSelectionChange?: (selectedRowIds: string[]) => void
  onOrientationChange?: (orientation: 'rows' | 'columns') => void
  layout?: 'table' | 'multiDimensional' | 'kanban' | 'calendar' | 'timeline'
  groupByColumnId?: string
  calendar?: { startColumnId: string; endColumnId?: string | null; month: string; timeZone?: string }
  /** Receives the next calendar settings when the reader changes the month. */
  onCalendarChange?: (calendar: CalendarConfig) => void
  timeline?: Pick<TimelineConfig, 'from'> & { startColumnId: string; endColumnId?: string | null; groupColumnId?: string | null; scale?: TimelineConfig['scale']; timeZone?: string }
  /** Receives the next timeline settings when the reader changes the dates or the scale. */
  onTimelineChange?: (timeline: TimelineConfig) => void
  /** Turns on editing. The host checks and saves the values, then calls `update`; the view never keeps its own copy. */
  onEditCells?: (edit: { rowId: string; values: Record<string, string> }) => void
  /** Offers new records. The values hold what the reader already chose, such as a board lane or a day. */
  onCreateRow?: (values: Record<string, string>) => void
  orientation?: 'rows' | 'columns'
  ariaLabel?: string
}
export type DataViewBrowserHandle = { update: (next: DataViewBrowserState) => void; destroy: () => void }

function snapshot(input: DataViewBrowserState): DataViewBrowserState {
  if (!input || typeof input !== 'object') throw new TypeError('Data view state must be an object.')
  const string = (value: unknown, max: number, label: string, nonempty = false): string => {
    if (typeof value !== 'string' || value.length > max || (nonempty && !value.trim()) || value.includes('\u0000')) {
      throw new TypeError(`Invalid data view ${label}.`)
    }
    return value
  }
  const limits = DATA_VIEW_BROWSER_LIMITS
  if (!Array.isArray(input.columns) || !input.columns.length || input.columns.length > limits.columns) throw new RangeError('Data view column limit exceeded.')
  if (!Array.isArray(input.rows) || input.rows.length > limits.rows) throw new RangeError('Data view row limit exceeded.')
  const fieldIds = new Set<string>()
  const recordIds = new Set<string>()
  let characters = 0
  const bounded = (value: string) => {
    characters += value.length
    if (characters > limits.payloadBytes) throw new RangeError('Data view payload limit exceeded.')
    return value
  }
  const columns = (input.columns as DataViewBrowserState['columns']).map(column => {
    const id = bounded(string(column?.id, limits.idChars, 'column ID', true))
    if (fieldIds.has(id)) throw new TypeError('Duplicate data view column ID.')
    fieldIds.add(id)
    const kind = column?.kind ?? 'text'
    if (!columnKinds.includes(kind)) throw new TypeError('Invalid data view column kind.')
    const format = column.format
    if (format !== undefined && (format !== 'code-list' || kind !== 'text')) throw new TypeError('Invalid data view text format.')
    const options = column.options
    if (options !== undefined && (!Array.isArray(options) || options.length > limits.options || (kind !== 'select' && kind !== 'multi-select'))) {
      throw new TypeError('Invalid data view column options.')
    }
    return { id, name: bounded(string(column?.name, limits.labelChars, 'column name', true)), kind, format,
      ...(options ? { options: options.map(option => bounded(string(option, limits.labelChars, 'column option', true))) } : {}) }
  })
  const rows = (input.rows as DataViewBrowserState['rows']).map(row => {
    const id = bounded(string(row?.id, limits.idChars, 'row ID', true))
    if (recordIds.has(id)) throw new TypeError('Duplicate data view row ID.')
    recordIds.add(id)
    if (!Array.isArray(row?.cells) || row.cells.length !== columns.length) throw new TypeError('Data view cells must match columns.')
    const depth = row.depth
    if (depth !== undefined && (!Number.isInteger(depth) || depth < 1 || depth > 8)) throw new RangeError('Invalid data view row depth.')
    if (row.readOnly !== undefined && typeof row.readOnly !== 'boolean') throw new TypeError('Invalid data view row setting.')
    return { id, cells: row.cells.map(cell => bounded(string(cell, limits.cellChars, 'cell'))), ...(depth === undefined ? {} : { depth }), ...(row.readOnly ? { readOnly: true } : {}) }
  })
  const rowDepths = rows.flatMap(row => row.depth === undefined ? [] : [row.depth])
  if (rowDepths.length && rowDepths[0] !== 1) throw new RangeError('The first hierarchical data view row must start at depth 1.')
  if (rowDepths.some((depth, index) => index > 0 && depth > rowDepths[index - 1]! + 1)) {
    throw new RangeError('Data view row depth cannot skip a hierarchy level.')
  }
  if (rowDepths.length && fieldIds.has('__agentic_base_level')) throw new TypeError('Data view column ID is reserved for hierarchy state.')
  const orientation = input.orientation ?? 'rows'
  if (orientation !== 'rows' && orientation !== 'columns') throw new TypeError('Invalid data view orientation.')
  const layout = input.layout ?? 'table'
  if (!layouts.includes(layout)) throw new TypeError('Invalid data view layout.')
  const groupByColumnId = input.groupByColumnId
  if (layout === 'kanban' ? !fieldIds.has(groupByColumnId ?? '') : groupByColumnId !== undefined) throw new TypeError('Kanban requires a declared grouping column.')
  const calendar = input.calendar && {
    startColumnId: input.calendar.startColumnId, endColumnId: input.calendar.endColumnId ?? null,
    month: input.calendar.month, timeZone: input.calendar.timeZone ?? 'UTC',
  }
  if (Boolean(calendar) !== (layout === 'calendar')) throw new TypeError('Calendar settings and the calendar layout must be provided together.')
  if (calendar && (!fieldIds.has(calendar.startColumnId) || (calendar.endColumnId !== null && !fieldIds.has(calendar.endColumnId))
    || calendar.startColumnId === calendar.endColumnId || typeof calendar.month !== 'string' || !parseCalendarDate(`${calendar.month}-01`)
    || !isValidCalendarTimeZone(calendar.timeZone))) throw new TypeError('Invalid calendar settings.')
  if (calendar && typeof input.onCalendarChange !== 'function') throw new TypeError('A calendar requires a month callback.')
  const timeline = input.timeline && {
    startColumnId: input.timeline.startColumnId, endColumnId: input.timeline.endColumnId ?? null, groupColumnId: input.timeline.groupColumnId ?? null,
    from: input.timeline.from, scale: input.timeline.scale ?? 'months', timeZone: input.timeline.timeZone ?? 'UTC',
  }
  if (Boolean(timeline) !== (layout === 'timeline')) throw new TypeError('Timeline settings and the timeline layout must be provided together.')
  if (timeline && ([timeline.startColumnId, timeline.endColumnId, timeline.groupColumnId].some(id => id !== null && !fieldIds.has(id))
    || timeline.startColumnId === timeline.endColumnId || typeof timeline.from !== 'string' || !timelineRange(timeline.from, timeline.scale)
    || !isValidCalendarTimeZone(timeline.timeZone))) throw new TypeError('Invalid timeline settings.')
  if (timeline && typeof input.onTimelineChange !== 'function') throw new TypeError('A timeline requires a date callback.')
  if (input.onEditCells !== undefined && typeof input.onEditCells !== 'function') throw new TypeError('Invalid data view edit callback.')
  if (input.onCreateRow !== undefined && (typeof input.onCreateRow !== 'function' || !input.onEditCells)) throw new TypeError('Creating rows requires an edit callback.')
  if (input.onOrientationChange !== undefined && typeof input.onOrientationChange !== 'function') throw new TypeError('Invalid data view orientation callback.')
  if (input.onOrientationChange !== undefined && layout !== 'multiDimensional') throw new TypeError('Orientation changes require the multi-dimensional layout.')
  const ariaLabel = string(input.ariaLabel ?? 'Table view', limits.labelChars, 'label', true)
  const selectedRowId = input.selectedRowId == null ? input.selectedRowId : string(input.selectedRowId, limits.idChars, 'selection', true)
  if (selectedRowId != null && !recordIds.has(selectedRowId)) throw new TypeError('Selected data view record does not exist.')
  if ((input.selectedRowIds === undefined) !== (input.onSelectionChange === undefined)) throw new TypeError('Row selection IDs and callback must be provided together.')
  if (input.onSelectionChange !== undefined && typeof input.onSelectionChange !== 'function') throw new TypeError('Invalid data view selection callback.')
  if (input.selectedRowIds !== undefined && !Array.isArray(input.selectedRowIds)) throw new TypeError('Row selection IDs must be an array.')
  const selectedRowIds = input.selectedRowIds?.map(rowId => string(rowId, limits.idChars, 'selection', true))
  if (selectedRowIds) {
    const selectedIds = new Set<string>()
    for (const rowId of selectedRowIds) {
      if (!recordIds.has(rowId)) throw new TypeError('Selected data view record does not exist.')
      if (selectedIds.has(rowId)) throw new TypeError('Duplicate selected data view record.')
      selectedIds.add(rowId)
    }
  }
  if (input.onEditField !== undefined && typeof input.onEditField !== 'function') throw new TypeError('Invalid field editor callback.')
  if (input.onActivateRow !== undefined && typeof input.onActivateRow !== 'function') throw new TypeError('Invalid data view activation callback.')
  if (input.onDeselectRow !== undefined && typeof input.onDeselectRow !== 'function') throw new TypeError('Invalid data view deselection callback.')
  if (input.wrapText !== undefined && typeof input.wrapText !== 'boolean') throw new TypeError('Invalid text wrapping option.')
  const revealSelection = input.revealSelection ?? false
  if (typeof revealSelection !== 'boolean' || (revealSelection && (layout !== 'table' || !selectedRowId || selectedRowIds || !input.onActivateRow))) {
    throw new TypeError('Revealing a record requires one selected, activatable table row.')
  }
  const state = { columns, rows, wrapText: input.wrapText, layout, groupByColumnId, ...(calendar ? { calendar } : {}), ...(timeline ? { timeline } : {}), orientation, ariaLabel, selectedRowId, selectedRowIds, revealSelection }
  if (new TextEncoder().encode(JSON.stringify(state)).byteLength > limits.payloadBytes) throw new RangeError('Data view payload limit exceeded.')
  return { ...state, onEditField: input.onEditField, onActivateRow: input.onActivateRow, onDeselectRow: input.onDeselectRow, onSelectionChange: input.onSelectionChange, onOrientationChange: input.onOrientationChange,
    onCalendarChange: input.onCalendarChange, onTimelineChange: input.onTimelineChange, onEditCells: input.onEditCells, onCreateRow: input.onCreateRow }
}

const browserTableHost = createBaseTableHost({
  themeTokens: {
    table: { headerBg: 'agentic-base-table-header', text: 'agentic-base-table-text', cellBorder: 'agentic-base-table-border', rowHoverHighlight: 'agentic-base-table-row-hover' },
    text: { primary: 'agentic-base-text-primary', secondary: 'agentic-base-text-secondary', tertiary: 'agentic-base-text-tertiary' },
    button: { hoverBg: 'agentic-base-button-hover' },
    panel: { border: 'agentic-base-panel-border' },
    icon: { color: 'agentic-base-icon-color' },
  },
  styles: {
    actionRowClass: 'agentic-base-action-row', compactGlyphClass: 'agentic-base-compact-glyph', dataViewMenuPanelClass: 'agentic-base-menu-panel',
    dataViewTableFrameClass: 'agentic-base-data-view agentic-form-controls', dataViewTableProgressClass: 'agentic-base-progress', dataViewTableValueClass: 'agentic-base-data-table-value',
    elementRowClass: 'agentic-base-element-row', inlineElementRowClass: 'agentic-base-inline-element-row', menuIconActionClass: 'agentic-base-menu-icon-action',
    textTruncateClass: 'agentic-base-text-truncate', toolbarRowScrollClass: 'agentic-base-toolbar-row-scroll', stickyHeaderClass: 'agentic-base-data-table-sticky-header',
  },
  helpers: {
    readHeaderPaddingClassName: () => readBaseDataViewHeaderPaddingClassName('comfortable'),
    readTablePaddingClassName: () => readBaseDataViewCellPaddingClassName('comfortable'),
    readFieldLineClassName: (mode: string) => mode === 'flex' ? 'agentic-base-data-field-wrap' : 'agentic-base-data-field-text',
  },
})

function BrowserDataView({ state, target }: { state: DataViewBrowserState; target: HTMLElement }) {
  React.useLayoutEffect(() => {
    if (!state.revealSelection) return
    const row = target.querySelector<HTMLElement>('tbody tr[aria-selected="true"]')
    row?.focus({ preventScroll: true })
    row?.scrollIntoView?.({ block: 'center' })
  }, [state, target])
  const hasHierarchy = state.rows.some(row => row.depth !== undefined)
  const typed = state.columns.filter(column => (typedKinds as readonly unknown[]).includes(column.kind))
  const columns: ViewModel['columns'] = state.columns.map(column => ({ id: column.id, name: column.name, format: column.format,
    kind: typed.includes(column) ? 'text' : column.kind as ViewColumnKind ?? 'text', ...(column.options ? { options: [...column.options] } : {}) }))
  if (hasHierarchy) columns.push({ id: '__agentic_base_level', name: 'Level', kind: 'text' })
  const view: ViewModel = {
    columns,
    rows: state.rows.map(row => ({
      id: row.id,
      cells: hasHierarchy ? [...row.cells, row.depth ? `L${row.depth}` : ''] : [...row.cells],
    })),
    titleColumnId: columns[0]!.id,
    groupByColumnId: state.groupByColumnId ?? null,
  }
  const { calendar, timeline, onEditCells, onCreateRow } = state
  // The pivoted table shows records as columns, where the shared cell editors do not apply.
  const canMutate = Boolean(onEditCells) && !(state.layout === 'multiDimensional' && state.orientation === 'columns')
  const columnTypesById = Object.fromEntries(typed.map(column => [column.id, column.kind as ViewColumnType]))
  const readOnlyRowIds = new Set(state.rows.filter(row => row.readOnly).map(row => row.id))
  // Every layout saves through here, so an unchanged value or a read-only row never reaches the host.
  const editCells = ({ rowId, values }: { rowId: string; values: Record<string, string> }) => {
    if (!onEditCells) throw new Error('This data view is read-only.')
    const row = view.rows.find(item => item.id === rowId)
    if (!row || readOnlyRowIds.has(rowId)) return
    if (Object.entries(values).some(([id, value]) => row.cells[columns.findIndex(column => column.id === id)] !== value)) onEditCells({ rowId, values })
  }
  const onUpdateCell = ({ rowId, columnId, nextValue }: { rowId: string; columnId: string; nextValue: string }) => editCells({ rowId, values: { [columnId]: nextValue } })
  const onNewRecord = onCreateRow ? (seed: Partial<Record<string, string>> = {}) => onCreateRow({ ...seed } as Record<string, string>) : undefined
  const tableProps = {
    view,
    columnTypesById,
    isRowReadOnly: (rowId: string) => readOnlyRowIds.has(rowId),
    visibleColumnIds: state.columns.map(column => column.id),
    onEditField: state.onEditField,
    canMutate,
    canConfigure: false,
    ariaLabel: state.ariaLabel,
    onUpdateCell,
    onNewRecord: canMutate && onNewRecord ? () => onNewRecord() : undefined,
    selectedRowId: state.selectedRowId,
    selectedRowIds: state.selectedRowIds,
    onActivateRow: state.onActivateRow,
    onDeselectRow: state.onDeselectRow,
    onSelectionChange: state.onSelectionChange,
    renderAllRows: true,
    orientation: state.orientation ?? 'rows' as const,
    tableFit: 'container' as const,
    rowHeightPreset: 'comfortable' as const,
    fieldLineMode: state.wrapText ? 'flex' as const : 'single' as const,
  }
  if (state.layout === 'kanban') {
    return <div className={`agentic-base-data-view base-browser-kanban${canMutate ? ' base-browser-kanban-editable' : ''}`} role="region" aria-label={state.ariaLabel}>
      <KanbanHostProvider value={browserKanbanHost}>
        <KanbanView view={view} canMutate={canMutate} onActivateRow={state.onActivateRow}
          onUpdateCell={onUpdateCell} onNewRecord={onNewRecord} />
      </KanbanHostProvider>
    </div>
  }
  if (calendar) {
    return <div className="agentic-base-data-view base-browser-calendar" role="region" aria-label={state.ariaLabel}>
      <CalendarView view={view} config={calendar as CalendarConfig} columnTypesById={columnTypesById} canMutate={canMutate}
        onChangeConfig={next => state.onCalendarChange?.(next)} onNewRecord={onNewRecord} onActivateRow={state.onActivateRow}
        onMoveRecord={editCells} actionClassName="base-calendar-action" inputClassName="base-calendar-input" />
    </div>
  }
  if (timeline) {
    return <div className="agentic-base-data-view base-browser-calendar" role="region" aria-label={state.ariaLabel}>
      <TimelineView view={view} config={timeline as TimelineConfig} columnTypesById={columnTypesById} canMutate={canMutate}
        onChangeConfig={next => state.onTimelineChange?.(next)} onNewRecord={onNewRecord} onActivateRow={state.onActivateRow}
        onMoveRecord={editCells} actionClassName="base-calendar-action" inputClassName="base-calendar-input" />
    </div>
  }
  return <TableHostProvider value={browserTableHost}>
    {state.layout === 'multiDimensional'
      ? <MultiDimTableView {...tableProps} showPivotControl={Boolean(state.onOrientationChange)} onOrientationChange={state.onOrientationChange} />
      : <TableView {...tableProps} />}
  </TableHostProvider>
}

/** A calendar keeps its open day, and a timeline its selection, while records change. The other layouts start again when their rows change. */
const mountKey = (state: DataViewBrowserState) => state.layout === 'calendar' || state.layout === 'timeline' ? state.layout
  : `${state.layout ?? 'table'}:${state.orientation ?? 'rows'}:${state.rows.map(row => row.id).join('\u0000')}`

/** Mount one bounded, offline record surface into a consumer-owned element. Cells are always text. */
export function mountDataView(target: HTMLElement, initial: DataViewBrowserState): DataViewBrowserHandle {
  return mountBrowserView(target, initial, snapshot, next => <BrowserDataView key={mountKey(next)} state={next} target={target} />)
}
