// The colours in code blocks. They are only drawn over the text, so the file and what is copied stay the same.
import { codeBlockSchema } from '@milkdown/kit/preset/commonmark'
import { Plugin } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { guessLanguage } from './detect.js'
import { highlight, knows } from './languages.js'
/** Longer blocks stay plain, so that typing in them never has to wait. */
const LONGEST = 50000

/** The kinds of words that highlight.js knows, as the few colours in page.css. */
const COLOURS = {
  keyword: 'keyword', 'selector-tag': 'keyword', 'template-tag': 'keyword', name: 'keyword', doctag: 'keyword',
  string: 'string', regexp: 'string', char: 'string', link: 'string',
  number: 'number', literal: 'number', symbol: 'number', bullet: 'number',
  comment: 'comment', quote: 'comment',
  title: 'title', section: 'title',
  type: 'type', built_in: 'type', class: 'type',
  attr: 'name', attribute: 'name', property: 'name', variable: 'name', 'template-variable': 'name', 'selector-class': 'name', 'selector-id': 'name', 'selector-attr': 'name', 'selector-pseudo': 'name',
  meta: 'meta',
  addition: 'added', deletion: 'removed',
  // Code inside a string, such as ${name}.
  subst: null,
}

const guesses = new WeakMap()
/** The likely language of a block that names none. It is only shown, and not written to the file. */
export function guessOf(node) {
  if (node.attrs.language) return ''
  if (!guesses.has(node)) guesses.set(node, guessLanguage(node.textContent))
  return guesses.get(node)
}

/** The coloured parts of a block: where each one starts and ends in its text, and its colour. */
function partsOf(node) {
  const language = node.attrs.language || guessOf(node), text = node.textContent, parts = []
  if (!text || text.length > LONGEST || !knows(language)) return parts
  let at = 0
  const walk = (children, colour) => {
    for (const child of children) {
      if (child.type === 'text') {
        const end = at + child.value.length
        if (colour) parts.push([at, end, `code-${colour}`])
        at = end
      } else {
        const kind = child.properties.className[0].replace('hljs-', '')
        walk(child.children, kind in COLOURS ? COLOURS[kind] : colour)
      }
    }
  }
  // A mistake in the rules for a language must not get in the way of writing.
  try { walk(highlight(language, text).children, null) } catch { return [] }
  return parts
}

/** A block that wasn't edited is still the same node, so its parts are only worked out once. */
const known = new WeakMap()
function colour(node, at) {
  if (!known.has(node)) known.set(node, partsOf(node))
  return known.get(node).map(([from, to, name]) => Decoration.inline(at + 1 + from, at + 1 + to, { class: name }))
}

export const codeColours = $prose(ctx => {
  const type = codeBlockSchema.type(ctx)
  function blocksIn(doc) {
    const blocks = []
    doc.descendants((node, at) => { if (node.type === type) blocks.push([node, at]); return !node.isTextblock })
    return blocks
  }
  function draw(doc) {
    const blocks = blocksIn(doc)
    return { blocks, drawn: DecorationSet.create(doc, blocks.flatMap(([node, at]) => colour(node, at))) }
  }
  const plugin = new Plugin({
    state: {
      init: (config, { doc }) => draw(doc),
      apply(tr, was) {
        if (!tr.docChanged) return was
        // Typing outside of code only moves the colours along.
        const blocks = blocksIn(tr.doc), same = blocks.length === was.blocks.length && blocks.every(([node, at], i) => {
          const moved = tr.mapping.mapResult(was.blocks[i][1])
          return was.blocks[i][0] === node && moved.pos === at && !moved.deletedAfter
        })
        return same ? { blocks, drawn: was.drawn.map(tr.mapping, tr.doc) } : draw(tr.doc)
      },
    },
    props: { decorations: state => plugin.getState(state).drawn },
  })
  return plugin
})
