// Full paths of files, such as "/Users/me/Documents/Weather plan.md", and how links lead to them.

let home = '', root = '', scratch = ''
/** The home folder, the notes folder and the file of the scratch window. The Mac tells them at the start. */
export function setPlaces(p) { ({ home, root, scratch } = p) }
export const homeFolder = () => home
export const notesFolder = () => root

export const encode = path => path.split('/').map(p => encodeURIComponent(p).replace(/[()!'*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())).join('/')
/** The address under which the app gives a file to the web view. */
export const fileURL = path => '/file' + encode(path)

const decode = text => { try { return decodeURIComponent(text) } catch { return text } }
function tidy(path) {
  const out = []
  for (const p of path.split('/')) if (p === '..') out.pop(); else if (p && p !== '.') out.push(p)
  return '/' + out.join('/')
}

/** The file a link in the page `from` points to, or null for a web address or a place in the same page. */
export function resolve(href, from) {
  const link = (href ?? '').trim()
  if (/^file:\/\//i.test(link)) return tidy(decode(link.replace(/^file:\/\/(localhost)?/i, '').replace(/[?#].*$/, '')))
  if (!link || link.startsWith('#') || /^[a-z][a-z0-9+.-]*:/i.test(link)) return null
  const path = decode(link.replace(/[?#].*$/, ''))
  if (!path) return null
  if (path === '~' || path.startsWith('~/')) return tidy(home + path.slice(1))
  return tidy(path.startsWith('/') ? path : folderOf(from) + '/' + path)
}

/** A short form of a path for people and for Claude: "~/Desktop/a.png". */
export const tilde = path => home && (path === home || path.startsWith(home + '/')) ? '~' + path.slice(home.length) : path

/** The address of a file anywhere on this Mac, for a link. It stays readable, because Claude reads it
 *  too: spaces stay, and only what would end the address is escaped. */
export const address = path => tilde(path).replace(/[%#?]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase())

/** The address of `to` for a link in the page `from`. The same as `relative` in core/organize.blood. */
export function relative(from, to) {
  const a = from.split('/'), b = to.split('/')
  let same = 0
  while (same < a.length - 1 && same < b.length - 1 && a[same] === b[same]) same++
  return '../'.repeat(a.length - 1 - same) + encode(b.slice(same).join('/'))
}

/** The address of `to` for a link in `from`. Files link to each other with relative addresses, which are
 *  updated when a file gets another name. The scratch text will be somewhere else soon, in Claude or in
 *  a file, so its links hold the whole path. */
export const linkTo = (from, to) => isPage(to) && from !== scratch ? relative(from, to) : address(to)
/** The same link once the scratch text is the file `path`. */
export function settled(href, path) {
  const to = resolve(href, scratch)
  return to && isInNotes(to) && isPage(to) ? relative(path, to) + (/[?#].*$/.exec(href)?.[0] ?? '') : href
}
/** The folder for a new file that is linked from `from`. */
export const newFolder = from => from === scratch ? root : folderOf(from)

export const nameOf = path => path.split('/').pop().replace(/(?!^)\.[^.]+$/, '')
export const folderOf = path => path.slice(0, path.lastIndexOf('/')) || '/'
export const isInNotes = path => path.startsWith(root + '/')
/** The folder inside the notes folder, or an empty string. */
export const groupOf = path => isInNotes(path) ? folderOf(path).slice(root.length + 1) : ''
/** Where a file is, for a list: the folder inside the notes, or the whole folder of a file from elsewhere. */
export const placeOf = path => isInNotes(path) ? groupOf(path) : tilde(folderOf(path))

export const isPicture = path => /\.(png|jpe?g|gif|webp|heic|tiff?|bmp|avif|svg)$/i.test(path)
export const isPage = path => path.startsWith('/') && /[^/]\.(md|markdown)$/i.test(path)

/** The description of a picture, made from its file name. The date of a screenshot says nothing about it. */
export function describePicture(path) {
  const words = nameOf(path).replace(/[-_\s\u202f]+/g, ' ').trim()
  if (/^(Screenshot|Screen Shot|CleanShot) \d/i.test(words)) return 'Screenshot'
  return words && words[0].toUpperCase() + words.slice(1)
}

/** A file name made from the first words of a text, or an empty string. */
export function fileName(text) {
  const words = text.replace(/[/:\\\u0000-\u001f\ufffc]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+\s*/, '')
  if (words.length <= 60) return words
  const cut = words.slice(0, 60)
  return cut.slice(0, cut.lastIndexOf(' ') > 20 ? cut.lastIndexOf(' ') : 60).trim()
}
