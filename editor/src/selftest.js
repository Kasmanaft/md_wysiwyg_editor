// Runs in the real web view, without the mouse or the keyboard: editing, copying and pasting, and how
// many files from a big collection of README files can be edited without changing anything else.
import { undo } from '@milkdown/kit/prose/history'
import { AllSelection, NodeSelection, TextSelection } from '@milkdown/kit/prose/state'
import { toggleCodeBlock } from './code.js'
import { address, describePicture, fileName, fileURL, linkTo, newFolder, relative, resolve, setPlaces, settled } from './links.js'
import { open } from './milkdown.js'

// Uneven on purpose, with things the editor cannot edit.
const MESSY = `---
title:   "Messy"
---
# Messy

*  uneven bullet
*  another
    - nested   item with words

1) first thing
2) second thing

| Part | Size |
|:--|--:|
| Opening   | 35 m |
| Ring | 7 m \\| 8 m |

<div class="keep">raw   HTML</div>

Some <kbd>inline</kbd> words, a footnote[^1] and a line break.\x20\x20
Second line with \\*stars\\* and snake_case_name.

- [ ] Still open
- [x] Done already

> A quote
  that continues

Setext heading
--------------

\`\`\`js title="a.js"
const   code = 1
\`\`\`

![Screenshot](<~/Desktop/Screenshot 2026-12-27 at 5.08.46\u202fPM.png>)

* * *

[^1]: The footnote text.


Last paragraph after two blank lines.
`
// Files that need special care, by name.
const SPECIAL = {
  Messy: MESSY,
  Windows: MESSY.replace(/\n/g, '\r\n'),
  Definitions: '\uFEFF# Links\n\nSee [the gate][gate] here.\n\n[gate]: Star%20gates.md "Gate"\n\nThe middle paragraph.\n\n[scout]: Scout.md\n\nAnother paragraph with [a scout][scout].\n\n[last]: Last.md\n',
  Empty: '',
}
const root = document.querySelector('main')

/** Lines that differ, after removing the shared start and end. */
function changed(a, b) {
  const x = a.split('\n'), y = b.split('\n')
  let s = 0, e = 0
  while (s < x.length && s < y.length && x[s] === y[s]) s++
  while (e < x.length - s && e < y.length - s && x[x.length - 1 - e] === y[y.length - 1 - e]) e++
  let n = Math.abs(x.length - y.length)
  if (n === 0) { for (let i = s; i < x.length - e; i++) if (x[i] !== y[i]) n++ } else n = Math.max(x.length, y.length) - s - e
  return { lines: n, before: x.slice(s, x.length - e), after: y.slice(s, y.length - e) }
}

/** The position of the first plain word inside every top-level block. */
function words(doc) {
  const found = []
  doc.forEach((block, offset) => {
    let hit
    block.descendants((node, pos) => {
      if (hit || !node.isText || node.marks.some(m => /link|code/i.test(m.type.name))) return !hit
      const m = /[A-Za-z]{4,}/.exec(node.text)
      if (m) hit = { type: block.type.name, from: offset + 1 + pos + m.index, word: m[0] }
    })
    if (hit) found.push(hit)
  })
  return found
}

const failed = []
let checks = 0
function same(name, is, want) {
  checks++
  if (JSON.stringify(is) !== JSON.stringify(want)) failed.push(`${name}: ${JSON.stringify(is)} instead of ${JSON.stringify(want)}`)
}
async function on(source, job, more) {
  const editor = await open(root, source, more)
  try { return await job(editor, editor.view) } finally { editor.close(); root.replaceChildren() }
}

async function editing() {
  for (const [name, source] of Object.entries(SPECIAL)) await on(source, (editor, view) => {
    const loaded = view.state
    same(`${name} can be edited`, editor.editable, true)
    same(`${name} stays the same`, editor.markdown(), source)
    if (name === 'Empty') {
      view.dispatch(view.state.tr.insertText('First words', 1))
      same('an empty file', editor.markdown(), 'First words\n')
      return
    }
    // The special lines that must survive every edit.
    const kept = text => (source.includes('\r\n') ? !/[^\r]\n/.test(text) : !text.includes('\r')) && [...source.matchAll(/^\[\w+\]: .*$/gm)].every(([line]) => text.includes(line)) && text.startsWith('\uFEFF') === source.startsWith('\uFEFF')
    const list = words(loaded.doc)
    for (const w of list) {
      view.dispatch(view.state.tr.insertText('Zebra', w.from, w.from + w.word.length))
      same(`${name}, a word in a ${w.type}`, kept(editor.markdown()) && editor.markdown().includes('Zebra'), true)
      view.updateState(loaded)
    }
    const { schema } = view.state, middle = Math.floor(loaded.doc.childCount / 2)
    let at = 0
    for (let i = 0; i < middle; i++) at += loaded.doc.child(i).nodeSize
    view.dispatch(view.state.tr.insert(at, schema.nodes.paragraph.create(null, schema.text('A new paragraph.'))))
    same(`${name}, a new paragraph`, changed(source, editor.markdown()).lines, 2)
    view.updateState(loaded)
    view.dispatch(view.state.tr.delete(at, at + loaded.doc.child(middle).nodeSize))
    same(`${name}, a deleted block`, changed(source, editor.markdown()).after.length <= 1 && kept(editor.markdown()), true)
    view.updateState(loaded)
    view.dispatch(view.state.tr.insertText('Zebra', list[0].from, list[0].from + list[0].word.length))
    undo(view.state, view.dispatch)
    same(`${name}, undo`, editor.markdown(), source)
    view.updateState(loaded)
    // Another app changes two places. The editor follows, and can still write the new file exactly.
    const newer = source.replace(list[0].word, 'Yak') + (source.includes('\r\n') ? '\r\nA new end.\r\n' : '\nA new end.\n')
    editor.update(newer)
    same(`${name}, a newer version`, editor.markdown(), newer)
    editor.update(source)
    same(`${name}, the old version again`, editor.markdown(), source)
  })
  await on('', (editor, view) => {
    editor.title()
    same('an empty title', editor.markdown(), '')
    view.dispatch(view.state.tr.insertText('My plan'))
    same('a title', editor.markdown(), '# My plan\n')
  })
}

/** Selects from the first `a` to the end of the first `b` after it. */
function select(view, a, b = a) {
  let from = -1, to = -1
  view.state.doc.descendants((n, at) => {
    if (!n.isText) return
    if (from < 0 && n.text.includes(a)) from = at + n.text.indexOf(a)
    if (from >= 0 && to < 0 && n.text.includes(b)) to = at + n.text.indexOf(b) + b.length
  })
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)))
}
/** What a real copy command puts on the clipboard. */
function copied(view, type = 'copy') {
  const data = new DataTransfer()
  view.dom.dispatchEvent(new ClipboardEvent(type, { clipboardData: data, bubbles: true, cancelable: true }))
  same('only Markdown is copied', [...data.types].join(), 'text/plain')
  return data.getData('text/plain')
}
function paste(view, parts) {
  const data = new DataTransfer()
  for (const [type, text] of Object.entries(parts)) data.setData(type, text)
  view.dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
}

const PLAN = `# Plan

Some **bold** and *thin* words with \`code\` and [a link](https://example.com).

## Steps

- one **thing**
- two
  - deep
- [ ] open
- [x] done

\`\`\`js
const a = 1
if (a) run()
\`\`\`

> Quoted
>
> — [Someone](https://example.com)

| A | B     |
| - | ----- |
| 1 | **2** |
| 3 | 4     |

![Shot](<~/Desktop/A b.png>)
`

async function copying() {
  await on(PLAN, (editor, view) => {
    const get = (a, b) => { select(view, a, b); return copied(view) }
    same('copy words', get('bold', 'thin'), '**bold** and *thin*')
    same('copy part of a heading', get('St'), 'St')
    same('copy a heading', get('Steps'), '## Steps')
    same('copy blocks', get('Some', 'Steps'), 'Some **bold** and *thin* words with `code` and [a link](https://example.com).\n\n## Steps')
    same('copy a list', get('one', 'deep'), '- one **thing**\n- two\n  - deep')
    same('copy a checklist', get('open', 'done'), '- [ ] open\n- [x] done')
    same('copy code', get('const', 'run()'), 'const a = 1\nif (a) run()')
    same('copy code with text', get('done', 'const a = 1'), '- [x] done\n\n```js\nconst a = 1\n```')
    same('copy a quote', get('Quoted', 'Someone'), '> Quoted\n>\n> — [Someone](https://example.com)')
    view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
    same('copy everything', copied(view), PLAN.trimEnd())
    let at
    view.state.doc.descendants((n, pos) => { if (n.type.name === 'image') at = pos })
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, at)))
    same('copy a picture', copied(view), '![Shot](<~/Desktop/A b.png>)')
    select(view, 'bold', 'words')
    same('cut', copied(view, 'cut'), '**bold** and *thin* words')
    same('after a cut', editor.markdown().split('\n')[2], 'Some  with `code` and [a link](https://example.com).')
  })
}

async function pasting() {
  const into = (source, find, parts) => on(source, (editor, view) => {
    if (find) select(view, find); else view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)))
    paste(view, parts)
    return editor.markdown()
  })
  const text = t => ({ 'text/plain': t })
  same('paste a whole plan', await into('', null, text(PLAN)), PLAN)
  same('paste words', await into('Some old words\n', 'old', text('**new** and `x`')), 'Some **new** and `x` words\n')
  same('paste a heading', await into('', null, text('## Title\n\ntext')), '## Title\n\ntext\n')
  same('paste a list', await into('Before\n\nold\n', 'old', text('- a\n- b')), 'Before\n\n- a\n- b\n')
  same('paste into code', await into('```\nold\n```\n', 'old', text('# not a title\n- no list')), '```\n# not a title\n- no list\n```\n')
  same('paste from VS Code', await into('', null, { 'text/plain': 'let a = 1\n', 'text/html': '<div>let a = 1</div>', 'vscode-editor-data': '{"mode":"typescript"}' }), '```typescript\nlet a = 1\n```\n')
  same('paste from a web page', await into('', null, { 'text/plain': 'Title bold', 'text/html': '<h2>Title</h2><p>so <strong>bold</strong></p><pre><code>x = 1</code></pre>' }), '## Title\n\nso **bold**\n\n```\nx = 1\n```\n')
  same('paste an address', await into('', null, text('https://example.com/a')), '<https://example.com/a>\n')
  same('paste an address on words', await into('Read this now\n', 'this', text('https://example.com/a')), 'Read [this](https://example.com/a) now\n')
  same('paste the path of a picture', await into('', null, text('/Users/me/Desktop/Screenshot 2026-12-27 at 5.08.46\u202fPM.png')), '![Screenshot](<~/Desktop/Screenshot 2026-12-27 at 5.08.46\u202fPM.png>)\n')
  same('paste the address of a picture', await into('', null, text('https://example.com/a.png?w=100')), '![](https://example.com/a.png?w=100)\n')
  same('paste lines', await into('', null, text('one\ntwo')), 'one\ntwo\n')

  // Code from other places arrives as one block, with its lines.
  const shell = 'xcode-select --install\nbrew install node llvm@20\ncurl -fsSL https://blood-lang.org/install.sh | sh', block = (code, language = '') => `\`\`\`${language}\n${code}\n\`\`\`\n`
  const onGitHub = `<meta charset="utf-8"><div class="highlight highlight-source-shell notranslate position-relative" dir="auto"><pre style="font-family: monospace;">${shell.replace(/(https:\S+)/, '<a href="$1">$1</a>')}</pre></div>`
  same('the copy button on GitHub', await into('', null, text(shell + '\n')), block(shell, 'sh'))
  same('selected code on GitHub', await into('', null, { 'text/plain': shell, 'text/html': onGitHub }), block(shell, 'sh'))
  same('code below other text', await into('Run this:\n', null, { 'text/plain': shell, 'text/html': onGitHub }), `Run this:\n\n${block(shell, 'sh')}`)
  same('code without its block', await into('', null, { 'text/plain': 'a = 1\n  b', 'text/html': '<span style="font-family: ui-monospace; white-space: pre;">a = 1\n  b</span>' }), block('a = 1\n  b'))
  same('a word from code', await into('Use it now\n', 'it', { 'text/plain': 'brew', 'text/html': '<pre>brew</pre>' }), 'Use brew now\n')
  same('a part of a page with code', await into('', null, { 'text/plain': `Install:\n${shell}`, 'text/html': `<p>Install:</p>${onGitHub}` }), `Install:\n\n${block(shell, 'sh')}`)
  const CODE = {
    'commands with notes': ['# First\ngit clone https://example.com/a.git\n\n# Then\ncd a && ./build.sh', 'sh'],
    'a long command': ['docker run \\\n  --name db \\\n  -p 5432:5432 postgres', 'sh'],
    JavaScript: ['const a = 1\nif (a) {\n  run(a)\n}', ''], Python: ['def f(x):\n    y = x + 1\n    return y', ''],
    JSON: ['{\n  "a": 1,\n  "b": [2]\n}', 'json'], SQL: ['SELECT * FROM users\nWHERE age > 3;', 'sql'], HTML: ['<ul>\n  <li>One</li>\n</ul>', ''], YAML: ['services:\n  db:\n    image: postgres:16\n    ports:\n      - "5432:5432"', 'yaml'], Ruby: ['class User\n  def name\n    first\n  end\nend', ''], 'a loop': ['for f in *.md; do\n  echo "$f"\ndone\nmkdir out', 'sh'], CSS: ['.a {\n  color: red;\n}', ''],
  }
  for (const [name, [code, language]] of Object.entries(CODE)) same(`paste ${name}`, await into('', null, text(code)), block(code, language))
  const WORDS = {
    'a to-do list': 'make the button blue\nopen the panel on start\nfind the slow part', sentences: 'The app is slow.\nIt needs a cache (a small one).\nThen we test it.',
    'words with a command': 'First run npm install in the folder.\nThen open the app and look around.\nIt should show a list.', facts: 'Name: Weather\nPrice: free\nPlatform: Mac',
    'file paths': '~/Desktop/a.txt\n~/Desktop/b.txt', prices: 'Basic = $5\nPro = $12', groceries: 'Buy:\n  - milk\n  - eggs', 'an address book': 'Anna, Toronto\nBen - Berlin\nChris | Oslo', 'a list with code': '- run `npm test`\n- fix it',
  }
  for (const [name, words] of Object.entries(WORDS)) same(`paste ${name}`, (await into('', null, text(words))).includes('```'), false)

  // What is copied here and pasted here stays the same.
  same('copy and paste', await on(PLAN, async (editor, view) => { select(view, 'one', 'Someone'); return into('', null, text(copied(view))) }), PLAN.slice(PLAN.indexOf('- one'), PLAN.indexOf('| A |')).trimEnd() + '\n')
}

/** The coloured words of the code on the page, such as "const:keyword". */
const colours = view => [...view.dom.querySelectorAll('[class^=code-]')].map(n => `${n.textContent}:${n.className.slice(5)}`).join(' ')

async function coloured() {
  const source = '# Title\n\n```js\nconst a = "x" // why\n```\n\nend\n'
  await on(source, (editor, view) => {
    const first = 'const:keyword "x":string // why:comment'
    same('colours', colours(view), first)
    same('colours are not in the file', editor.markdown(), source)
    select(view, 'Title', 'Title')
    view.dispatch(view.state.tr.insertText('A much longer title'))
    same('colours after typing above', colours(view), first)
    select(view, 'const', 'const')
    view.dispatch(view.state.tr.insertText('return'))
    same('colours after typing in the code', colours(view), first.replace('const', 'return'))
    undo(view.state, view.dispatch)
    same('colours after undo', colours(view), first)
    const at = view.state.doc.child(0).nodeSize, language = name => view.dispatch(view.state.tr.setNodeAttribute(at, 'language', name))
    language('no-such-language')
    same('an unknown language', colours(view), '')
    language('TypeScript')
    same('capital letters', colours(view), first)
    select(view, 'const', 'const')
    toggleCodeBlock(view.state, view.dispatch)
    same('no colours in normal text', colours(view), '')
    undo(view.state, view.dispatch)
    same('colours of a block that comes back', colours(view), first)
    // The same block at another place, as after dragging it.
    const block = view.state.doc.child(1)
    view.dispatch(view.state.tr.delete(at, at + block.nodeSize).insert(0, block))
    same('colours of a block that moved', colours(view), first)
  })
  const samples = {
    python: ['def f():\n    return 1', 'def:keyword f:title return:keyword 1:number'], bash: ['# hi\necho "$HOME"', '# hi:comment echo:type ":string $HOME:name ":string'],
    sh: ['xcode-select --install\nbrew install node llvm@20\ncurl -fsSL https://a.org/b.sh | sh', 'xcode-select:type --install:name brew:type curl:type -fsSL:name sh:type'],
    zsh: ['A=1\nif [ -f x ]; then\n  ./run.sh -v && echo ok\nfi', 'if:keyword -f:name then:keyword ./run.sh:type -v:name echo:type fi:keyword'],
    json: ['{"a": 1}', '"a":name 1:number'], diff: ['+new\n-old', '+new:added -old:removed'], dockerfile: ['FROM node:22', 'FROM:keyword 22:number'], sql: ['select 1', 'select:keyword 1:number'],
  }
  for (const [name, [text, want]] of Object.entries(samples)) await on(`\`\`\`${name}\n${text}\n\`\`\`\n`, (editor, view) => same(`colours in ${name}`, colours(view), want))
  // Without a language there is a guess, which only goes into the file when someone confirms it.
  const plain = '```\nconst a = 1\n```\n'
  await on(plain, (editor, view) => {
    const field = view.dom.querySelector('.language'), leave = () => field.dispatchEvent(new FocusEvent('blur'))
    const enter = () => field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    same('a predicted language', [field.placeholder, field.value, colours(view)], ['js', '', 'const:keyword 1:number'])
    field.focus(); field.click()
    same('a click selects the prediction', [field.value, field.selectionStart, field.selectionEnd], ['js', 0, 2])
    leave()
    same('a prediction is not in the file', [editor.markdown(), field.value], [plain, ''])
    field.focus(); field.click(); enter()
    same('a confirmed prediction', editor.markdown(), plain.replace('```', '```js'))
    field.focus(); field.value = 'python'; enter()
    same('another language', editor.markdown(), plain.replace('```', '```python'))
    field.focus(); field.value = ''; enter()
    same('no language again', [editor.markdown(), field.placeholder], [plain, 'js'])
    field.focus(); field.value = 'text'; enter()
    same('no colours for plain text', colours(view), '')
  })
  await on('```\nJust a few words here.\n```\n', (editor, view) => same('no prediction for words', [view.dom.querySelector('.language').placeholder, colours(view)], ['Language', '']))

  // A file with 6,000 lines of code. A key press has to stay well below the time of one frame.
  const block = '```js\n' + 'export const sum = (a, b) => { return a + b + 12 } // adds "two" numbers\n'.repeat(60) + '```\n\nSome text\n\n'
  await on(block.repeat(100), (editor, view) => {
    const time = word => {
      select(view, word, word)
      const times = Array.from({ length: 15 }, () => { const start = performance.now(); view.dispatch(view.state.tr.insertText('x')); void view.dom.offsetHeight; return performance.now() - start })
      return Math.round(times.sort((a, b) => a - b)[7] * 10) / 10
    }
    speed.text = time('Some')
    speed.code = time('sum')
    speed.words = view.dom.querySelectorAll('[class^=code-]').length
  })
}
const speed = {}

async function code() {
  const all = view => view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc)))
  const marked = (source, choose) => on(source, (editor, view) => { choose(view); editor.format('code'); return editor.markdown() })
  same('Code on several lines', await marked('one\n\ntwo\n', all), '```\none\ntwo\n```\n')
  same('Code on lines that are already code', await marked('`one `\n\n`two`\n', all), '```\none\ntwo\n```\n')
  same('Code on a paragraph with lines', await marked('one\ntwo\n\nthree\n', view => select(view, 'one', 'two')), '```\none\ntwo\n```\n\nthree\n')
  same('Code without non-breaking spaces', await marked('`one`\u00a0\n\ntwo\u00a0-a\n', all), '```\none\ntwo -a\n```\n')
  same('Code on words', await marked('one two\n', view => select(view, 'two')), 'one `two`\n')
  same('Code on a few words of a long paragraph', await marked('one two\nthree four\n', view => select(view, 'two', 'three')), 'one `two`\n`three` four\n')
  await on('one\n\ntwo\nthree\n\nfour\n', (editor, view) => {
    select(view, 'one', 'three')
    toggleCodeBlock(view.state, view.dispatch)
    same('paragraphs become one code block', editor.markdown(), '```\none\ntwo\nthree\n```\n\nfour\n')
    toggleCodeBlock(view.state, view.dispatch)
    same('and paragraphs again', editor.markdown(), 'one\n\ntwo\n\nthree\n\nfour\n')
  })
  await on('text\n\n```js\na\n  b\n```\n', (editor, view) => {
    const key = (name, more) => view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...more }))
    select(view, 'a', 'b')
    key('Tab')
    same('Tab in code', editor.markdown(), 'text\n\n```js\n  a\n    b\n```\n')
    key('Tab', { shiftKey: true })
    key('Tab', { shiftKey: true })
    same('Shift-Tab in code', editor.markdown(), 'text\n\n```js\na\nb\n```\n')
    const field = view.dom.querySelector('.language')
    same('the language', field.value, 'js')
    field.focus()
    field.value = 'type script'
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    same('another language', editor.markdown(), 'text\n\n```type-script\na\nb\n```\n')
    view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)))
    key('ArrowDown')
    view.dispatch(view.state.tr.insertText('below'))
    same('leaving the last block', editor.markdown(), 'text\n\n```type-script\na\nb\n```\n\nbelow\n')
  })
}

function links() {
  const from = '/Users/me/Notes/Ideas/Plan.md', shot = '/Users/me/Desktop/Screenshot 2026-12-27 at 5.08.46\u202fPM.png'
  same('home', resolve('~/Desktop/a%20b.png', from), '/Users/me/Desktop/a b.png')
  same('spaces', resolve('~/Desktop/a b.png', from), '/Users/me/Desktop/a b.png')
  same('file address', resolve('file:///tmp/a%20b.png', from), '/tmp/a b.png')
  same('neighbour', resolve('../Other.md#part', from), '/Users/me/Notes/Other.md')
  same('web', resolve('https://example.com/a.png', from), null)
  same('a place in the page', resolve('#part', from), null)
  same('a percent sign', resolve('~/100% done.md', from), '/Users/me/100% done.md')
  for (const path of [shot, '/tmp/100% #1?.png', '/Users/me/%20.png']) same(`the address of ${path}`, resolve(address(path), from), path)
  same('a short address', address(shot), '~/Desktop/Screenshot 2026-12-27 at 5.08.46\u202fPM.png')
  same('a relative address', relative(from, '/Users/me/Notes/My idea.md'), '../My%20idea.md')
  const scratch = '/Users/me/Support/Scratch.md', saved = '/Users/me/Notes/Reply.md', plan = '/Users/me/Notes/Ideas/My #1 plan.md'
  same('a link in a file', linkTo(from, saved), '../Reply.md')
  same('a link in Scratch', linkTo(scratch, plan), '~/Notes/Ideas/My %231 plan.md')
  same('that link in a file', settled(linkTo(scratch, plan) + '#part', saved), 'Ideas/My%20%231%20plan.md#part')
  same('an older link in Scratch', settled('../Notes/Ideas/Plan.md', saved), 'Ideas/Plan.md')
  for (const link of ['~/Desktop/a.png', '~/Projects/PLAN.md', 'https://example.com/a.md', '#part', 'Ideas/Plan.md']) same(`${link} stays`, settled(link, saved), link)
  same('folders for new files', [newFolder(scratch), newFolder(from)], ['/Users/me/Notes', '/Users/me/Notes/Ideas'])
  same('a description', describePicture(shot) + describePicture('/a/star-gate_2.png'), 'ScreenshotStar gate 2')
  same('a file name', fileName('  What: a/b "plan"?  '), 'What a b "plan"?')
  same('a long file name', fileName('word '.repeat(30)).length <= 60, true)
}

/** Every file in the notes folder of the test. */
async function collection() {
  const files = await (await fetch('/app/library.json')).json(), fixed = [], wide = []
  let edits = 0, small = 0
  const end = Date.now() + 45000
  let seen = 0
  for (const f of files) {
    if (Date.now() > end) break
    seen++
    const source = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await (await fetch(fileURL(f.path))).arrayBuffer())
    await on(source, (editor, view) => {
      if (!editor.editable) { fixed.push(f.path); return }
      const loaded = view.state
      for (const w of words(loaded.doc).slice(0, 12)) {
        view.dispatch(view.state.tr.insertText('Zebra', w.from, w.from + w.word.length))
        edits++
        const c = changed(source, editor.markdown())
        if (c.lines === 1) small++; else if (wide.length < 12) wide.push(`${f.path.split('/').pop()}, ${w.type}: ${c.lines} lines`)
        view.updateState(loaded)
      }
    })
  }
  return { files: files.length, seen, fixed, edits, small, wide }
}

globalThis.md = {
  async selftest() {
    setPlaces({ home: '/Users/me', root: '/Users/me/Notes', scratch: '/Users/me/Support/Scratch.md' })
    links()
    for (const [name, part] of Object.entries({ editing, copying, pasting, code, coloured })) try { await part() } catch (e) { failed.push(`${name}: ${e.stack ?? e}`); root.replaceChildren() }
    const report = { checks, failed, speed }
    report.collection = await collection()
    return report
  },
}
