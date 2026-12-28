// Elements, and lists from which one item is chosen.

export function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
  e.append(...kids)
  return e
}

/** A few words at the bottom of the window that go away by themselves. */
export function toast(text) {
  document.querySelector('.toast')?.remove()
  const node = el('div', { class: 'toast', role: 'status' }, text)
  document.body.append(node)
  setTimeout(() => node.remove(), 1800)
}

/** One item can be selected: with a click or the arrow keys. A double click or Return opens it. */
export function choose(root, app, label) {
  const items = [...root.querySelectorAll('[data-path]')]
  let at = -1
  // VoiceOver reads the selected item, because the list has the focus and names it.
  root.tabIndex = 0
  items.forEach((item, i) => { item.id = `item${i}` })
  const select = (i, scroll) => {
    items[at]?.setAttribute('aria-selected', 'false')
    at = i
    items[at]?.setAttribute('aria-selected', 'true')
    if (items[at]) root.setAttribute('aria-activedescendant', items[at].id); else root.removeAttribute('aria-activedescendant')
    if (document.activeElement === document.body) root.focus({ preventScroll: true })
    if (scroll) items[at]?.scrollIntoView({ block: 'nearest' })
    app.pick(items[at]?.dataset.path)
  }
  root.setAttribute('role', 'listbox')
  root.setAttribute('aria-label', label)
  for (const i of items) { i.setAttribute('role', 'option'); i.setAttribute('aria-selected', 'false') }
  root.addEventListener('click', e => select(items.indexOf(e.target.closest('[data-path]'))))
  root.addEventListener('dblclick', e => {
    const item = e.target.closest('[data-path]')
    if (item) app.open(item.dataset.path)
  })
  return {
    node: root,
    get chosen() { return items[at]?.dataset.path },
    select: path => select(items.findIndex(i => i.dataset.path === path), true),
    key(name) {
      if (name === 'Enter') { if (at >= 0) app.open(items[at].dataset.path); return at >= 0 }
      if (name !== 'ArrowDown' && name !== 'ArrowUp') return false
      const to = at < 0 ? 0 : at + (name === 'ArrowDown' ? 1 : -1)
      if (items[to]) select(to, true)
      return true
    },
  }
}
