import React from 'react'
import { SHARED_ICON_NODES, SHARED_ICON_VIEW_BOX, type SharedIconName } from 'agentic-design-system/dropdown'

export type DesignIconProps = Omit<React.SVGProps<SVGSVGElement>, 'name' | 'children'> & { name: SharedIconName; label?: string }
export function DesignIcon({ name, label, className = '', ...props }: DesignIconProps) {
  const nodes = SHARED_ICON_NODES[name]
  if (!nodes) throw new Error(`Unknown shared icon: ${name}`)
  const decorative = props['aria-hidden'] === true || props['aria-hidden'] === 'true'
  const iconClassName = [...new Set(['agentic-icon', ...className.split(/\s+/).filter(Boolean)])].join(' ')
  return <svg viewBox={SHARED_ICON_VIEW_BOX} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" {...props}
    className={iconClassName} aria-hidden={decorative ? true : props['aria-hidden']}
    role={decorative ? undefined : props.role || 'img'} aria-label={decorative ? undefined : props['aria-label'] || label || name}>
    {nodes.map(([tag, attributes], index) => React.createElement(tag as string, { ...attributes as object, key: index }))}
  </svg>
}
export const DESIGN_ICONS = Object.fromEntries(Object.keys(SHARED_ICON_NODES).map(name => [name,
  (props: Omit<DesignIconProps, 'name'>) => <DesignIcon {...props} name={name as SharedIconName} />,
])) as Record<SharedIconName, React.ComponentType<Omit<DesignIconProps, 'name'>>>
