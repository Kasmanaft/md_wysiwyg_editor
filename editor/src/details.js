// What the inspector shows. Blood draws it, so it only gets rows: a level, a name and a path.
import { isPage, isPicture, nameOf, resolve } from './links.js'

const plain = text => text.replace(/\s+/g, ' ').trim()

/** The outline of the file at `path`, and the files it links to. */
export function detailsOf(editor, path) {
  const outline = [], files = new Set(), rows = []
  editor?.view.state.doc.descendants((node, pos) => {
    // The title is already in the toolbar.
    if (node.type.name === 'heading' && plain(node.textContent) && !(pos === 0 && node.attrs.level === 1)) outline.push({ level: node.attrs.level, name: plain(node.textContent), pos })
    const to = resolve(node.marks.find(m => m.type.name === 'link')?.attrs.href, path)
    if (to && !isPicture(to)) files.add(to)
  })
  const top = Math.min(...outline.map(h => h.level))
  const add = (name, list) => { if (list.length) rows.push({ level: 0, name }, ...list) }
  add('Outline', outline.map(h => ({ ...h, level: h.level - top + 1 })))
  add('Links', [...files].map(to => ({ level: 1, name: isPage(to) ? nameOf(to) : to.split('/').pop(), path: to })))
  return rows
}

export const asLines = rows => rows.map(r => [r.level, plain(r.name), r.path ?? ''].join('\t')).join('\n')
