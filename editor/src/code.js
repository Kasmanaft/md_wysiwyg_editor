// Code blocks: the field for the language, and the keys inside a block.
import { codeBlockSchema } from '@milkdown/kit/preset/commonmark'
import { Plugin, TextSelection } from '@milkdown/kit/prose/state'
import { $prose, $view } from '@milkdown/kit/utils'
import { el } from './list.js'

/** A block with a small field for its language, which is the word after the ``` in the file. */
export const codeBlock = $view(codeBlockSchema.node, () => (node, view, place) => {
  const field = el('input', { type: 'text', class: 'language', placeholder: 'Language', 'aria-label': 'Language', spellcheck: 'false', autocapitalize: 'off' })
  const code = el('code', { spellcheck: 'false' }), dom = el('div', { class: 'code' }, field, el('pre', {}, code))
  const show = () => { field.value = node.attrs.language ?? ''; field.disabled = !view.editable; dom.classList.toggle('named', !!field.value) }
  const keep = () => {
    // A language is one word. What stands after it in the file stays, unless the language goes.
    const language = field.value.trim().replace(/[\s`]+/g, '-'), at = place()
    if (language === (node.attrs.language ?? '') || at === undefined) return
    const tr = view.state.tr.setNodeAttribute(at, 'language', language)
    view.dispatch(language ? tr : tr.setNodeAttribute(at, 'meta', null))
  }
  field.addEventListener('blur', keep)
  field.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    e.preventDefault()
    if (e.key === 'Escape') show(); else keep()
    view.focus()
  })
  show()
  return {
    dom,
    contentDOM: code,
    update(next) {
      if (next.type !== node.type) return false
      node = next
      if (document.activeElement !== field) show()
      return true
    },
    stopEvent: e => e.target === field,
    ignoreMutation: m => m.type !== 'selection' && !code.contains(m.target),
  }
})

const TAB = '  '

/** The start of every line that the selection touches, from the last to the first. */
function linesOf({ $from, $to }) {
  const text = $from.parent.textContent, start = $from.start(), found = []
  for (let i = text.lastIndexOf('\n', $to.parentOffset - 1) + 1; ; i = text.lastIndexOf('\n', i - 2) + 1) {
    found.push([start + i, text.slice(i)])
    if (i <= $from.parentOffset || i === 0) return found
  }
}

export const codeKeys = $prose(() => new Plugin({
  props: {
    handleKeyDown(view, e) {
      const { state } = view, { selection } = state, { $from, $to, empty } = selection
      if (!$from.parent.type.spec.code || !$from.sameParent($to) || e.metaKey || e.ctrlKey || e.altKey) return false
      if (e.key === 'Tab') {
        const tr = state.tr
        if (e.shiftKey) for (const [at, line] of linesOf(selection)) { const n = /^(\t| {0,2})/.exec(line)[0].length; if (n) tr.delete(at, at + n) }
        else if (empty) tr.insertText(TAB)
        else for (const [at] of linesOf(selection)) tr.insertText(TAB, at)
        view.dispatch(tr)
        return true
      }
      // An empty block goes back to normal text.
      if (e.key === 'Backspace' && empty && !$from.parent.content.size) {
        view.dispatch(state.tr.setBlockType($from.pos, $from.pos, state.schema.nodes.paragraph))
        return true
      }
      // Below the last block there has to be a place to go on.
      if (e.key === 'ArrowDown' && empty && $from.parentOffset === $from.parent.content.size && $from.after() === state.doc.content.size) { addLine(view); return true }
      return false
    },
    handleDOMEvents: {
      /** A click below the last block starts a new line there, unless the block is normal text. */
      mousedown(view, e) {
        const last = view.dom.lastElementChild?.getBoundingClientRect(), node = view.state.doc.lastChild
        if (e.button || e.target !== view.dom || !view.editable || !last || e.clientY < last.bottom || node.type.name === 'paragraph') return false
        e.preventDefault()
        addLine(view)
        view.focus()
        return true
      },
    },
  },
}))

/** An empty line at the end. It is only written once there is text in it. */
function addLine(view) {
  const end = view.state.doc.content.size, tr = view.state.tr.insert(end, view.state.schema.nodes.paragraph.create())
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, end + 1)).scrollIntoView())
}

const textOf = node => node.textBetween(0, node.content.size, '\n', leaf => leaf.type.name === 'hardbreak' ? '\n' : leaf.attrs.src ?? '')

/** Turns the chosen paragraphs into one code block, or a code block back into paragraphs. */
export function toggleCodeBlock(state, dispatch) {
  const { schema, selection: { $from, $to } } = state, { code_block, paragraph } = schema.nodes
  if ($from.parent.type === code_block) {
    if (!$from.sameParent($to)) return false
    const lines = $from.parent.textContent.split('\n').map(l => paragraph.create(null, l ? schema.text(l) : null))
    const tr = state.tr.replaceWith($from.before(), $from.after(), lines)
    dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve($from.before() + 1))).scrollIntoView())
    return true
  }
  const range = $from.blockRange($to)
  if (!range || !range.parent.canReplaceWith(range.startIndex, range.endIndex, code_block)) return false
  const lines = []
  for (let i = range.startIndex; i < range.endIndex; i++) lines.push(textOf(range.parent.child(i)))
  const text = lines.join('\n'), tr = state.tr.replaceWith(range.start, range.end, code_block.create(null, text ? schema.text(text) : null))
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, range.start + 1 + text.length)).scrollIntoView())
  return true
}
