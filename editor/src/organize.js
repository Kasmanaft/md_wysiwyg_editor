// New, renamed, moved and deleted files. Blood changes the files and all the links.
import { TAKEN, numbered, write } from './document.js'
import { fileName, folderOf, isInNotes, nameOf, notesFolder, placeOf } from './links.js'

const FAILED = 2, LINKS_LEFT = 3
const inNotes = (group, name) => [notesFolder(), group, name].filter(Boolean).join('/')
const endingOf = path => /\.[^./]+$/.exec(path)[0]

/** `app` is made in page.js. */
export function organizer(app) {
  /** Where renamed files are now, so that going back still finds them. */
  const known = new Map()
  let working = Promise.resolve()
  const ask = question => webkit.messageHandlers.act.postMessage({ do: 'ask', ...question })
  const tell = (title, info) => ask({ title, info })
  const taken = path => tell(`A file named “${nameOf(path)}” already exists in “${placeOf(path) || nameOf(folderOf(path))}”`, 'Choose another name.')

  /** Runs one change at a time. Until it is done, changes in the folder are not looked at. */
  function alone(job) {
    const mine = working.then(job)
    working = mine.catch(e => console.error(e))
    return mine
  }
  /** Everything has to be on disk before a file moves. */
  async function settled(path) {
    const open = await app.finish()
    if (!open.length) return true
    const other = open.find(o => o.path === path) ?? open[0]
    await tell(`“${nameOf(other.path)}” has changes that aren’t saved yet`, 'Open the file and answer the question at the top first.')
    return false
  }
  function remember(from, to) {
    known.delete(to)
    known.set(from, to)
  }

  const move = (from, to) => alone(async () => {
    if (from === to || !await settled(from)) return 0
    const unlock = app.lock()
    try {
      const result = await write('move', from, to)
      if (result === FAILED) await tell(`“${nameOf(from)}” couldn’t be moved`)
      if (result === LINKS_LEFT) await tell(`Some links to “${nameOf(from)}” couldn’t be updated`, 'They still use the old name.')
      if (result === TAKEN || result === FAILED) return result
      remember(from, to)
      await app.moved(from, to)
      return result
    } finally { unlock() }
  })

  return {
    get done() { return working },
    remember,
    /** A new file starts at this path, so the path no longer leads to a renamed one. */
    forget: path => known.delete(path),
    /** The present path of a file that was renamed, or the same path. */
    now(path, exists) {
      for (let i = 0; i < 50 && !exists(path) && known.has(path); i++) path = known.get(path)
      return path
    },
    /** A free path for a new file. */
    free(name, exists) {
      const path = inNotes('', `${fileName(name) || 'Untitled'}.md`)
      let n = 1
      while (exists(numbered(path, n))) n++
      return numbered(path, n)
    },
    async rename(path) {
      let name = nameOf(path)
      for (;;) {
        const answer = await ask({ title: `Rename “${nameOf(path)}”`, ok: 'Rename', name })
        if (!answer) return
        name = answer.name
        const to = `${folderOf(path)}/${name}${endingOf(path)}`
        if (await move(path, to) !== TAKEN) return
        await taken(to)
      }
    },
    /** Moves a file into a folder of the notes folder. Without a `group`, it asks for a new one. */
    async moveTo(path, group) {
      if (group === null) {
        const answer = await ask({ title: 'New Folder', info: `“${nameOf(path)}” moves into it.`, ok: 'Create', name: '' })
        if (!answer) return
        group = answer.name
      }
      const to = inNotes(group, nameOf(path) + endingOf(path))
      if (await move(path, to) === TAKEN) await taken(to)
    },
    async trash(path) {
      if (!isInNotes(path) && !await ask({ title: `Move “${nameOf(path)}” to the Trash?`, info: `It is in “${placeOf(path)}”, not in your notes folder.`, ok: 'Move to Trash' })) return
      await alone(async () => {
        if (!await settled(path)) return
        const unlock = app.lock()
        const why = await webkit.messageHandlers.act.postMessage({ do: 'trash', path })
        if (why == null) app.trashed(path)
        else await tell(`“${nameOf(path)}” couldn’t be moved to the Trash`, why)
        unlock()
      })
    },
  }
}
