// The scratch window: a place to put a reply together. It keeps its text until it is emptied, but it
// never shows up among the files.
import { copyFormatted } from './clipboard.js'
import { SAVED, TAKEN, numbered, openDocument, write } from './document.js'
import { formatBar } from './formatbar.js'
import { fileName, notesFolder, resolve, setPlaces } from './links.js'
import { el, toast } from './list.js'
import { findBar } from './search.js'

const act = message => webkit.messageHandlers.act.postMessage(message)
let doc = null, files = []
const visible = () => doc?.source.on ? null : doc?.editor
const bar = formatBar(visible), finder = findBar(visible)

const button = (name, label, run) => {
  const b = el('button', { type: 'button', class: name }, label)
  b.addEventListener('mousedown', e => e.preventDefault())
  b.onclick = run
  return b
}
const copy = button('main', 'Copy', () => md.copyFile()), keep = button('', 'Save as File', () => saveAs()), empty = button('', 'Clear', () => clear())
const foot = el('footer', { role: 'toolbar', 'aria-label': 'Scratch' }, empty, keep, copy)
function look() { const none = !doc.text().trim(); for (const b of [copy, keep, empty]) b.disabled = none }

/** Another app can only change the scratch file on purpose, so it is simply loaded again. */
async function load() {
  const places = await act({ do: 'start' })
  setPlaces(places)
  files = await (await fetch('/app/library.json')).json()
  const old = doc
  doc = await openDocument(places.scratch, { files: () => files, bringIn: from => act({ do: 'take', from }), edited: () => setTimeout(look), gone: load, reopen: load })
  old?.close()
  if (!doc) return
  document.querySelector('main').replaceChildren(doc.node)
  if (!foot.isConnected) document.body.append(foot)
  look()
}

async function clear() {
  await doc.clear()
  look()
  doc.focus()
}

/** Makes a file in the notes folder, named after the first line, and opens it in the main window. */
async function saveAs() {
  const text = doc.text(), base = `${notesFolder()}/${fileName(doc.editor.first().text) || 'Untitled'}.md`
  for (let n = 1; n < 100; n++) {
    const path = numbered(base, n), result = await write('create', path, text.endsWith('\n') ? text : text + '\n')
    if (result === TAKEN) continue
    if (result !== SAVED) { toast('It couldn’t be saved'); return }
    await clear()
    act({ do: 'show', path })
    return
  }
}

let pressed = [0, 0]
document.addEventListener('mousedown', e => { pressed = [e.clientX, e.clientY] }, true)
document.addEventListener('click', e => {
  const link = e.target.closest('a')
  if (!link || Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) > 4) return
  e.preventDefault()
  const href = link.getAttribute('href'), to = resolve(href, doc.path)
  act(to ? { do: 'show', path: to } : { do: 'browse', url: href })
})
document.addEventListener('contextmenu', e => {
  const can = !!visible()?.editable
  if (can && !getSelection().toString().trim()) visible().cursorAt(e.clientX, e.clientY)
  act({ do: 'point', file: null, table: can && !!e.target.closest('td, th'), picture: false, style: can && !!e.target.closest('.ProseMirror') && !e.target.closest('td, th, li, pre, .picture') })
})
addEventListener('blur', () => doc?.save())
const ready = load()
// The window was opened before this page was ready.
ready.then(() => md.begin())

// The same commands as in the main window, as far as they make sense here.
globalThis.md = {
  here: () => doc.path,
  format(name) { if (name === 'link') bar.askLink(); else if (name === 'quote') bar.askQuote(); else if (visible()?.editable) visible().format(name) },
  copyFormatted,
  async copyFile() {
    if (!doc.text().trim()) return
    await act({ do: 'copy', text: doc.text().trimEnd() })
    toast('Copied as Markdown')
  },
  async claude(kind) {
    if (!doc.text().trim()) return
    await doc.save()
    const how = await act({ do: 'claude', kind, path: doc.path, text: doc.text().trimEnd(), saved: !doc.unsaved() })
    if (how === 'copied') toast('Too long for a link. It is copied, so you can paste it.')
    if (how === 'missing') md.copyFile()
  },
  find(what) { if (what === 'page') finder.open(); else if (what === 'next' || what === 'previous') finder.step(what === 'next' ? 1 : -1) },
  source: () => doc.source.toggle(),
  changed: () => doc?.check(),
  /** The window came to the front: typing goes on at the end, or where the cursor was. */
  async begin() { await ready; if (visible() && !visible().view.hasFocus()) { if (doc.text().trim()) doc.focus(); else doc.editor.end() } },
  placesChanged: load,
  async finish() { await doc?.save(); return [] },
}
