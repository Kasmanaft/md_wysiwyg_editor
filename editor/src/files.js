// All files: what is known, by month, and the folders on disk for everything older.
import { choose, el } from './list.js'
import { folderOf, homeFolder, nameOf, notesFolder, placeOf, tilde } from './links.js'

const size = bytes => bytes < 1e6 ? `${Math.max(1, Math.round(bytes / 1e3))} KB` : `${(bytes / 1e6).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`
const date = ms => new Date(ms).toLocaleDateString(undefined, { dateStyle: 'medium' })
const month = ms => new Date(ms).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })

export const FILES = 'files:'
const VIEWS = [['', 'All'], ['favourites', 'Favourites'], ['archived', 'Archived']]

const cells = (...parts) => parts.map(p => el('span', {}, p))
function row(f, where) {
  const name = el('span', { class: 'name' }, nameOf(f.path))
  if (f.favourite) name.append(el('span', { class: 'mark', title: 'Favourite', role: 'img', 'aria-label': 'Favourite' }, '★'))
  if (f.archived) name.append(el('span', { class: 'mark' }, 'Archived'))
  return el('div', { class: f.archived ? 'row old' : 'row', 'data-path': f.path }, name, ...cells(...(where ? [where] : []), date(f.changed), size(f.size)))
}

/** `what` is one of the views, or a folder on disk. */
export function filesPage(what, files, app) {
  const folder = what.startsWith('/') ? what : null
  const field = el('input', { type: 'search', placeholder: 'Filter', 'aria-label': 'Filter', spellcheck: 'false' })
  const tab = (to, name, on) => { const b = el('button', { type: 'button', role: 'tab', 'aria-selected': String(on) }, name); b.onclick = () => app.go(FILES + to); return b }
  const top = el('div', { class: 'tabs' }, el('div', { class: 'views', role: 'tablist' }, ...VIEWS.map(([to, name]) => tab(to, name, to === what)), tab(notesFolder(), 'Folders', !!folder)), field)
  const node = el('div', { class: 'files' }, top)
  let list = null, entries = null, failed = false

  if (folder) {
    // The way to this folder, and the places where files usually are.
    const steps = [], home = homeFolder()
    for (let at = folder; ; at = folderOf(at)) { steps.unshift(at); if (at === home || at === '/') break }
    const go = (to, name) => { const b = el('button', { type: 'button' }, name); b.onclick = () => app.go(FILES + to); return b }
    const usual = [[notesFolder(), 'Notes'], ...['Desktop', 'Documents', 'Downloads'].map(n => [`${home}/${n}`, n])]
    node.append(el('div', { class: 'way' }, el('div', {}, ...steps.flatMap((s, i) => [i ? el('i', {}, '›') : '', go(s, s === home ? 'Home' : s === '/' ? 'Mac' : s.split('/').pop())])), el('div', {}, ...usual.map(([to, name]) => go(to, name)))))
  }

  const wanted = f => {
    const words = field.value.toLowerCase().split(/\s+/).filter(Boolean), name = nameOf(f.path).toLowerCase()
    return words.every(w => name.includes(w))
  }
  function draw() {
    const before = list?.chosen
    list?.node.remove()
    const root = el('div', { class: folder ? 'list disk' : 'list' })
    const shown = (entries ?? files.filter(f => what === 'favourites' ? f.favourite && !f.archived : what === 'archived' ? f.archived : true)).filter(wanted)
    root.append(el('div', { class: 'head' }, ...cells('Name', ...(folder ? [] : ['Folder']), 'Changed', 'Size')))
    if (folder) {
      for (const e of shown) root.append(e.folder ? el('div', { class: 'row', 'data-path': FILES + e.path }, el('span', { class: 'name folder' }, e.path.split('/').pop()), ...cells('', '')) : row(e))
    } else {
      const sorted = [...shown].sort((a, b) => b.changed - a.changed)
      for (const [name, group] of Map.groupBy(sorted, f => month(f.changed))) root.append(el('h2', {}, name), ...group.map(f => row(f, placeOf(f.path) || 'Notes')))
    }
    if (!shown.length) root.append(el('p', { class: 'nothing' }, failed ? `“${tilde(folder)}” can’t be opened` : 'No Files'))
    list = choose(root, app, 'Files')
    node.append(root)
    if (before) list.select(before)
  }
  async function load(newer) {
    if (newer) files = newer
    if (folder) {
      const reply = await fetch('/app/folder' + folder.split('/').map(encodeURIComponent).join('/'))
      failed = !reply.ok
      entries = failed ? [] : await reply.json()
    }
    draw()
  }
  field.addEventListener('input', draw)
  field.addEventListener('keydown', e => {
    if (e.key === 'Escape' && field.value) { field.value = ''; draw() }
    else if (['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) { const first = !list.chosen; if (first) list.key('ArrowDown'); if (!first || e.key === 'Enter') list.key(e.key) }
    else return
    e.preventDefault()
    e.stopPropagation()
  })
  return {
    node,
    ready: load(),
    again: load,
    select: path => list?.select(path),
    key: name => name === 'Backspace' && folder && folder !== '/' ? (app.go(FILES + folderOf(folder)), true) : list?.key(name) ?? false,
  }
}
