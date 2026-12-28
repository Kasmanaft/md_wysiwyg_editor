// The main window. It shows whatever the address after # names: a file by its full path, the list of
// all files, or a search. WebKit keeps the history, so back, forward and the two-finger swipe work.
import { copyFormatted } from './clipboard.js'
import { asLines, detailsOf } from './details.js'
import { openDocument, read } from './document.js'
import { FILES, filesPage } from './files.js'
import { formatBar } from './formatbar.js'
import { encode, groupOf, isInNotes, isPage, isPicture, nameOf, resolve, setPlaces } from './links.js'
import { el, toast } from './list.js'
import { organizer } from './organize.js'
import { quickOpen } from './pick.js'
import { SEARCH, findBar, searchPage } from './search.js'

const act = message => webkit.messageHandlers.act.postMessage(message)
const native = (what, path) => act({ do: what, file: path ? { path } : null })
const here = () => decodeURIComponent(location.hash.slice(1))
let files = [], shown = {}
/** Files that were left while a question about them was still open. Their text is not on disk. */
const held = new Map()
/** The path of a new file that isn't on disk yet. */
let begun = null

const find = path => files.find(f => f.path === path)
/** Whether a link leads somewhere. About files outside the notes folder, nobody knows before opening them. */
const exists = path => !isPage(path) || !isInNotes(path) || !!find(path)
const groups = () => [...new Set(files.filter(f => isInNotes(f.path)).map(f => groupOf(f.path)).filter(Boolean))]
const editor = () => shown.editor
/** The editor while it can be seen. Nothing may change a file that is hidden behind its Markdown source. */
const visible = () => shown.source?.on ? null : editor()
const bar = formatBar(visible), finder = findBar(visible)

function keepPlace(more = {}) {
  try { history.replaceState({ ...history.state, y: scrollY, ...more }, '') } catch { /* WebKit limits how often this can be called. */ }
}

const app = {
  go(path) { if (path !== here()) { keepPlace(); location.hash = encode(path) } },
  replace(path) { location.replace('#' + encode(path)) },
  /** Opens a file from anywhere but the sidebar, so it is a recent one from now on. */
  open(path) {
    if (isPage(path)) act({ do: 'opened', path })
    if (isPage(path) || path.startsWith(FILES)) app.go(path)
    else if (isPicture(path)) native('look', path)
    else native('reveal', path)
  },
  pick(path) { keepPlace({ picked: path }); native('pick', path?.startsWith('/') ? path : null) },
  find,
}

const pages = organizer({
  lock: () => shown.lock?.() ?? (() => {}),
  finish: () => md.finish(),
  async moved(from, to) { if (shown.path === from) await shown.moved(to) },
  trashed(path) { if (here() === path) { if (shown.path === path) shown.close(); shown = {}; app.replace(FILES) } },
})

/** An open file got another name: the address changes, and everything else stays as it is. */
function renamed(from, to) {
  pages.remember(from, to)
  if (begun === from) begun = null
  if (here() !== from) return
  history.replaceState(history.state, '', '#' + encode(to))
  native('pick', to)
  act({ do: 'place', y: scrollY })
}

async function page(path, fresh) {
  const kept = held.get(path)
  if (kept) { held.delete(path); await kept.check(); return kept }
  const again = () => { keepPlace(); show() }
  const doc = await openDocument(path, { fresh, exists, files: () => files, bringIn: from => act({ do: 'take', from }), edited, renamed, gone: again, reopen: again })
  return doc ?? missing(path)
}

/** Shown for a file that doesn't exist. */
function missing(path) {
  const b = el('button', { type: 'button', class: 'push' }, 'Create File')
  b.onclick = () => begin(path)
  return { node: el('p', { class: 'nothing' }, `“${nameOf(path)}” doesn’t exist`, el('br'), b) }
}

async function view(path) {
  if (path.startsWith(FILES)) return filesPage(path.slice(FILES.length), files, app)
  if (path.startsWith(SEARCH)) return searchPage(path.slice(SEARCH.length), app)
  return isPage(path) ? page(path, begun === path) : missing(path)
}

async function loadFiles() {
  const reply = await fetch('/app/library.json')
  if (!reply.ok) return
  files = await reply.json()
  act({ do: 'groups', groups: groups() })
}

/** Saves a file that is no longer shown. If that isn't possible yet, its text stays in memory. */
let leaving = Promise.resolve()
function leave(old) {
  if (!old.save) return
  leaving = leaving.then(async () => {
    await old.save(true)
    if (old.unsaved()) held.set(old.path, old); else old.close()
  })
}

/** The rows of the inspector for the open file. */
let details = [], sent = '', drawing
function showDetails() {
  details = detailsOf(editor(), here())
  const lines = asLines(details)
  if (lines !== sent) { sent = lines; act({ do: 'details', rows: lines }) }
}
/** After every change in the file. */
function edited() {
  clearTimeout(drawing)
  drawing = setTimeout(showDetails, 300)
}
/** What the menus need to know about the file. */
let known = ''
function tellState() {
  const node = visible()?.editable && visible().view.state.selection.node
  const state = { source: !!shown.source?.on, picture: node?.type?.name === 'image' }
  if (JSON.stringify(state) !== known) { known = JSON.stringify(state); act({ do: 'state', ...state }) }
}
document.addEventListener('selectionchange', () => setTimeout(tellState))

/** The folders, and where the last file was scrolled to when the app quit. */
let first = act({ do: 'start' }).then(p => { setPlaces(p); return p.y })
let turn = 0
async function show() {
  const mine = ++turn, start = await first, { y = start ?? 0, picked } = history.state ?? {}
  first = null
  const path = here()
  bar.hide()
  finder.close(false)
  await shown.save?.(true)
  await leaving
  await pages.done
  await loadFiles()
  // A file that was renamed in the meantime is found under its new name.
  const now = pages.now(path, to => !!find(to))
  if (now !== path && here() === path) { app.replace(now); return }
  // At the very first start, or if the last file is gone, there is an empty file to write in.
  const none = !path || start !== null && isPage(path) && await read(path) === null
  // Finder can have opened a file in the meantime. That one comes next.
  if (here() !== path) return
  if (none) { begun = pages.free('Untitled', to => !!find(to)); app.replace(begun); return }
  if (begun && begun !== path) begun = null
  const next = await view(path)
  // The old file stays until the pictures of the new one are ready, so nothing jumps or flashes.
  await Promise.race([next.ready, new Promise(r => setTimeout(r, 600))])
  if (mine !== turn) { leave(next); return }
  const old = shown
  shown = next
  document.querySelector('main').replaceChildren(next.node)
  if (old !== next) leave(old)
  scrollTo(0, y)
  hold()
  if (next.select && picked) next.select(picked)
  else native('pick', isPage(path) ? path : null)
  if (next.fresh || path.startsWith(SEARCH)) next.start?.()
  showDetails()
  tellState()
  act({ do: 'place', y: scrollY })
  performance.mark('shown')
}

/** Starts a file. It is only written once there is text in it. */
function begin(path) {
  pages.forget(path)
  begun = path
  if (here() === path) show(); else app.go(path)
}

/** Something changed on disk, perhaps only because this file was saved. */
async function changed() {
  await pages.done
  const before = JSON.stringify(files)
  await loadFiles()
  const same = before === JSON.stringify(files)
  // Another file is about to be shown.
  if (shown.path && shown.path !== here()) return
  if (shown.check) { if (!same) shown.refresh(); await shown.check() }
  else if (shown.again) await shown.again(files)
  else if (!same) { keepPlace(); await show() }
}

/** The file under the pointer, for a click or a context menu. */
function fileAt(target) {
  const a = target.closest?.('a')
  if (a) return resolve(a.getAttribute('href'), here())
  const path = target.closest?.('[data-path]')?.dataset.path
  return path?.startsWith('/') ? path : null
}

let pressed = [0, 0]
document.addEventListener('mousedown', e => { pressed = [e.clientX, e.clientY] }, true)
document.addEventListener('click', e => {
  const link = e.target.closest('a'), to = fileAt(e.target)
  // Selecting text by dragging also ends with a click.
  if (!link || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 4) return
  e.preventDefault()
  const href = link.getAttribute('href')
  if (to) app.open(to)
  else if (href?.startsWith('#')) goToHeading(href.slice(1))
  else act({ do: 'browse', url: href })
})
/** A double click on a picture shows it large, with Quick Look. */
document.addEventListener('dblclick', e => {
  const to = e.target.closest('.picture')?.dataset.path
  if (to) { e.preventDefault(); native('look', to) }
})
/** The picture that was last under the pointer for a context menu. */
let picture = null
document.addEventListener('contextmenu', e => {
  const to = fileAt(e.target), can = !!visible()?.editable
  if (!to && can && !getSelection().toString().trim()) visible().cursorAt(e.clientX, e.clientY)
  act({ do: 'point', file: to ? { path: to } : null, table: can && !!e.target.closest('td, th'), picture: can && !!(picture = e.target.closest('.ProseMirror .picture')), style: can && !!e.target.closest('.ProseMirror') && !e.target.closest('td, th, li, pre, .picture') })
})
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || e.target.isContentEditable || ['input', 'textarea'].includes(e.target.localName)) return
  if (shown.key?.(e.key)) e.preventDefault()
})
// Space on a selected picture opens Quick Look. Otherwise it would replace the picture.
document.addEventListener('keydown', e => {
  const node = visible()?.view.state.selection.node
  if (e.key !== ' ' || node?.type?.name !== 'image' || !e.target.isContentEditable) return
  e.preventDefault()
  e.stopPropagation()
  const to = resolve(node.attrs.src, here())
  if (to) native('look', to)
}, true)

/** The heading that a link such as "#next-steps" names, as on GitHub. */
function goToHeading(name) {
  const slug = text => text.toLowerCase().trim().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-')
  const node = [...document.querySelectorAll('.ProseMirror :is(h1, h2, h3, h4, h5, h6)')].find(h => slug(h.textContent) === decodeURIComponent(name).toLowerCase())
  if (node) scrollBy(0, node.getBoundingClientRect().top - 12)
}

let timer
addEventListener('scroll', () => {
  document.documentElement.classList.toggle('scrolled', scrollY > 0)
  clearTimeout(timer)
  timer = setTimeout(() => { keepPlace(); hold(); act({ do: 'place', y: scrollY }) }, 150)
})
// With another text size or window width, the part being read stays at the top of the window.
let anchor
function hold() {
  const node = [...document.querySelectorAll('.ProseMirror > *, .row')].find(n => n.getBoundingClientRect().bottom > 1)
  const box = node?.getBoundingClientRect()
  anchor = scrollY > 0 && node ? { node, part: box.top / box.height } : null
}
addEventListener('resize', () => {
  if (!anchor?.node.isConnected) return
  const box = anchor.node.getBoundingClientRect()
  scrollBy(0, box.top - anchor.part * box.height)
})
// Before another app is used, everything is on disk.
addEventListener('blur', () => shown.save?.(true))
addEventListener('hashchange', show)
history.scrollRestoration = 'manual'
show()

// Called from the menus and by the app.
globalThis.md = {
  here,
  go: app.go,
  open: app.open,
  newFile: () => begin(pages.free('Untitled', path => !!find(path) || held.has(path))),
  /** A click in the inspector. */
  detail(row) {
    const d = details[row]
    if (!d) return
    if (d.path) { app.open(d.path); return }
    if (shown.source?.on) shown.source.toggle()
    const node = editor()?.view.nodeDOM(d.pos)
    if (node?.nodeType === 1) scrollBy(0, node.getBoundingClientRect().top - 12)
  },
  async source() { await shown.source?.toggle(); tellState() },
  async caption(which) {
    const view = visible()?.editable && visible().view
    if (!view) return
    const at = which === 'pointed' ? picture?.isConnected ? view.posAtDOM(picture, 0) : -1 : view.state.selection.from
    const old = at >= 0 && view.state.doc.nodeAt(at)
    if (old?.type?.name !== 'image') return
    const answer = await act({ do: 'ask', title: 'Caption', ok: 'Save', name: old.attrs.alt, free: true })
    if (!answer || answer.name === old.attrs.alt || view.state.doc.nodeAt(at) !== old) return
    view.dispatch(view.state.tr.setNodeAttribute(at, 'alt', answer.name))
  },
  menu: path => native('menu', path),
  rename: pages.rename,
  moveTo: pages.moveTo,
  trash: pages.trash,
  /** Search in this file, in all files, or for a file by its name. */
  find(what) {
    if (what === 'all') { if (here().startsWith(SEARCH)) shown.start(); else app.go(SEARCH) }
    else if (what === 'open') quickOpen(files, app.open)
    else if (what === 'page') finder.open()
    else finder.step(what === 'next' ? 1 : -1)
  },
  format(name) { if (name === 'link') bar.askLink(); else if (name === 'quote') bar.askQuote(); else if (visible()?.editable) visible().format(name) },
  copyFormatted,
  /** Copies a whole file as Markdown: the open one, or another one by its path. */
  async copyFile(path) {
    const text = path && path !== shown.path ? await read(path) : shown.text?.()
    if (text == null) return
    await act({ do: 'copy', text })
    toast('Copied as Markdown')
  },
  /** Hands the open file to Claude: "code" starts a session in Claude Code, "chat" a new chat. */
  async claude(kind) {
    if (!shown.text?.().trim()) return
    await shown.save()
    const how = await act({ do: 'claude', kind, path: shown.fresh ? '' : shown.path, text: shown.text(), saved: !shown.unsaved() })
    if (how === 'copied') toast('Too long for a link. It is copied, so you can paste it.')
    if (how === 'missing') { await act({ do: 'copy', text: shown.text() }); toast('Claude isn’t installed. The text is copied.') }
  },
  changed,
  /** The notes folder is another one now. */
  async placesChanged() { setPlaces(await act({ do: 'start' })); keepPlace(); await show() },
  /** Saves everything. Returns the files for which that wasn't possible. */
  async finish() {
    await shown.save?.(true)
    await leaving
    return [shown, ...held.values()].filter(d => d.unsaved?.()).map(d => ({ path: d.path, trouble: d.trouble }))
  },
  async resolve(path, how) {
    const d = [shown, ...held.values()].find(d => d.path === path)
    await d[how]()
    return !d.unsaved()
  },
}
