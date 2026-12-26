import type { DragEvent } from 'react'
import type { NodeKind } from '../../shared/types'

export const DRAG_TYPE = 'application/x-apiflow-block'

/** What is being dragged onto the canvas. A request block without an id makes a new request. */
export interface Block { kind: NodeKind; requestId?: string }

export const startDrag = (block: Block) => (event: DragEvent): void => {
  event.dataTransfer.setData(DRAG_TYPE, JSON.stringify(block))
  event.dataTransfer.effectAllowed = 'copy'
}
