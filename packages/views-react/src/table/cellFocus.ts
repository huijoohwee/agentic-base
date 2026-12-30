import type { KeyboardEvent } from 'react'

function neighbour(cell: HTMLTableCellElement, key: string): Element | null | undefined {
  if (key === 'ArrowLeft') return cell.previousElementSibling
  if (key === 'ArrowRight') return cell.nextElementSibling
  if (key === 'ArrowUp') return cell.parentElement?.previousElementSibling?.children[cell.cellIndex]
  if (key === 'ArrowDown') return cell.parentElement?.nextElementSibling?.children[cell.cellIndex]
  return null
}

/** One tab stop per row. Arrow keys move between editable cells, and Enter or F2 starts an edit. */
export function editableCellProps(args: { editable: boolean; first: boolean; onEdit: (cell: HTMLTableCellElement) => void }) {
  if (!args.editable) return {}
  return {
    role: 'button',
    tabIndex: args.first ? 0 : -1,
    onKeyDown: (event: KeyboardEvent<HTMLTableCellElement>) => {
      if (event.target !== event.currentTarget || event.altKey || event.ctrlKey || event.metaKey) return
      const target = neighbour(event.currentTarget, event.key)
      const moves = target instanceof event.currentTarget.ownerDocument.defaultView!.HTMLElement && target.matches('td[tabindex]')
      if (!moves && event.key !== 'Enter' && event.key !== 'F2') return
      event.preventDefault()
      event.stopPropagation()
      if (moves) (target as HTMLElement).focus()
      else args.onEdit(event.currentTarget)
    },
  }
}

/** Put focus back on the cell once its editor has closed. */
export function returnFocusToCell(editor: HTMLElement) {
  const cell = editor.closest('td')
  editor.ownerDocument.defaultView?.requestAnimationFrame(() => cell?.focus())
}
