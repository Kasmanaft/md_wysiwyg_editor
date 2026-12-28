// Recognizes code among what is pasted, so that it arrives as one block with all its lines, and guesses
// the language of a block that names none.
import { closest, knows } from './languages.js'

/** The language that a web page names around some code: `highlight-source-shell` on GitHub, or `language-js`. */
function languageOf(node) {
  for (let n = node; n; n = n.parentElement) {
    const name = /(?:^|\s)(?:highlight-(?:source|text)-|language-|lang-)([\w+#]+)/.exec(n.getAttribute('class') ?? '')?.[1]
    if (name) return name === 'shell' ? 'sh' : knows(name) ? name : ''
  }
  return ''
}

const parse = html => new DOMParser().parseFromString(html, 'text/html')
/** Text that keeps its spaces and lines on the page. A chat does that too for normal text, but there long lines wrap. */
const KEEPS_LINES = /white-space:\s*pre\s*(;|$)|white-space-collapse:\s*preserve.*text-wrap(-mode)?:\s*nowrap|text-wrap(-mode)?:\s*nowrap.*white-space-collapse:\s*preserve|font-family:[^;]*mono/i

/** The language of formatted text that is nothing but one piece of code, perhaps empty. Otherwise null. */
export function codeInPage(html) {
  const doc = parse(html), walk = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  let first = null, block = null
  for (let n; (n = walk.nextNode());) {
    if (!n.data.trim()) continue
    let from = n.parentElement.closest('pre')
    for (let p = n.parentElement; !from && p; p = p.parentElement) if (KEEPS_LINES.test(p.getAttribute('style') ?? '')) from = doc.body
    if (!from || block && block !== from) return null
    first ??= n.parentElement
    block = from
  }
  return block && languageOf(first)
}

/** Pasted pages with code between other text: each block gets its language. */
export function nameLanguages(html) {
  if (!/<pre/i.test(html)) return html
  const doc = parse(html)
  for (const pre of doc.querySelectorAll('pre:not([data-language])')) {
    const name = languageOf(pre.querySelector('code') ?? pre)
    if (name) pre.dataset.language = name
  }
  return doc.body.innerHTML
}

// Commands that are hardly ever the first word of a sentence. Others, such as "open" or "make", need more to go by.
const COMMAND = /^\s*(?:[$%] )?(?:[A-Z_]+=\S+ )*(?:sudo|brew|npm|npx|pnpm|yarn|git|gh|curl|wget|cd|mkdir|chmod|chown|pip3?|python3?|uv|cargo|docker|kubectl|helm|terraform|ssh|scp|rsync|tar|unzip|sed|awk|grep|xcodebuild|xcode-select|apt|apt-get|systemctl|psql|aws|gcloud|\.{1,2}\/[\w.-]+\S*|~?\/[\w.-]+\S*(?=\s+\S)|export(?=\s+\w+=))(?:\s|$)/
const SHELL = /\s--?[a-zA-Z][\w-]*|\s\|\s*\w|&&|\\$|^\s*(?:for|while|if)\s.*;\s*(?:do|then)$|^\s*(?:do|done|then|fi|esac)$/
/** A command that isn't known here, such as `make run`. It counts beside others. */
const SHORT = /^\s*[a-z][\w.-]*(?: [\w.\/:@="'$-]+){0,5}$/
const CODE = [
  /[;{}]\s*$|^\s*[}\])]+[;,]?\s*$/, /=>|\|\||\+\+|::|->/, /^\s*(?:\/\/|\/\*|\*\/|#!|@\w+)/, /^\s*<\/?[a-z][^>]*>/i, /^\s*"[^"]+"\s*:/,
  /^(?!\s*[A-Z][a-z]+(?: \w+)* = ).*[\w\])"]\s*(?:[:+\-*/]?=|==|!=)\s*\S/, /\w\([^)]*\)\s*[;:{,]?$/, /^\s*(?:const|let|var|def|class|func|function|fn|import|from|return|struct|enum|if|elif|for|while)\b.*[({:;=[]/, /^\s*(?:return|import|package|use|require)\s+[\w."'{*]+;?$/, /^\s*(?:import|export)\b.*(?:''|"")/, /^\s*(?:await|new|throw|const|let|var)\s+[\w$]+/, /^\s*[\w$]*(?:\.[\w$]+)*\([^)]*\)?[;,)]*$/, /^@@ .* @@/,
  /^\s*(?:end|else|begin)$|\bdo(?:\s*\|[^|]*\|)?$/, /^\s*(?:class|module|def)\s+[\w.:]+(?:\s*<\s*[\w:]+)?$/, /^\s*\w+\s+(?::\w+|''|"")/, /^\s+at \S+/, /^\s*\[\[?[\w.-]+\]\]?$/, /^\s*(?:FROM|RUN|COPY|ADD|WORKDIR|ENV|EXPOSE|CMD|ENTRYPOINT)\s\S/,
  /^\s*(?:SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE|ALTER|DROP|FROM|WHERE|JOIN|LEFT JOIN|GROUP BY|ORDER BY|LIMIT|VALUES)\b/,
]
/** Markdown has a meaning of its own: headings, lists, tables, quotes, bold words, links and its own code blocks. */
const MARKDOWN = /^\s*(?:```|#{2,6} |> |\||[-*+] |\d+[.)] )|\*\*\S[^*\n]*\S\*\*|\]\(/m
/** Four words in a row are a sentence, not code. */
const SENTENCE = /(?:(?<![\w$.])[a-zA-Z][a-z’']*[,:]? ){3}[a-z]{2,}(?![\w(.=])/

const SQL = /^\s*(?:(?:SELECT|INSERT INTO|UPDATE|DELETE FROM|CREATE|ALTER) |(?:select|insert into|update|delete from) [^]*;\s*$)/

/** Names with values, some of them set in. A list of words below a title looks similar, but has no names. */
function isYAML(text) {
  const lines = text.split('\n').filter(l => l.trim() && !/^\s*#/.test(l))
  return lines.length > 2 && lines.every(l => /^\s*(?:- )*["\w.\/-]+:(?:\s|$)|^\s+- \S/.test(l)) && lines.some(l => /^\s+(?:- )?["\w.\/-]+:(?:\s|$)/.test(l)) && lines.some(l => /:$/.test(l))
}

/** The language of plain text that looks like code, perhaps empty. For all other text null. One line is never enough. */
export function codeInText(text) {
  try { if (/^\s*[{[][^]*\n/.test(text) && JSON.parse(text)) return 'json' } catch { /* It is something else. */ }
  // What notes and strings say is no sign of anything, except that there are some.
  if (isYAML(text)) return 'yaml'
  const bare = text.replace(/\/\*[^]*?\*\//g, '').replace(/`[^`]*`/g, '``').replace(/(["'])(?:(?!\1)[^\\\n]|\\.)*\1/g, '$1$1')
  if (text.trim().split('\n').length < 2 || MARKDOWN.test(bare)) return null
  const lines = bare.split('\n').map(l => l.replace(/(^|\s)(?:#|\/\/)\s.*$/, '')).filter(l => l.trim())
  const command = l => COMMAND.test(l), shell = l => command(l) || SHELL.test(l)
  if (!lines.length) return null
  if (lines.some(command) && lines.every(l => shell(l) || SHORT.test(l) && !SENTENCE.test(l)) && lines.filter(shell).length * 2 >= lines.length) return 'sh'
  if (SQL.test(bare) && !lines.some(l => SENTENCE.test(l))) return 'sql'
  const sure = l => command(l) || !SENTENCE.test(l) && (SHELL.test(l) || CODE.some(r => r.test(l)))
  // Lines that are set in only count together with others that look like code.
  const likely = lines.filter(l => sure(l) || /^(?: {2,}|\t)/.test(l) && !SENTENCE.test(l))
  return lines.some(sure) && (likely.length > 1 || bare !== text) && likely.length / lines.length >= 0.75 ? '' : null
}

const NAMES = { javascript: 'js', typescript: 'ts', bash: 'sh', csharp: 'cs', ini: 'toml' }
/** Signs that are clear enough on their own, also in short code, where counting words often goes wrong. */
const SIGNS = [
  ['sh', /^#!.*\b(?:ba|z)?sh\b/], ['python', /^#!.*\bpython|^print\(.*\)$/m], ['js', /^#!.*\b(?:node|deno|bun)\b/], ['php', /^\s*<\?php/], ['html', /^\s*<(?:!DOCTYPE|!--|[a-z][\w-]*[\s>/])/i],
  ['diff', /^(?:@@ .* @@|diff --git .*|--- \S.*\n\+\+\+ )/m], ['diff', /^(?=[^]*^\+(?!\+))(?=[^]*^-(?![- ]))(?:[+\- ].*(?:\n|$))+$/m],
  ['dockerfile', /^FROM [\w./:-]+[^]*^(?:RUN|COPY|WORKDIR|CMD) /m], ['elixir', /^\s*defmodule /m], ['cpp', /^\s*#include\s*[<"]/m], ['go', /^package \w+$|^func (?:\([^)]*\) )?\w+\([^)]*\)[^{\n]*\{$|\w :?= .*\bmake\(/m],
  ['java', /^\s*(?:public|private|protected) (?:static |final |abstract )*(?:class|void|interface) /m], ['cs', /^using [\w.]+;$|^namespace /m],
  ['swift', /\bguard let\b|\bif let \w+ = .*\{|:\s*some View\b|^import (?:SwiftUI|UIKit|Foundation|AppKit)$/m],
  ['rust', /\bfn \w+[^]*(?:\blet mut\b|\w!\(|->|::|;\s*$)|^\s*(?:pub )?(?:impl|enum|struct|trait) \w+[^;]*\{[^]*(?:\bfn\b|: \w+,?\s*$)/m],
  ['python', /^\s*(?:def|class|if|elif|for|while|with|try|except)\b[^{}]*:\s*$|^from [\w.]+ import /m], ['ruby', /\bdo \|[^|]*\|\s*$|^\s*(?:def|class|module) [^\n({]*\n[^]*^\s*end$/m],
  ['ts', /^\s*(?:export )?(?:interface \w+|type \w+(?:<[^=]*>)? =|enum \w+ \{)|\b(?:const|let|var|function)\b.*:\s*(?:string|number|boolean|void|any|unknown|Promise<|\w+\[\])|\bimport type\b/m],
  ['js', /\b(?:const|let|var) [\w${[][^;]*=|^\s*(?:import|export)\b.*\bfrom ['"]|\)\s*=>|\bfunction\b\s*\w*\(|\brequire\(['"]|\bconsole\.\w+\(|\bdocument\.\w+/m],
  ['js', /^\s*[[{]\s*(?:\{\s*)?[\w$]+:\s|^\s*[\w$]+(?:\.[\w$]+)*\([^]*\);\s*(?:\/\/.*)?$/],
  ['css', /^\s*(?:@media|[.#:*\w][^{};=(['"]*)\s*\{\s*(?:[\w-]+\s*:[^{};]+(?:;|\s*\})|\/\*|--)/m],
  ['sql', /^\s*(?:select\b[^]*\bfrom|insert into|update \w+ set|delete from|create (?:table|index|view)|alter table)\b/i],
]

/** The likely language of the code in a block that names none, or an empty text. It is only a guess. */
export function guessLanguage(text) {
  // The start is enough, and typing in a long block stays quick.
  const start = text.slice(0, 2000), lines = start.split('\n').filter(l => l.trim() && !/^\s*#\s/.test(l))
  if (!lines.length) return ''
  const sure = codeInText(start)
  if (sure) return sure
  for (const [name, sign] of SIGNS) if (sign.test(start)) return name
  if (lines.some(l => COMMAND.test(l)) && lines.every(l => COMMAND.test(l) || SHELL.test(l) || SHORT.test(l))) return 'sh'
  if (lines.some(l => SHELL.test(l)) && lines.every(l => SHELL.test(l) || SHORT.test(l) && !SENTENCE.test(l))) return 'sh'
  const name = codeInText(`${start}\n${start}`) === null ? '' : closest(start)
  return NAMES[name] ?? name
}
