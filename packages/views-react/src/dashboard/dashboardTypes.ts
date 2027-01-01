export type DashboardTone = 'blue' | 'green' | 'amber' | 'rose' | 'slate'

export type DashboardSeriesPoint = {
  label: string
  tickLabel?: string
  value: number
  /** Position along the horizontal axis. Only a scatter chart reads it, and it needs one for every point. */
  x?: number
  detail?: string
}
