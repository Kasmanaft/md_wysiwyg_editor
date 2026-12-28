import { Editor, defaultValueCtx, editorViewCtx, editorViewOptionsCtx, parserCtx, remarkCtx, remarkStringifyOptionsCtx, rootCtx, serializerCtx } from '@milkdown/kit/core'
import { commonmark, imageSchema, insertHrInputRule, remarkPreserveEmptyLinePlugin, syncHeadingIdPlugin } from '@milkdown/kit/preset/commonmark'
import { gfm, taskCheckboxPlugin } from '@milkdown/kit/preset/gfm'
import { history } from '@milkdown/kit/plugin/history'
import { Plugin, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose, $view } from '@milkdown/kit/utils'
import { clipboard, selected } from './clipboard.js'
import { codeBlock, codeKeys } from './code.js'
import { codeColours } from './colours.js'
import { dividerShortcut, format, taskShortcut } from './format.js'
import { incoming, linkShortcut } from './insert.js'
import { keeper, splitFrontMatter } from './keep.js'
import { fileURL, nameOf, resolve } from './links.js'
import { quoteAt, quoteSources } from './quote.js'

/** A picture from this Mac or from the web, with its description as a caption. */
const picture = from => $view(imageSchema.node, () => node => {
  const { src, alt } = node.attrs, to = resolve(src, from()), loads = to || /^(https:|data:image\/)/i.test(src)
  const dom = document.createElement('span'), caption = document.createElement('span')
  dom.className = 'picture'
  if (to) dom.dataset.path = to
  caption.className = 'caption'
  caption.textContent = alt || (loads ? '' : src)
  if (loads) {
    const img = dom.appendChild(document.createElement('img'))
    img.src = to ? fileURL(to) : src
    img.alt = alt
    img.draggable = false
    img.onerror = () => { img.remove(); caption.textContent = to ? `“${nameOf(to)}” can’t be shown` : `${src} can’t be loaded` }
  }
  dom.append(caption)
  return { dom }
})

/** Marks links to files that don't exist. */
const missingLinks = (from, exists) => $prose(() => new Plugin({
  props: {
    decorations(state) {
      const found = []
      state.doc.descendants((node, at) => {
        const link = node.marks.find(m => m.type.name === 'link'), to = link && resolve(link.attrs.href, from())
        if (to && !exists(to)) found.push(Decoration.inline(at, at + node.nodeSize, { class: 'missing', title: `“${nameOf(to)}” doesn’t exist` }))
      })
      return DecorationSet.create(state.doc, found)
    },
  },
}))

// The first two change the document on their own: one writes <br /> for every empty line, the other
// gives headings an id that nothing here uses. The last one leaves no line below a divider.
const quiet = new Set([remarkPreserveEmptyLinePlugin, syncHeadingIdPlugin, insertHrInputRule].flat())

/**
 * Shows Markdown in `root`. `from` returns the file's own path, for its links and pictures. `files` returns
 * every known file, `bringIn` gives the paths of dropped files, and `onEdit` is called after every change.
 */
export async function open(root, source, { from = () => '/File.md', exists = () => true, files = () => [], bringIn = async () => [], onEdit = () => {} } = {}) {
  let editable = true, locked = false, view, serialize
  const write = content => serialize(view.state.schema.topNodeType.create(null, content)).trimEnd()
  const markdown = () => front + keep(view.state.doc)
  const edits = $prose(() => new Plugin({ view: () => ({ update: (view, was) => { if (view.state.doc !== was.doc) onEdit() } }) }))
  const editor = await Editor.make()
    .config(ctx => {
      ctx.set(rootCtx, root)
      ctx.set(defaultValueCtx, splitFrontMatter(source)[1])
      ctx.set(editorViewOptionsCtx, { editable: () => editable && !locked, attributes: { spellcheck: 'true' } })
      ctx.update(remarkStringifyOptionsCtx, o => ({ ...o, bullet: '-', rule: '-', emphasis: '*', strong: '*', listItemIndent: 'one' }))
    })
    .use([...commonmark, ...gfm].flat().filter(p => !quiet.has(p))).use(history).use(taskCheckboxPlugin).use(picture(from)).use(codeBlock).use(codeKeys).use(codeColours).use(missingLinks(from, exists)).use(quoteSources).use(dividerShortcut).use(taskShortcut).use(linkShortcut(from, files)).use(incoming(from, bringIn)).use(clipboard(from, write, markdown)).use(edits)
    .create()
  const { ctx } = editor
  view = ctx.get(editorViewCtx)
  serialize = ctx.get(serializerCtx)

  let front, keep
  /** From now on, `text` is the original that edits are compared with. */
  function base(text) {
    const [head, body] = splitFrontMatter(text)
    const blocks = ctx.get(remarkCtx).parse(body).children.filter(n => n.type !== 'definition')
    front = head
    keep = keeper(body, blocks.map(n => [n.position.start.offset, n.position.end.offset]), view.state.doc, write)
  }
  // A file that can't be written back exactly as it was is only shown. It can be edited as Markdown source.
  try { base(source); editable = markdown() === source } catch { editable = false }
  if (!editable) { front = ''; keep = () => source; view.setProps({}) }

  return {
    view,
    markdown,
    get editable() { return editable && !locked },
    /** Nothing can be typed until the returned function is called. */
    lock() {
      locked = true
      view.setProps({})
      return () => { locked = false; view.setProps({}) }
    },
    /** A right click on an empty line selects its line break too, and typing would then join it with the next line. */
    cursorAt(left, top) {
      const at = view.posAtCoords({ left, top })
      if (!at) return
      view.focus()
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))))
    },
    /** A new file begins with its title. An empty title isn't written to the file. */
    title() {
      const { heading } = view.state.schema.nodes
      const tr = view.state.tr.replaceWith(0, view.state.doc.content.size, heading.create({ level: 1 }))
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, 1)).setMeta('addToHistory', false))
      view.focus()
    },
    /** The first line with words, and whether the cursor is still in it. */
    first() {
      const { doc, selection } = view.state
      let text = '', busy = false
      doc.descendants((node, at) => {
        if (text || !node.isTextblock) return !text
        text = node.textBetween(0, node.content.size, '\n', '\n').split('\n').find(l => l.trim()) ?? ''
        busy = !!text && view.hasFocus() && selection.from <= at + node.nodeSize
      })
      return { text, busy }
    },
    /** Puts the cursor at the end. */
    end() {
      view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)).scrollIntoView())
      view.focus()
    },
    clear: () => view.dispatch(view.state.tr.delete(0, view.state.doc.content.size)),
    selected: () => selected(view.state, write),
    plain: () => front + serialize(view.state.doc),
    /** The Markdown with other addresses in its links. `change` turns the old one into the new one. */
    relinked(change) {
      const { tr } = view.state
      view.state.doc.descendants((node, at) => {
        const link = node.marks.find(m => m.type.name === 'link'), href = link && change(link.attrs.href)
        if (link && href !== link.attrs.href) tr.addMark(at, at + node.nodeSize, link.type.create({ ...link.attrs, href }))
      })
      return front + keep(tr.doc)
    },
    /** Shows a newer version from disk. The cursor and everything that is the same stay in place. */
    update(text) {
      const doc = ctx.get(parserCtx)(splitFrontMatter(text)[1])
      const start = view.state.doc.content.findDiffStart(doc.content)
      if (start !== null) {
        let { a, b } = view.state.doc.content.findDiffEnd(doc.content)
        const overlap = start - Math.min(a, b)
        if (overlap > 0) { a += overlap; b += overlap }
        view.dispatch(view.state.tr.replace(start, a, doc.slice(start, b)).setMeta('addToHistory', false))
      }
      if (!view.state.doc.eq(doc)) throw new Error('the new version does not fit')
      base(text)
      if (markdown() !== text) throw new Error('the new version cannot be written back')
    },
    /** Draws the links again, after files came or went. */
    refresh: () => view.dispatch(view.state.tr),
    format: (name, value) => { view.focus(); return format(ctx, view, name, value) },
    /** The author and address of the quote around the cursor, or null. */
    quote: () => quoteAt(view.state),
    close: () => editor.destroy(),
  }
}
