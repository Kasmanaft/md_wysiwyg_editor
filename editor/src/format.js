// The commands of the Format menu.
import { commandsCtx } from '@milkdown/kit/core'
import { removeLinkCommand, setLinkCommand, toggleBulletListCommand, toggleEmphasisCommand, toggleInlineCodeCommand, toggleOrderedListCommand, toggleStrongCommand, turnIntoTextCommand, wrapInHeadingCommand } from '@milkdown/kit/preset/commonmark'
import { addColAfterCommand, addColBeforeCommand, addRowAfterCommand, addRowBeforeCommand, insertTableCommand, toggleStrikethroughCommand, toggleTaskListCommand } from '@milkdown/kit/preset/gfm'
import { setBlockType } from '@milkdown/kit/prose/commands'
import { InputRule } from '@milkdown/kit/prose/inputrules'
import { TextSelection } from '@milkdown/kit/prose/state'
import { canJoin } from '@milkdown/kit/prose/transform'
import { choosesLines, toggleCodeBlock } from './code.js'
import { canQuote, quoteAt, removeQuote, setSource, startQuote } from './quote.js'
import { deleteColumn, deleteRow, deleteTable } from '@milkdown/kit/prose/tables'
import { $inputRule } from '@milkdown/kit/utils'

/** A divider with a line below it, where the cursor goes. An empty line isn't written to the file.
 *  `typed` means that the paragraph up to the cursor is only the shortcut for a divider. */
function addDivider(state, typed) {
  const { hr, paragraph } = state.schema.nodes, { $from } = state.selection
  if (!$from.depth) return null
  const block = $from.parent, index = $from.index(-1), instead = typed || !block.content.size
  if (block.type !== paragraph && instead || !$from.node(-1).canReplaceWith(instead ? index : index + 1, index + 1, hr)) return null
  const rest = typed ? block.content.cut($from.parentOffset) : null, at = instead ? $from.before() : $from.after()
  const tr = state.tr.replaceWith(at, $from.after(), [hr.create(), paragraph.create(null, rest)])
  return tr.setSelection(TextSelection.create(tr.doc, at + 2)).scrollIntoView()
}
/** `---` becomes a divider. */
export const dividerShortcut = $inputRule(() => new InputRule(/^(?:---|___\s|\*\*\*\s)$/, state => addDivider(state, true)))

/** `[ ] ` or `[x] ` starts a checklist. Inside a list, Milkdown has its own rule for this. */
export const taskShortcut = $inputRule(() => new InputRule(/^\[([ x]?)\]\s$/, (state, [, done], from, to) => {
  const { bullet_list, list_item, paragraph } = state.schema.nodes, { $from } = state.selection
  if ($from.parent.type !== paragraph || $from.node(-1).type === list_item) return null
  const tr = state.tr.delete(from, to), range = tr.doc.resolve(from).blockRange()
  const wrap = [{ type: bullet_list }, { type: list_item, attrs: { checked: done === 'x' } }]
  if (!$from.node(-1).canReplaceWith($from.index(-1), $from.indexAfter(-1), bullet_list)) return null
  tr.wrap(range, wrap)
  // Right below another list, it goes on with that one.
  return tr.doc.resolve(from - 1).nodeBefore?.type === bullet_list && canJoin(tr.doc, from - 1) ? tr.join(from - 1) : tr
}))

const commands = {
  h1: [wrapInHeadingCommand, 1],
  h2: [wrapInHeadingCommand, 2],
  h3: [wrapInHeadingCommand, 3],
  h4: [wrapInHeadingCommand, 4],
  body: [turnIntoTextCommand],
  bold: [toggleStrongCommand],
  italic: [toggleEmphasisCommand],
  strikethrough: [toggleStrikethroughCommand],
  code: [toggleInlineCodeCommand],
  bullets: [toggleBulletListCommand],
  numbers: [toggleOrderedListCommand],
  checklist: [toggleTaskListCommand],
  table: [insertTableCommand, { row: 3, col: 3 }],
  rowAbove: [addRowBeforeCommand],
  rowBelow: [addRowAfterCommand],
  columnBefore: [addColBeforeCommand],
  columnAfter: [addColAfterCommand],
}
const direct = {
  deleteRow, deleteColumn, deleteTable,
  codeblock: toggleCodeBlock,
  divider(state, dispatch) { const tr = addDivider(state, false); if (tr) dispatch(tr); return !!tr },
}

const MARKS = { bold: 'strong', italic: 'emphasis', strikethrough: 'strike_through', code: 'inlineCode', link: 'link' }

/** Which commands already apply to the selection, and which are not possible there, such as a heading in a table. */
export function formatsOf(state) {
  const { doc, schema, selection: { $from, from, to } } = state, { parent } = $from
  // In a code block, everything else would only be more code.
  if (parent.type.spec.code) return { on: ['codeblock'], off: ['h1', 'h2', 'h3', 'h4', ...Object.keys(MARKS), 'quote'] }
  // For whole lines, "Code" makes a block too, so one button is enough.
  const block = !!toggleCodeBlock(state), lines = block && choosesLines(state)
  const on = Object.keys(MARKS).filter(m => doc.rangeHasMark(from, to, schema.marks[MARKS[m]]) && !(lines && m === 'code'))
  const off = canQuote(state) ? [] : ['quote']
  if (lines || !block) off.push('codeblock')
  if (quoteAt(state)) on.push('quote')
  if (parent.type === schema.nodes.heading) on.push(`h${parent.attrs.level}`)
  else if (!setBlockType(schema.nodes.heading, { level: 2 })(state)) off.push('h1', 'h2', 'h3', 'h4')
  return { on, off }
}

export function format(ctx, view, name, value) {
  const run = (command, payload) => ctx.get(commandsCtx).call(command.key, payload)
  if (name === 'link') return value ? run(setLinkCommand, { href: value }) : run(removeLinkCommand)
  if (name === 'quote') return startQuote(view)
  if (name === 'unquote') return removeQuote(view)
  if (name === 'source') return setSource(view, ...value)
  if (name === 'code' && choosesLines(view.state) && toggleCodeBlock(view.state, view.dispatch)) return true
  if (direct[name]) return direct[name](view.state, view.dispatch)
  return commands[name] ? run(...commands[name]) : false
}
