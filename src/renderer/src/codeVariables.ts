import { Prec, type Extension } from '@codemirror/state'
import { Decoration, EditorView, MatchDecorator, ViewPlugin, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import { VARIABLE_TOKEN, type VariableScope } from '../../shared/variableInfo'
import { closeVariable, hoverVariable, leaveVariable, openVariable } from './VariableBox'

/** Highlights variables in a code editor and opens their boxes. */
export function codeVariables(known: Set<string>, scope: VariableScope): Extension {
  const matcher = new MatchDecorator({
    regexp: new RegExp(VARIABLE_TOKEN.source, 'g'),
    decoration: (match) => Decoration.mark({ class: `cm-variable ${known.has(match[1]!) ? '' : 'unknown'}`, attributes: { 'data-variable': match[1]! } })
  })
  const highlight = ViewPlugin.fromClass(class {
    decorations: DecorationSet
    constructor(view: EditorView) { this.decorations = matcher.createDeco(view) }
    update(update: ViewUpdate): void { this.decorations = matcher.updateDeco(update, this.decorations) }
  }, { decorations: (plugin) => plugin.decorations })

  const tokenAt = (target: EventTarget | null): HTMLElement | null => (target instanceof Element ? target.closest<HTMLElement>('.cm-variable') : null)
  return [
    // The highest precedence keeps the variable in one piece around the syntax colours.
    Prec.highest(highlight),
    EditorView.domEventHandlers({
      mousemove: (event) => {
        const token = event.buttons ? null : tokenAt(event.target)
        if (token) hoverVariable(token.dataset.variable!, scope, token.getBoundingClientRect())
        else if (!event.buttons) leaveVariable()
      },
      mouseleave: () => leaveVariable(),
      keydown: () => closeVariable(),
      mouseup: (_event, view) => {
        // The selection is final only after the editor has handled the event.
        setTimeout(() => {
          const { from, to, empty } = view.state.selection.main
          if (empty) return
          const line = view.state.doc.lineAt(from)
          for (const match of line.text.matchAll(VARIABLE_TOKEN)) {
            const start = line.from + match.index
            const stop = start + match[0].length
            const left = view.coordsAtPos(start)
            if (from >= start && to <= stop && left) openVariable(match[1]!, scope, left)
          }
        })
      }
    })
  ]
}
