// An open file. It saves what is typed and notices when another app changes the same file. Nothing
// is ever overwritten without a copy.
import { comparison } from './compare.js'
import { el } from './list.js'
import { fileName, fileURL, folderOf, nameOf } from './links.js'
import { open } from './milkdown.js'

const PAUSE = 1000, LONGEST = 10000
export const SAVED = 0, CHANGED = 1, TAKEN = 1
export const write = (how, path, text, opened = '') => webkit.messageHandlers.write.postMessage({ how, path, text, opened })

/** The text of a file, or null if there is none. */
export async function read(path) {
  const reply = await fetch(fileURL(path))
  return reply.ok ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(await reply.arrayBuffer()) : null
}

/** A file without a name of its own is named after its first line. */
const UNNAMED = /^Untitled( \d+)?$/
export const numbered = (path, n) => n < 2 ? path : path.replace(/(\.[^./]+)$/, ` ${n}$1`)

/**
 * `edited` is called after every change, `renamed` when the file gets another name, `gone` when it no
 * longer exists, and `reopen` when it has to be loaded again. With `fresh`, the file doesn't exist yet
 * and is made with the first words. With `stays`, a text whose file was deleted is written again.
 */
export async function openDocument(path, { fresh = false, stays = false, exists, files, bringIn, edited = () => {}, renamed = () => {}, gone = () => {}, reopen = () => {} }) {
  let opened = fresh ? '' : await read(path)
  if (opened === null) return null
  const node = el('div', { class: 'page' }), bar = el('div', { class: 'bar', role: 'status' }), article = el('article')
  const area = el('textarea', { class: 'markdown', spellcheck: 'false', 'aria-label': 'Markdown source' })
  node.append(article)
  let timer, since = 0, trouble = null, shownTheirs = null, queue = Promise.resolve(), closed = false

  // Reading and writing the file happens strictly one after the other.
  const inTurn = job => (queue = queue.then(job).catch(e => { console.error(e); say('failed') }))
  function onEdit() {
    edited()
    since ||= Date.now()
    clearTimeout(timer)
    timer = setTimeout(() => save(), Date.now() - since > LONGEST ? 0 : PAUSE)
  }
  const editor = await open(article, opened, { from: () => path, exists, files, bringIn, onEdit })

  // The Markdown itself, for the rare time it is needed. A file that the page can't show exactly is edited here.
  const source = {
    on: false,
    /** The text as it was put into the field, and what the field made of it. */
    given: '', shown: '',
    /** The page doesn't show the newest text, so it has to be loaded again. */
    stale: false,
    fill(text) {
      const { selectionStart, selectionEnd } = area
      source.given = text
      area.value = text
      source.shown = area.value
      area.setSelectionRange(selectionStart, selectionEnd)
      source.grow()
    },
    /** A text field only knows one kind of line ending. */
    text: () => area.value === source.shown ? source.given : source.given.includes('\r\n') ? area.value.replace(/\n/g, '\r\n') : area.value,
    grow() { area.style.height = 'auto'; area.style.height = `${area.scrollHeight}px` },
    async toggle() {
      if (shownTheirs) showPage()
      if (!source.on) {
        source.on = true
        node.append(area)
        showPage()
        source.fill(editor.markdown())
        area.setSelectionRange(0, 0)
        area.focus({ preventScroll: true })
        scrollTo(0, 0)
        if (trouble === 'fixed') say(null)
        return
      }
      const now = source.text()
      source.on = false
      area.remove()
      showPage()
      if (now !== editor.markdown() || source.stale) {
        try { if (source.stale || !editor.editable) throw new Error('has to be loaded again'); editor.update(now) } catch {
          // The page is loaded again from the file, so the file has to be right first.
          source.on = true
          node.append(area)
          await save()
          if (now !== opened) { showPage(); return }
          source.on = false
          reopen()
          return
        }
        onEdit()
      }
      if (!editor.editable) say('fixed')
      editor.view.focus({ preventScroll: true })
      scrollTo(0, 0)
    },
  }
  area.addEventListener('input', () => { source.grow(); onEdit() })

  const text = () => source.on ? source.text() : editor.markdown()
  const save = leaving => inTurn(() => store(leaving === true))
  const unsaved = () => text() !== opened

  const words = {
    changed: ['This file was changed by another app', ['Keep Mine', keepMine], ['Use Theirs', useTheirs], ['Compare', compare]],
    deleted: ['This file was deleted by another app', ['Keep Mine', keepMine], ['Close File', useTheirs]],
    failed: ['This file couldn’t be saved', ['Try Again', () => save()]],
    fixed: ['This file has parts that can’t be edited here', ['Edit Markdown Source', () => source.toggle()]],
  }
  function say(what) {
    if (what !== 'changed') showPage()
    if (what === trouble) return
    trouble = what
    bar.remove()
    if (!what) return
    const [message, ...buttons] = words[what]
    bar.replaceChildren(el('span', {}, message), ...buttons.map(([name, act]) => { const b = el('button', { type: 'button' }, name); b.onclick = () => answer(act, b); return b }))
    node.prepend(bar)
  }
  const focus = () => source.on ? area.focus() : editor.view.focus()

  /** After an answer, typing goes on where it stopped. */
  async function answer(act, button) {
    await act(button)
    if (!shownTheirs && !trouble && node.isConnected) focus()
  }

  async function store(leaving) {
    clearTimeout(timer)
    since = 0
    const now = text()
    if (now !== opened && trouble !== 'changed' && trouble !== 'deleted') {
      const result = fresh ? await make(now) : await write('save', path, now, opened)
      if (result === SAVED) { opened = now; if (trouble !== 'fixed') say(null) }
      else if (result === CHANGED) await check()
      else say('failed')
    }
    if (!fresh && !unsaved()) await nameIt(leaving)
  }

  /** Writes a new file. Another one can have taken its name in the meantime. */
  async function make(now) {
    if (!now.trim()) return SAVED
    for (let n = 1; n < 100; n++) {
      const to = numbered(path, n), result = await write('create', to, now)
      if (result === TAKEN) continue
      if (result === SAVED) { fresh = false; if (to !== path) moved(to) }
      return result
    }
  }

  /** Names a new file after its first line, once that line is finished. */
  async function nameIt(leaving) {
    if (!UNNAMED.test(nameOf(path)) || source.on) return
    const { text: line, busy } = editor.first(), name = fileName(line)
    if (!name || UNNAMED.test(name) || busy && !leaving) return
    for (let n = 1; n < 100; n++) {
      const to = numbered(`${folderOf(path)}/${name}.md`, n), result = await write('move', path, to)
      if (result === TAKEN) continue
      if (result === SAVED || result === 3) moved(to)
      return
    }
  }
  function moved(to) {
    const from = path
    path = to
    editor.refresh()
    renamed(from, to)
  }

  /** Compares the file with what is shown. */
  async function check() {
    if (fresh || closed) return
    const disk = await read(path), now = text()
    if (disk === opened) {
      if (trouble === 'changed' || trouble === 'deleted') { say(null); await store() }
    } else if (disk === now) { opened = disk; say(null) }
    else if (disk === null && stays) { fresh = true; opened = ''; await store() }
    else if (now !== opened) { say(disk === null ? 'deleted' : 'changed'); if (shownTheirs !== null) await showTheirs() }
    else if (disk === null) gone()
    else take(disk)
  }

  function take(disk) {
    if (source.on) {
      source.fill(disk)
      source.stale = true
      opened = disk
      say(null)
      return
    }
    if (!editor.editable) { opened = editor.markdown(); reopen(); return }
    // The block at the top of the window stays where it is.
    const top = [...editor.view.dom.children].find(b => b.getBoundingClientRect().bottom > 0), was = top?.getBoundingClientRect().top
    try { editor.update(disk) } catch (e) { console.warn(e); opened = editor.markdown(); reopen(); return }
    opened = disk
    say(null)
    if (top?.isConnected && scrollY > 0) scrollBy(0, top.getBoundingClientRect().top - was)
  }

  /** Writes a version that is about to be given up beside the backups. */
  async function setAside(version) { if (await write('aside', path, version) !== SAVED) throw new Error('no copy could be made') }

  function keepMine() {
    return inTurn(async () => {
      const disk = await read(path), mine = text()
      if (disk !== null) await setAside(disk)
      const result = await (disk === null ? write('create', path, mine) : write('save', path, mine, disk))
      if (result === SAVED) { opened = mine; say(null) }
      else if (result === CHANGED) await check()
      else say('failed')
    })
  }
  function useTheirs() {
    return inTurn(async () => {
      const disk = await read(path)
      if (unsaved()) await setAside(text())
      if (disk === null) { opened = text(); say(null); gone() }
      else take(disk)
    })
  }

  async function showTheirs() {
    const theirs = await read(path)
    if (theirs === null) return
    shownTheirs?.remove()
    shownTheirs = comparison(text(), theirs)
    article.hidden = area.hidden = true
    node.append(shownTheirs)
  }
  function showPage() {
    shownTheirs?.remove()
    shownTheirs = null
    article.hidden = source.on
    area.hidden = !source.on
    const b = bar.querySelector('button:nth-of-type(3)')
    if (b) b.textContent = 'Compare'
  }
  async function compare(button) {
    if (shownTheirs) { showPage(); focus(); return }
    await showTheirs()
    button.textContent = 'Hide Comparison'
  }
  if (!editor.editable) say('fixed')
  return {
    get path() { return path },
    /** True until the file is on disk. */
    get fresh() { return fresh },
    node,
    editor,
    text,
    save,
    check: () => inTurn(check),
    keepMine,
    useTheirs,
    unsaved,
    source,
    focus,
    get trouble() { return trouble },
    /** The file has another name now, or is in another folder. Its own links may have changed with it. */
    moved: to => { moved(to); return inTurn(check) },
    refresh: editor.refresh,
    lock() {
      const unlock = editor.lock()
      area.readOnly = true
      return () => { unlock(); area.readOnly = false }
    },
    start: editor.title,
    /** Empties the file. The text goes to the backups first. */
    clear: () => inTurn(async () => { if (text().trim()) await setAside(text()); if (source.on) { area.value = ''; source.grow() } else editor.clear(); await store() }),
    close() { closed = true; clearTimeout(timer); editor.close() },
    ready: Promise.all([...article.querySelectorAll('img')].map(i => i.decode().catch(() => {}))),
  }
}
