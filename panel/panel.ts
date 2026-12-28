// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Mode, Requests, Row, Scope, View } from '../src/protocol.ts'

const ICONS = {
  grip: 'M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01',
  pin: 'M12 17v5M8 3h8l-1 7 3 3v2H6v-2l3-3z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  refresh: 'M20 11a8 8 0 0 0-14-4L4 9M4 4v5h5M4 13a8 8 0 0 0 14 4l2-2M20 20v-5h-5'
}
const AGENTS: Record<string, string> = {
  hermes: 'Hermes', claude: 'Claude', codex: 'Codex', opencode: 'OpenCode', gemini: 'Gemini',
  cursor: 'Cursor', copilot: 'Copilot', antigravity: 'Antigravity', grok: 'Grok', kimi: 'Kimi', pi: 'Pi'
}
const STATES = { working: 'Trabajando', blocked: 'Te necesita', waiting: 'Te espera', done: 'Terminó', available: 'Disponible', closed: 'Cerrada', disconnected: 'Desconectada' }

const list = document.getElementById('list') as HTMLElement
const search = document.getElementById('search') as HTMLInputElement
const refreshButton = document.getElementById('refresh') as HTMLButtonElement
const toast = document.getElementById('toast') as HTMLElement

let view: View | null = null
let editing: { key: string; text: string } | null = null
let drag: { key: string; section: string; target: { key: string; before: boolean } | null } | null = null
let menu: HTMLElement | null = null
let clickTimer: ReturnType<typeof setTimeout> | undefined
let toastTimer: ReturnType<typeof setTimeout> | undefined
let latest = 0

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Record<string, string> = {}, ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  for (const [name, value] of Object.entries(props)) node.setAttribute(name, value)
  node.append(...children)
  return node
}
function icon(name: keyof typeof ICONS): SVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  if (name === 'grip' || name === 'more') svg.classList.add('dots')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', ICONS[name])
  svg.append(path)
  return svg
}
function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000)
  if (minutes < 1) return 'ahora'
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `hace ${hours} h` : `hace ${Math.floor(hours / 24)} d`
}
function say(text: string): void {
  toast.textContent = text
  toast.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (toast.hidden = true), 7000)
}
const why = (error: unknown) => (error instanceof Error ? error.message : String(error))

function ask<K extends keyof Requests>(name: K, input: Requests[K]['input']): Promise<Requests[K]['output']> {
  return orca.plugin.request(name as string, input, { timeoutMs: 60_000 }) as Promise<Requests[K]['output']>
}
/** Pide algo que devuelve la lista y la dibuja; una respuesta vieja no pisa a una más nueva. */
async function act<K extends Exclude<keyof Requests, 'open'>>(name: K, input: Requests[K]['input']): Promise<boolean> {
  const turn = ++latest
  try {
    const next = (await ask(name, input)) as View
    if (turn === latest) {
      view = next
      render()
    }
    return true
  } catch (error) {
    if (view) say(why(error))
    else fail(why(error))
    return false
  }
}
function fail(text: string): void {
  const retry = el('button', { type: 'button' }, 'Reintentar')
  retry.onclick = () => void act('list', {})
  list.removeAttribute('aria-busy')
  list.replaceChildren(el('p', { class: 'notice' }, 'No pude leer las sesiones: ' + text, retry))
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const matches = (row: Row) => plain(row.title).includes(plain(search.value.trim()))
const canOrder = (row: Row) => search.value.trim() === '' && (row.pinned || view?.mode === 'manual')
const siblings = (row: Row): Row[] => (row.pinned ? view?.pinned : view?.rest) ?? []

function step(row: Row, by: -1 | 1): void {
  const rows = siblings(row)
  const other = rows[rows.findIndex((r) => r.key === row.key) + by]
  if (other && canOrder(row)) {
    void act('move', { key: row.key, ...(by < 0 ? { before: other.key } : { after: other.key }) }).then(() => focusRow(row.key))
  }
}
const rowNode = (key: string) =>
  [...list.querySelectorAll<HTMLElement>('li')].find((node) => node.dataset.key === key) ?? null
const focusRow = (key: string) => rowNode(key)?.querySelector<HTMLElement>('.open')?.focus()

async function openSession(row: Row, force = false): Promise<void> {
  const node = rowNode(row.key)
  node?.setAttribute('aria-busy', 'true')
  try {
    const { focused } = await ask('open', { key: row.key, force })
    if (!focused) say('La sesión está abierta, pero Orca no cambió a su terminal')
  } catch (error) {
    say(why(error))
  }
  node?.removeAttribute('aria-busy')
}
function edit(row: Row): void {
  clearTimeout(clickTimer)
  editing = { key: row.key, text: row.title }
  render()
}
async function saveEdit(row: Row): Promise<void> {
  const text = editing?.text.trim() ?? ''
  if (text === row.title) {
    editing = null
    render()
  } else {
    editing = null
    if (!(await act('rename', { key: row.key, title: text }))) {
      editing = { key: row.key, text }
      render()
      return
    }
  }
  focusRow(row.key)
}

function closeMenu(focus = false): void {
  const opener = document.querySelector<HTMLElement>('[aria-expanded="true"]')
  opener?.setAttribute('aria-expanded', 'false')
  menu?.remove()
  menu = null
  if (focus) opener?.focus()
}
function openMenu(row: Row, opener: HTMLElement): void {
  const again = opener.getAttribute('aria-expanded') === 'true'
  closeMenu()
  if (again) return
  const rows = siblings(row)
  const at = rows.findIndex((r) => r.key === row.key)
  const items: [string, () => void, boolean?][] = [
    ['Renombrar', () => edit(row)],
    [row.pinned ? 'Desfijar' : 'Fijar', () => void act('pin', { key: row.key, pinned: !row.pinned })],
    ['Subir', () => step(row, -1), !canOrder(row) || at === 0],
    ['Bajar', () => step(row, 1), !canOrder(row) || at === rows.length - 1]
  ]
  if (row.agent === 'hermes') items.push(['Reanudar de todas formas', () => {
    const box = el('dialog', { 'aria-label': 'Confirmar reanudación' })
    const cancel = el('button', { type: 'button' }, 'Cancelar')
    const yes = el('button', { type: 'button' }, 'Reanudar')
    cancel.onclick = () => box.close()
    yes.onclick = () => { box.close(); void openSession(row, true) }
    box.onclose = () => box.remove()
    box.append(el('p', {}, `¿Reanudar «${row.title}»? Si sigue activa sin identificar, podrías duplicarla.`), cancel, yes)
    document.body.append(box)
    box.showModal()
    cancel.focus()
  }])
  if (row.aliased) items.push(['Quitar mi nombre', () => void act('rename', { key: row.key, title: '' })])
  menu = el('div', { class: 'menu', role: 'menu' })
  for (const [label, run, disabled] of items) {
    const item = el('button', { type: 'button', role: 'menuitem' }, label)
    item.disabled = disabled === true
    item.onclick = () => {
      closeMenu()
      run()
    }
    menu.append(item)
  }
  opener.setAttribute('aria-expanded', 'true')
  document.body.append(menu)
  const box = opener.getBoundingClientRect()
  menu.style.left = `${Math.max(4, box.right - menu.offsetWidth)}px`
  menu.style.top = `${box.bottom + menu.offsetHeight + 4 > innerHeight ? Math.max(4, box.top - menu.offsetHeight) : box.bottom}px`
  menu.querySelector<HTMLElement>('button')?.focus()
}

function drawRow(row: Row): HTMLLIElement {
  const node = el('li', { 'data-key': row.key, 'data-section': row.pinned ? 'pinned' : 'rest' })
  if (!canOrder(row)) node.classList.add('fixed')
  const grip = el('span', { class: 'grip', title: 'Arrastra para ordenar', 'aria-hidden': 'true' }, icon('grip'))
  grip.onpointerdown = (event) => startDrag(event, row, node)
  node.append(grip)

  if (editing?.key === row.key) {
    const field = el('input', { type: 'text', 'aria-label': 'Nombre nuevo', maxlength: '100' })
    field.value = editing.text
    field.oninput = () => { if (editing) editing.text = field.value }
    field.onkeydown = (event) => {
      if (event.key === 'Enter' && !event.isComposing) void saveEdit(row)
      if (event.key === 'Escape') {
        editing = null
        render()
        focusRow(row.key)
      }
    }
    // Al hacer clic fuera se guarda, como al renombrar una pestaña.
    field.onblur = () => setTimeout(() => {
      if (editing?.key === row.key && document.hasFocus() && document.activeElement?.getAttribute('aria-label') !== 'Nombre nuevo') void saveEdit(row)
    })
    node.append(el('div', { class: 'edit' }, field,
      el('small', {}, row.renamesInAgent ? 'Cambia el título en Hermes. Esc cancela.' : 'Nombre solo para este panel. Esc cancela.')))
    return node
  }

  const meta = el('span', { class: 'meta' })
  if (row.saving) meta.append(el('span', { class: 'live' }, 'Guardando…'))
  else if (row.state === 'closed') meta.append(el('span', { class: 'rest' }, 'Cerrada · '))
  else if (row.running || row.state) {
    const tone = row.state === 'disconnected' || row.state === 'blocked' || row.state === 'waiting' ? 'attention' : 'live'
    meta.append(el('span', { class: 'dot ' + tone }), el('span', { class: tone }, row.state ? STATES[row.state] : 'Abierta'))
  }
  meta.append(el('span', { class: 'rest' }, AGENTS[row.agent] ?? row.agent, ' · ',
    el('time', { 'data-at': String(row.updatedAt) }, ago(row.updatedAt)), ` · ${row.messageCount} mens.`))
  const open = el('button', { type: 'button', class: 'open', title: row.title },
    el('span', { class: 'name' }, row.title || 'Sin título'), meta)
  open.onclick = (event) => {
    clearTimeout(clickTimer)
    // Espera por si es doble clic: ese renombra. Con teclado (detail 0) abre ya.
    if (event.detail === 0) void openSession(row)
    else if (event.detail === 1) clickTimer = setTimeout(() => void openSession(row), 280)
  }
  open.ondblclick = () => edit(row)
  open.onkeydown = (event) => {
    if (event.key === 'F2') edit(row)
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      step(row, event.key === 'ArrowUp' ? -1 : 1)
    }
  }
  node.append(open)
  if (row.pinned) {
    const unpin = el('button', { type: 'button', class: 'icon pin', 'aria-label': 'Desfijar ' + row.title, title: 'Desfijar' }, icon('pin'))
    unpin.onclick = () => void act('pin', { key: row.key, pinned: false })
    node.append(unpin)
  }
  const more = el('button', { type: 'button', class: 'icon', 'aria-label': 'Más acciones de ' + row.title, 'aria-haspopup': 'menu', 'aria-expanded': 'false' }, icon('more'))
  more.onclick = () => openMenu(row, more)
  node.append(more)
  node.oncontextmenu = (event) => {
    event.preventDefault()
    openMenu(row, more)
  }
  if (row.error) {
    node.classList.add('failed')
    const ok = el('button', { type: 'button' }, 'Entendido')
    ok.onclick = () => void act('dismiss', { key: row.key })
    node.append(el('div', { class: 'problem', role: 'alert' }, row.error, ok))
  }
  return node
}

function section(title: string, rows: Row[], extra?: HTMLElement): HTMLElement[] {
  return [
    el('div', { class: 'head' }, el('h2', {}, title), el('span', { class: 'count' }, String(rows.length)), ...(extra ? [extra] : [])),
    el('ul', { 'aria-label': title }, ...rows.map(drawRow))
  ]
}

function render(): void {
  if (!view || drag) return
  closeMenu()
  const focused = document.activeElement?.closest('li')?.dataset.key
  const top = list.scrollTop
  for (const button of document.querySelectorAll<HTMLElement>('[data-scope]')) {
    button.setAttribute('aria-pressed', String(button.dataset.scope === view.scope))
  }
  const pinned = view.pinned.filter(matches)
  const rest = view.rest.filter(matches)
  const mode = el('select', { 'aria-label': 'Orden' }, el('option', { value: 'manual' }, 'Manual'), el('option', { value: 'recent' }, 'Recientes'))
  mode.value = view.mode
  mode.onchange = () => void act('mode', { mode: mode.value as Mode })
  const parts: HTMLElement[] = []
  if (view.notice) parts.push(el('p', { class: 'notice', role: 'alert' }, view.notice))
  if (pinned.length > 0) parts.push(...section('Fijadas', pinned))
  parts.push(...section('Sesiones', rest, mode))
  if (pinned.length + rest.length === 0) {
    parts.push(el('p', { class: 'empty' }, search.value.trim() ? 'Ninguna sesión tiene ese nombre.' : 'Todavía no hay sesiones aquí.'))
  }
  if (view.truncated) parts.push(el('p', { class: 'empty' }, 'Orca muestra a los plugins solo las 200 sesiones más recientes. Las fijadas no se pierden.'))
  list.removeAttribute('aria-busy')
  list.replaceChildren(...parts)
  list.scrollTop = top
  if (editing) {
    const field = list.querySelector<HTMLInputElement>('.edit input')
    if (field && document.activeElement !== field) {
      field.focus()
      field.select()
    }
  } else if (focused) focusRow(focused)
}

function startDrag(event: PointerEvent, row: Row, node: HTMLLIElement): void {
  if (event.button !== 0 || !canOrder(row)) return
  event.preventDefault()
  closeMenu()
  const grip = event.currentTarget as HTMLElement
  const { pointerId } = event
  grip.setPointerCapture(pointerId)
  const current: NonNullable<typeof drag> = { key: row.key, section: node.dataset.section ?? '', target: null }
  drag = current
  let y = event.clientY
  node.classList.add('lifted')
  document.body.classList.add('dragging')

  const mark = () => {
    for (const other of list.querySelectorAll('.before, .after')) other.classList.remove('before', 'after')
    const rows = [...list.querySelectorAll<HTMLElement>(`li[data-section="${current.section}"]`)]
    const below = rows.find((r) => y < r.getBoundingClientRect().top + r.offsetHeight / 2)
    const target = below ?? rows.at(-1)
    current.target = target?.dataset.key ? { key: target.dataset.key, before: target === below } : null
    target?.classList.add(target === below ? 'before' : 'after')
  }
  const scroller = setInterval(() => {
    const box = list.getBoundingClientRect()
    const by = y < box.top + 40 ? -12 : y > box.bottom - 40 ? 12 : 0
    if (by !== 0 && current.target) {
      list.scrollTop += by
      mark()
    }
  }, 16)
  const finish = (drop: boolean) => {
    clearInterval(scroller)
    grip.onpointermove = grip.onpointerup = grip.onpointercancel = null
    removeEventListener('keydown', cancel, true)
    if (grip.hasPointerCapture(pointerId)) grip.releasePointerCapture(pointerId)
    document.body.classList.remove('dragging')
    drag = null
    const { target } = current
    if (drop && target && target.key !== row.key) {
      place(row.key, target)
      void act('move', { key: row.key, ...(target.before ? { before: target.key } : { after: target.key }) })
        .then((ok) => { if (!ok) void act('list', {}) })
    }
    render()
  }
  const cancel = (key: KeyboardEvent) => { if (key.key === 'Escape') finish(false) }
  addEventListener('keydown', cancel, true)
  grip.onpointermove = (move) => {
    y = move.clientY
    mark()
  }
  grip.onpointerup = () => finish(true)
  grip.onpointercancel = () => finish(false)
}
/** Muestra el sitio nuevo sin esperar al worker. */
function place(key: string, target: { key: string; before: boolean }): void {
  for (const rows of view ? [view.pinned, view.rest] : []) {
    const from = rows.findIndex((r) => r.key === key)
    if (from < 0) continue
    const [row] = rows.splice(from, 1)
    if (row) rows.splice(rows.findIndex((r) => r.key === target.key) + (target.before ? 0 : 1), 0, row)
  }
}

refreshButton.append(icon('refresh'))
refreshButton.onclick = async () => {
  refreshButton.classList.add('busy')
  await act('list', { refresh: true })
  refreshButton.classList.remove('busy')
}
for (const button of document.querySelectorAll<HTMLElement>('[data-scope]')) {
  button.onclick = () => void act('scope', { scope: button.dataset.scope as Scope })
}
search.oninput = render
search.onkeydown = (event) => {
  if (event.key === 'Escape') {
    search.value = ''
    render()
  }
}
addEventListener('pointerdown', (event) => {
  if (menu && !menu.contains(event.target as Node) && !(event.target as Element).closest('[aria-expanded="true"]')) closeMenu()
})
addEventListener('blur', () => closeMenu())
list.addEventListener('scroll', () => closeMenu())
addEventListener('keydown', (event) => {
  if (!menu) return
  if (event.key === 'Escape' || event.key === 'Tab') {
    event.preventDefault()
    closeMenu(true)
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const items = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const at = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(at + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }
})

let soon: ReturnType<typeof setTimeout> | undefined
const reload = () => {
  clearTimeout(soon)
  soon = setTimeout(() => void act('list', {}), 400)
}
orca.plugin.on('changed', reload)
orca.on('workspace.changed', reload)
setInterval(() => {
  if (!document.hidden && !editing && !menu && !drag && !document.querySelector('dialog, [aria-busy=true]')) reload()
}, 15_000)
orca.on('agent.status.changed', reload)
setInterval(() => {
  for (const time of list.querySelectorAll<HTMLElement>('time')) time.textContent = ago(Number(time.dataset.at))
}, 60_000)
void act('list', {})