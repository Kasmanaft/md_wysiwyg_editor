// Copying gives Markdown, so that it arrives in Claude, a terminal or any other app as it was written.
// Pasting understands Markdown, so the way back works too.
import { parserCtx } from '@milkdown/kit/core'
import { closeHistory } from '@milkdown/kit/prose/history'
import { Fragment, Slice } from '@milkdown/kit/prose/model'
import { NodeSelection, Plugin } from '@milkdown/kit/prose/state'
import { CellSelection } from '@milkdown/kit/prose/tables'
import { $prose } from '@milkdown/kit/utils'
import { plainSpaces } from './code.js'
import { codeInPage, codeInText, nameLanguages } from './detect.js'
import { address, describePicture, isPicture, resolve } from './links.js'

/** The Markdown of what is selected. `write` turns nodes into Markdown. */
export function selected(state, write) {
  const { schema, doc, selection } = state, { $from, $to, from, to } = selection
  if (selection.empty) return ''
  if (selection instanceof CellSelection) {
    // Markdown has no part of a table. A single cell is only its text, and more cells are a small table.
    const rows = selection.content().content
    if (rows.childCount === 1 && rows.firstChild.childCount === 1) return write(rows.firstChild.firstChild.content)
    return write(Fragment.from(asTable(schema, rows)))
  }
  if (selection instanceof NodeSelection) return write(Fragment.from(selection.node.isInline ? schema.nodes.paragraph.create(null, selection.node) : selection.node))
  if ($from.sameParent($to) && $from.parent.isTextblock) {
    if ($from.parent.type.spec.code) return doc.textBetween(from, to)
    // A whole heading is copied as a heading, and a part of it as words.
    const whole = $from.parentOffset === 0 && $to.parentOffset === $from.parent.content.size
    return write(Fragment.from(whole && $from.parent.type === schema.nodes.heading ? $from.parent : schema.nodes.paragraph.create(null, $from.parent.content.cut($from.parentOffset, $to.parentOffset))))
  }
  return write(selection.content().content)
}

/** Rows with the header row that every Markdown table needs. */
function asTable(schema, rows) {
  const { table, table_header_row, table_header, table_row } = schema.nodes, list = []
  rows.forEach((row, offset, i) => {
    const cells = []
    row.forEach(cell => cells.push(i ? cell : table_header.create(cell.attrs, cell.content)))
    list.push((i ? table_row : table_header_row).create(null, cells))
  })
  return table.create(null, list)
}

/** What VS Code copied, or null: the name of its language. */
function editorLanguage(data) {
  try { return JSON.parse(data.getData('vscode-editor-data')).mode || null } catch { return null }
}

/** Pasted blocks keep their kind. Only a paragraph at an end joins the text beside it. */
function sliceOf(content) {
  const open = Slice.maxOpen(content), keeps = n => n?.type.name !== 'paragraph'
  return new Slice(content, keeps(content.firstChild) ? 0 : open.openStart, keeps(content.lastChild) ? 0 : open.openEnd)
}

const ONE_LINK = /^(https?:\/\/|mailto:)\S+$/i

/** `whole` returns the text of the whole file, for Select All. */
export const clipboard = (from, write, whole) => $prose(ctx => {
  function copy(view, e, cut) {
    const { state } = view, { selection, doc } = state
    if (selection.empty || !e.clipboardData) return false
    const all = selection.from <= 1 && selection.to >= doc.content.size - 1 && !cut
    e.preventDefault()
    e.clipboardData.clearData()
    e.clipboardData.setData('text/plain', all ? whole().trimEnd() : selected(state, write))
    if (formatted) e.clipboardData.setData('text/html', view.serializeForClipboard(selection.content()).dom.innerHTML)
    if (cut && view.editable) view.dispatch(state.tr.deleteSelection().scrollIntoView().setMeta('uiEvent', 'cut'))
    return true
  }
  return new Plugin({
    props: {
      transformPastedHTML: nameLanguages,
      handleDOMEvents: { copy: (view, e) => copy(view, e, false), cut: (view, e) => copy(view, e, true) },
      handlePaste(view, e) {
        const { state } = view, { schema, selection } = state, data = e.clipboardData
        const text = data.getData('text/plain').replace(/\r\n?/g, '\n'), language = editorLanguage(data)
        if (!text.trim() || selection.$from.parent.type.spec.code) return false
        // Undo takes back only what was pasted, not the words typed just before.
        const put = slice => { view.dispatch(closeHistory(state.tr).replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste')); return true }
        const one = text.trim(), path = !one.includes('\n') && resolve(one, from())
        // The address of a picture becomes the picture.
        if (!one.includes('\n') && isPicture(one.replace(/[?#].*$/, '')) && (/^https:\/\/\S+$/i.test(one) || path && /^(~?\/|file:)/i.test(one)))
          return put(new Slice(Fragment.from(schema.nodes.image.create({ src: path ? address(path) : one, alt: path ? describePicture(path) : '', title: '' })), 0, 0))
        if (ONE_LINK.test(one)) {
          const link = schema.marks.link.create({ href: one })
          if (selection.empty) return put(new Slice(Fragment.from(schema.text(one, [link])), 0, 0))
          if (selection.$from.sameParent(selection.$to)) { view.dispatch(state.tr.addMark(selection.from, selection.to, link)); return true }
        }
        // Code keeps its lines and spaces, in a block of its own. A word or a line of it can also go into a sentence.
        const html = data.getData('text/html'), named = language && !['markdown', 'plaintext'].includes(language)
        const code = named ? language : language ? null : html ? one.includes('\n') ? codeInPage(html) : null : codeInText(text)
        if (code !== null) return put(new Slice(Fragment.from(schema.nodes.code_block.create({ language: code }, schema.text(plainSpaces(text).replace(/^\n+|\s+$/g, '')))), 0, 0))
        // Formatted text from a web page or a document keeps its format.
        if (html && !language) return false
        const doc = ctx.get(parserCtx)(text)
        return doc?.content.size ? put(sliceOf(doc.content)) : false
      },
    },
  })
})

let formatted = false
/** Copies the selection once with its formatting too, for apps such as Mail that don't know Markdown. */
export function copyFormatted() {
  formatted = true
  try { document.execCommand('copy') } finally { formatted = false }
}
