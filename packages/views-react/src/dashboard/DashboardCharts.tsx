import React from 'react'
import * as d3 from 'd3'
import Tooltip from 'agentic-design-system/react/hover'
import { HOVER_PARTS, buildHoverKeyValueText } from 'agentic-design-system/hover/text'
import type { DashboardSeriesPoint, DashboardTone } from './dashboardTypes'

const CHART_WIDTH = 360
const CHART_HEIGHT = 178
const CHART_PADDING = { top: 18, right: 18, bottom: 28, left: 34 }
type DashboardChartTooltipState = {
  point: DashboardSeriesPoint
  anchor: SVGElement
  text: string
  x: number
  y: number
}

const chartTone = (token: string): { stroke: string; fill: string; bar: string } => ({
  stroke: `var(--agentic-dashboard-${token})`,
  fill: `color-mix(in srgb, var(--agentic-dashboard-${token}) 16%, transparent)`,
  bar: `color-mix(in srgb, var(--agentic-dashboard-${token}) 82%, var(--agentic-base-surface))`,
})

export const DASHBOARD_CHART_TONE_COLORS: Record<DashboardTone, { stroke: string; fill: string; bar: string }> = {
  blue: chartTone('primary'),
  green: chartTone('success'),
  amber: chartTone('warning'),
  rose: chartTone('danger'),
  slate: chartTone('neutral'),
}

const formatNumber = (value: number): string => {
  if (!Number.isFinite(value)) return '0'
  if (Math.abs(value) >= 1000) return d3.format('~s')(value)
  if (Math.abs(value) >= 10) return d3.format(',.0f')(value)
  return d3.format(',.2~f')(value)
}

const clampLabel = (label: string): string => {
  if (label.length <= 14) return label
  return `${label.slice(0, 13)}…`
}

function DashboardChartTooltipOverlay({ tooltip }: { tooltip: DashboardChartTooltipState | null }) {
  if (!tooltip) return null
  return <Tooltip anchorElement={tooltip.anchor} open interactive={false} content={<>
    <div className={HOVER_PARTS.label}>{tooltip.point.label}</div>
    <div className={HOVER_PARTS.value}>{tooltip.text}</div>
    {tooltip.point.detail ? <div className={HOVER_PARTS.text}>{tooltip.point.detail}</div> : null}
  </>} />
}

/** Hover, focus and names for the marks of one chart. Every kind uses this, so they all behave the same way. */
function useChartMarks(name: string) {
  const [tooltip, setTooltip] = React.useState<DashboardChartTooltipState | null>(null)
  const [focusedLabel, setFocusedLabel] = React.useState<string | null>(null)
  return {
    tooltip,
    frame: {
      className: 'h-full w-full overflow-visible',
      viewBox: `0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`,
      role: 'img',
      'aria-label': `Dashboard ${name} chart`,
      onMouseLeave: () => setTooltip(null),
      onKeyDown: (event: React.KeyboardEvent) => { if (event.key === 'Escape') setTooltip(null) },
    },
    /** The props of the element that answers for one point. `x` and `y` say where the point is drawn. */
    hit(point: DashboardSeriesPoint, x: number, y: number, text = formatNumber(point.value)) {
      const show = (event: React.MouseEvent<SVGElement> | React.FocusEvent<SVGElement>) => {
        const next = { point, anchor: event.currentTarget, text, x, y } satisfies DashboardChartTooltipState
        setTooltip(current => current?.point === point ? current : next)
      }
      return {
        tabIndex: 0,
        role: 'button',
        'aria-label': buildHoverKeyValueText(point.label, text) + (point.detail ? `, ${point.detail}` : ''),
        'data-agentic-base-dashboard-chart-hit': '1',
        className: focusedLabel === point.label ? 'agentic-selection-outline' : undefined,
        onMouseEnter: show,
        onMouseMove: show,
        onFocus: (event: React.FocusEvent<SVGElement>) => { setFocusedLabel(point.label); show(event) },
        onBlur: () => { setFocusedLabel(current => current === point.label ? null : current); setTooltip(null) },
      }
    },
  }
}

const readYDomain = (series: readonly DashboardSeriesPoint[]): [number, number] => {
  const values = series.map(point => point.value).filter(Number.isFinite)
  const max = Math.max(1, d3.max(values) ?? 1)
  const min = Math.min(0, d3.min(values) ?? 0)
  return [min, max]
}

const nameOf = (point: DashboardSeriesPoint) => clampLabel(point.tickLabel ?? point.label)
const orPlaceholder = (series: readonly DashboardSeriesPoint[]): readonly DashboardSeriesPoint[] =>
  series.length ? series : [{ label: '0', value: 0 }]

/** Ticks and grid lines for one axis. A value axis can stand at the left or lie along the bottom. */
function ChartAxis({ scale, axis, gridEnabled, left = CHART_PADDING.left }: {
  scale: d3.ScaleLinear<number, number>
  axis: 'x' | 'y'
  gridEnabled: boolean
  left?: number
}) {
  const right = CHART_WIDTH - CHART_PADDING.right, bottom = CHART_HEIGHT - CHART_PADDING.bottom
  return (
    <g aria-hidden="true">
      {scale.ticks(4).map(tick => {
        const at = scale(tick), line = axis === 'y' ? { x1: left, x2: right, y1: at, y2: at } : { x1: at, x2: at, y1: CHART_PADDING.top, y2: bottom }
        const text = axis === 'y' ? { x: left - 4, y: at, dy: '0.32em', textAnchor: 'end' as const } : { x: at, y: CHART_HEIGHT - 12, textAnchor: 'middle' as const }
        return (
          <g key={tick}>
            {gridEnabled && <line {...line} stroke="var(--agentic-base-border)" strokeOpacity={0.62} strokeWidth={0.8} />}
            <text {...text} fill="var(--agentic-base-text-tertiary)" fontSize="9">{formatNumber(tick)}</text>
          </g>
        )
      })}
    </g>
  )
}

export function DashboardLineAreaChart(props: {
  series: readonly DashboardSeriesPoint[]
  tone: DashboardTone
  gridEnabled: boolean
  area?: boolean
}) {
  const series = orPlaceholder(props.series)
  const { tooltip, frame, hit } = useChartMarks('line')
  const x = d3
    .scaleLinear()
    .domain([0, Math.max(1, series.length - 1)])
    .range([CHART_PADDING.left, CHART_WIDTH - CHART_PADDING.right])
  const y = d3
    .scaleLinear()
    .domain(readYDomain(series))
    .nice()
    .range([CHART_HEIGHT - CHART_PADDING.bottom, CHART_PADDING.top])
  const linePath = d3
    .line<DashboardSeriesPoint>()
    .x((_, index) => x(index))
    .y(point => y(point.value))
    .curve(d3.curveMonotoneX)(series) || ''
  const areaPath = d3
    .area<DashboardSeriesPoint>()
    .x((_, index) => x(index))
    .y0(y(0))
    .y1(point => y(point.value))
    .curve(d3.curveMonotoneX)(series) || ''
  const colors = DASHBOARD_CHART_TONE_COLORS[props.tone]
  const hitStep = series.length > 1
    ? Math.abs(x(1) - x(0))
    : CHART_WIDTH - CHART_PADDING.left - CHART_PADDING.right
  const hitWidth = Math.max(22, hitStep)

  return (
    <svg {...frame}>
      <ChartAxis scale={y} axis="y" gridEnabled={props.gridEnabled} />
      {props.area ? <path d={areaPath} fill={colors.fill} /> : null}
      <path d={linePath} fill="none" stroke={colors.stroke} strokeWidth={2.4} strokeLinecap="round" />
      {tooltip ? (
        <line
          x1={tooltip.x}
          x2={tooltip.x}
          y1={CHART_PADDING.top}
          y2={CHART_HEIGHT - CHART_PADDING.bottom}
          stroke={colors.stroke}
          strokeOpacity={0.42}
          strokeDasharray="3 3"
          data-agentic-base-dashboard-chart-hover-line="1"
          aria-hidden="true"
        />
      ) : null}
      {series.map((point, index) => (
        <circle
          key={`${point.label}:${index}`}
          cx={x(index)}
          cy={y(point.value)}
          r={tooltip?.point === point ? 4 : 2.8}
          fill={colors.stroke}
        />
      ))}
      {series.map((point, index) => (
        <rect
          key={`hit:${point.label}:${index}`}
          x={Math.max(CHART_PADDING.left, x(index) - hitWidth / 2)}
          y={CHART_PADDING.top}
          width={Math.min(hitWidth, CHART_WIDTH - CHART_PADDING.right - Math.max(CHART_PADDING.left, x(index) - hitWidth / 2))}
          height={CHART_HEIGHT - CHART_PADDING.top - CHART_PADDING.bottom}
          fill="transparent"
          {...hit(point, x(index), y(point.value))}
        />
      ))}
      {series.slice(0, 1).map(point => (
        <text key="start" x={CHART_PADDING.left} y={CHART_HEIGHT - 8} fill="var(--agentic-base-text-tertiary)" fontSize="10">
          {nameOf(point)}
        </text>
      ))}
      {series.length > 1 && series.slice(-1).map(point => (
        <text key="end" x={CHART_WIDTH - CHART_PADDING.right} y={CHART_HEIGHT - 8} textAnchor="end" fill="var(--agentic-base-text-tertiary)" fontSize="10">
          {nameOf(point)}
        </text>
      ))}
      <DashboardChartTooltipOverlay tooltip={tooltip} />
    </svg>
  )
}

/** One bar for each point. Upright bars suit short names and time, and horizontal bars leave room for longer names. */
export function DashboardBarChart(props: {
  series: readonly DashboardSeriesPoint[]
  tone: DashboardTone
  gridEnabled: boolean
  orientation?: 'vertical' | 'horizontal'
}) {
  const series = orPlaceholder(props.series), flat = props.orientation === 'horizontal'
  const { tooltip, frame, hit } = useChartMarks(flat ? 'horizontal bar' : 'bar')
  const longest = series.reduce((max, point) => Math.max(max, nameOf(point).length), 1)
  const left = flat ? Math.min(92, Math.max(CHART_PADDING.left, longest * 5.5 + 10)) : CHART_PADDING.left
  const right = CHART_WIDTH - CHART_PADDING.right, top = CHART_PADDING.top, bottom = CHART_HEIGHT - CHART_PADDING.bottom
  const band = d3
    .scaleBand<string>()
    .domain(series.map(point => point.label))
    .range(flat ? [top, bottom] : [left, right])
    .padding(0.24)
  const value = d3
    .scaleLinear()
    .domain(readYDomain(series))
    .nice()
    .range(flat ? [left, right] : [bottom, top])
  const colors = DASHBOARD_CHART_TONE_COLORS[props.tone], zero = value(0), wide = band.bandwidth()
  // Names that would touch are thinned out. Each bar still gives its own name on hover and focus.
  const labelSlots = Math.max(1, Math.floor(flat ? (bottom - top) / 11 : (right - left) / (longest * 5.5 + 8)))
  const labelStep = Math.ceil(series.length / labelSlots)

  return (
    <svg {...frame}>
      <ChartAxis scale={value} axis={flat ? 'x' : 'y'} gridEnabled={props.gridEnabled} left={left} />
      {series.map((point, index) => {
        const at = band(point.label) ?? (flat ? top : left), end = value(point.value), from = Math.min(zero, end), length = Math.abs(zero - end)
        const bar = flat ? { x: from, y: at, width: length, height: wide } : { x: at, y: from, width: wide, height: length }
        const whole = flat ? { x: left, y: at, width: right - left, height: wide } : { x: at, y: top, width: wide, height: bottom - top }
        const label = flat ? { x: left - 5, y: at + wide / 2, dy: '0.32em', textAnchor: 'end' as const } : { x: at + wide / 2, y: CHART_HEIGHT - 8, textAnchor: 'middle' as const }
        return (
          <g key={point.label}>
            <rect {...bar} rx={Math.min(4, wide / 2)} fill={colors.bar} />
            <rect {...whole} fill="transparent" {...hit(point, flat ? end : at + wide / 2, flat ? at + wide / 2 : from)} />
            {index % labelStep === 0 && <text {...label} fill="var(--agentic-base-text-tertiary)" fontSize="9">{nameOf(point)}</text>}
          </g>
        )
      })}
      <DashboardChartTooltipOverlay tooltip={tooltip} />
    </svg>
  )
}

const PIE_SLICES = 8
const PIE_TOKENS = ['primary', 'success', 'warning', 'danger', 'secondary', 'orange', 'pink', 'neutral']
const TONE_TOKEN: Record<DashboardTone, string> = { blue: 'primary', green: 'success', amber: 'warning', rose: 'danger', slate: 'neutral' }

/** Shares of one total. Past eight slices, the smallest join one slice called others, so every color means one thing. */
export function DashboardPieChart(props: { series: readonly DashboardSeriesPoint[]; tone: DashboardTone }) {
  const { tooltip, frame, hit } = useChartMarks('pie')
  const filled = props.series.filter(point => point.value > 0), total = d3.sum(filled, point => point.value)
  const kept = new Set(filled.length > PIE_SLICES ? [...filled].sort((a, b) => b.value - a.value).slice(0, PIE_SLICES - 1) : filled)
  const rest = filled.filter(point => !kept.has(point)), slices = filled.filter(point => kept.has(point))
  if (rest.length) slices.push({ label: `${rest.length} others`, value: d3.sum(rest, point => point.value), detail: rest.slice(0, 12).map(point => point.label).join(', ') })
  const start = PIE_TOKENS.indexOf(TONE_TOKEN[props.tone])
  const middle = CHART_HEIGHT / 2, radius = middle - 12, center = radius + 22
  const arc = d3.arc<d3.PieArcDatum<DashboardSeriesPoint>>().innerRadius(0).outerRadius(radius)
  const arcs = d3.pie<DashboardSeriesPoint>().sort(null).value(point => point.value)(slices)
  const row = 17, first = middle - (slices.length - 1) * row / 2
  const share = (point: DashboardSeriesPoint) => d3.format('.1~%')(point.value / total)

  return (
    <svg {...frame}>
      {arcs.map((slice, index) => {
        const [x, y] = arc.centroid(slice), point = slice.data, legend = center + radius + 24
        const color = `var(--agentic-dashboard-${PIE_TOKENS[(start + index) % PIE_TOKENS.length]})`
        return (
          <g key={point.label}>
            <path
              d={arc(slice) ?? ''}
              transform={`translate(${center},${middle})`}
              fill={color}
              stroke="var(--agentic-base-surface)"
              strokeWidth={1.5}
              {...hit(point, center + x, middle + y, `${formatNumber(point.value)} (${share(point)})`)}
            />
            <g aria-hidden="true">
              <rect x={legend} y={first + index * row - 5} width={10} height={10} rx={2} fill={color} />
              <text x={legend + 16} y={first + index * row} dy="0.32em" fill="var(--agentic-base-text-tertiary)" fontSize="10">{`${nameOf(point)} ${share(point)}`}</text>
            </g>
          </g>
        )
      })}
      <DashboardChartTooltipOverlay tooltip={tooltip} />
    </svg>
  )
}

/** Room around the data, and a real span when every value is the same. */
const readSpan = (values: readonly number[]): [number, number] => {
  const [low = 0, high = 0] = d3.extent(values), room = (high - low) * 0.05 || Math.abs(high) * 0.1 || 1
  return [low - room, high + room]
}

/** One dot for each pair of numbers. Its scales follow the data and need not include zero. */
export function DashboardScatterChart(props: { series: readonly DashboardSeriesPoint[]; tone: DashboardTone; gridEnabled: boolean }) {
  const { tooltip, frame, hit } = useChartMarks('scatter')
  const points = props.series.filter((point): point is DashboardSeriesPoint & { x: number } => Number.isFinite(point.x))
  const x = d3.scaleLinear().domain(readSpan(points.map(point => point.x))).nice().range([CHART_PADDING.left, CHART_WIDTH - CHART_PADDING.right])
  const y = d3.scaleLinear().domain(readSpan(points.map(point => point.value))).nice().range([CHART_HEIGHT - CHART_PADDING.bottom, CHART_PADDING.top])
  const colors = DASHBOARD_CHART_TONE_COLORS[props.tone]

  return (
    <svg {...frame}>
      <ChartAxis scale={y} axis="y" gridEnabled={props.gridEnabled} />
      <ChartAxis scale={x} axis="x" gridEnabled={props.gridEnabled} />
      {points.map(point => (
        <circle key={point.label} cx={x(point.x)} cy={y(point.value)} r={tooltip?.point === point ? 5 : 3.5} fill={colors.stroke} fillOpacity={0.75} />
      ))}
      {points.map(point => (
        <circle key={`hit:${point.label}`} cx={x(point.x)} cy={y(point.value)} r={9} fill="transparent"
          {...hit(point, x(point.x), y(point.value), `${formatNumber(point.x)}, ${formatNumber(point.value)}`)} />
      ))}
      <DashboardChartTooltipOverlay tooltip={tooltip} />
    </svg>
  )
}
