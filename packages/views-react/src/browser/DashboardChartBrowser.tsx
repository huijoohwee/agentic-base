import React from 'react'
import { DashboardBarChart, DashboardLineAreaChart, DashboardPieChart, DashboardScatterChart, DASHBOARD_CHART_TONE_COLORS } from '../dashboard/DashboardCharts'
import type { DashboardSeriesPoint, DashboardTone } from '../dashboard/dashboardTypes'
import { mountBrowserView } from './mountBrowserView'

/** `column` stands upright and `bar` lies flat. */
export const DASHBOARD_CHART_KINDS = Object.freeze(['line', 'area', 'column', 'bar', 'pie', 'scatter'] as const)
export type DashboardChartKind = typeof DASHBOARD_CHART_KINDS[number]

export type DashboardChartState = {
  type: DashboardChartKind
  series: readonly DashboardSeriesPoint[]
  tone: DashboardTone
  gridEnabled: boolean
}

function snapshot(state: DashboardChartState): DashboardChartState {
  if (!state || !DASHBOARD_CHART_KINDS.includes(state.type) || !Object.hasOwn(DASHBOARD_CHART_TONE_COLORS, state.tone)
    || typeof state.gridEnabled !== 'boolean' || !Array.isArray(state.series) || !state.series.length || state.series.length > 1000)
    throw new TypeError('Invalid dashboard chart settings or series length.')
  const labels = new Set<string>()
  const series = state.series.map(({ label, tickLabel, value, x, detail }) => {
    if (typeof label !== 'string' || !label.trim() || label.length > 256 || labels.has(label) || !Number.isFinite(value)
      || (x !== undefined && !Number.isFinite(x))
      || (tickLabel !== undefined && (typeof tickLabel !== 'string' || tickLabel.length > 256))
      || (detail !== undefined && (typeof detail !== 'string' || detail.length > 4096))) throw new TypeError('Invalid dashboard chart point.')
    labels.add(label)
    return { label, tickLabel, value, detail, ...(x === undefined ? {} : { x }) }
  })
  if (state.type === 'scatter' && series.some(point => point.x === undefined)) throw new TypeError('A scatter chart needs an x value for every point.')
  if (state.type === 'pie' && (series.some(point => point.value < 0) || !series.some(point => point.value > 0)))
    throw new TypeError('A pie chart shows shares of a total, so it needs values above zero and none below.')
  return { ...state, series }
}

/** Use the same chart renderers in Graph's dashboard and a plain browser host. */
export function mountDashboardChart(target: HTMLElement, initial: DashboardChartState) {
  return mountBrowserView(target, initial, snapshot, ({ type, series, tone, gridEnabled }) =>
    type === 'column' || type === 'bar' ? <DashboardBarChart {...{ series, tone, gridEnabled }} orientation={type === 'bar' ? 'horizontal' : 'vertical'} />
      : type === 'pie' ? <DashboardPieChart {...{ series, tone }} />
      : type === 'scatter' ? <DashboardScatterChart {...{ series, tone, gridEnabled }} />
      : <DashboardLineAreaChart {...{ series, tone, gridEnabled }} area={type === 'area'} />)
}
