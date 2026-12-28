// The languages that code blocks are coloured for, with highlight.js.
import applescript from 'highlight.js/lib/languages/applescript'
import clojure from 'highlight.js/lib/languages/clojure'
import cmake from 'highlight.js/lib/languages/cmake'
import dart from 'highlight.js/lib/languages/dart'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import dos from 'highlight.js/lib/languages/dos'
import elixir from 'highlight.js/lib/languages/elixir'
import elm from 'highlight.js/lib/languages/elm'
import erlang from 'highlight.js/lib/languages/erlang'
import fsharp from 'highlight.js/lib/languages/fsharp'
import glsl from 'highlight.js/lib/languages/glsl'
import groovy from 'highlight.js/lib/languages/groovy'
import haskell from 'highlight.js/lib/languages/haskell'
import http from 'highlight.js/lib/languages/http'
import julia from 'highlight.js/lib/languages/julia'
import latex from 'highlight.js/lib/languages/latex'
import matlab from 'highlight.js/lib/languages/matlab'
import nginx from 'highlight.js/lib/languages/nginx'
import nix from 'highlight.js/lib/languages/nix'
import ocaml from 'highlight.js/lib/languages/ocaml'
import powershell from 'highlight.js/lib/languages/powershell'
import properties from 'highlight.js/lib/languages/properties'
import protobuf from 'highlight.js/lib/languages/protobuf'
import scala from 'highlight.js/lib/languages/scala'
import { common, createLowlight } from 'lowlight'

/** highlight.js only knows the words of the shell itself. Here, every command and its options get a colour too. */
function bash(hljs) {
  const rules = common.bash(hljs)
  rules.contains.push(
    { scope: 'built_in', begin: /(?<=^[ \t]*(?:[$%] )?|[|;&(][ \t]*|\bsudo )(?!(?:if|then|else|elif|fi|for|while|until|in|do|done|case|esac|function|select)\b)[\w.\/~@-]*[a-zA-Z][\w.\/@-]*(?![\w=(:)])/ },
    { scope: 'attr', begin: /(?<=\s)--?[a-zA-Z][\w-]*/ },
  )
  return rules
}

const languages = createLowlight({ ...common, bash, applescript, clojure, cmake, dart, dockerfile, dos, elixir, elm, erlang, fsharp, glsl, groovy, haskell, http, julia, latex, matlab, nginx, nix, ocaml, powershell, properties, protobuf, scala })
languages.registerAlias({ xml: ['vue', 'svelte'] })

export const knows = language => languages.registered(language.toLowerCase())
/** The parts of some code as a tree of nodes with the class names of highlight.js. */
export const highlight = (language, text) => languages.highlight(language.toLowerCase(), text)

const LIKELY = ['javascript', 'typescript', 'python', 'ruby', 'rust', 'go', 'swift', 'bash', 'sql', 'json', 'yaml', 'dockerfile', 'java', 'kotlin', 'csharp', 'cpp', 'php', 'ini', 'elixir']
/** The language that fits best, or an empty text if none fits well. */
export function closest(text) {
  const { language, relevance } = languages.highlightAuto(text, { subset: LIKELY }).data
  return relevance >= 3 ? language : ''
}
