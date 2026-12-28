// SPDX-License-Identifier: AGPL-3.0-or-later
// Reglas de orden, fijadas y nombres. Sin Orca ni Node: todo se prueba en model.test.ts.
import type { AgentState, Mode, Row, Scope, View } from './protocol.ts'

export type Session = {
  sessionId: string
  agent: string
  title: string
  workspaceId: string | null
  createdAt: number | null
  updatedAt: number
  messageCount: number
  running: boolean
}

export type Saved = {
  scope: Scope
  mode: Mode
  /** Claves fijadas, en el orden de la persona. */
  pins: string[]
  /** Orden manual de todas las sesiones vistas, fijadas incluidas. */
  order: string[]
  /** Nombres propios de sesiones que no son de Hermes. */
  aliases: Record<string, string>
  /** Copia de cada fijada: Orca solo entrega las 200 más recientes. */
  snapshots: Record<string, Session>
  /** Creación más reciente ya vista: distingue una sesión nueva de una vieja que recién aparece. */
  watermark: number
}

/** Un cambio enviado a Hermes que aún no confirma. */
export type Pending = { title?: string; pinned?: boolean }

export const EMPTY: Saved = {
  scope: 'workspace',
  mode: 'manual',
  pins: [],
  order: [],
  aliases: {},
  snapshots: {},
  watermark: 0
}
const MAX_ORDER = 5000

export const keyOf = (s: { agent: string; sessionId: string }): string => `${s.agent}:${s.sessionId}`
export const isHermes = (key: string): boolean => key.startsWith('hermes:')
export const idOf = (key: string): string => key.slice(key.indexOf(':') + 1)

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : []
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** Lo guardado, tolerando datos dañados o de otra versión. */
export function parseSaved(value: unknown): Saved {
  const raw = record(value)
  const aliases = Object.entries(record(raw.aliases)).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''
  )
  const snapshots = Object.entries(record(raw.snapshots)).filter((entry): entry is [string, Session] => {
    const s = record(entry[1])
    return typeof s.sessionId === 'string' && typeof s.agent === 'string' && typeof s.title === 'string'
  })
  return {
    scope: raw.scope === 'all' ? 'all' : 'workspace',
    mode: raw.mode === 'recent' ? 'recent' : 'manual',
    pins: strings(raw.pins),
    order: strings(raw.order),
    aliases: Object.fromEntries(aliases),
    snapshots: Object.fromEntries(snapshots),
    watermark: typeof raw.watermark === 'number' ? raw.watermark : 0
  }
}

const born = (s: Session): number => s.createdAt ?? s.updatedAt

/** Coloca las sesiones no vistas (las nuevas arriba, las viejas al final) y refresca las copias. */
export function reconcile(saved: Saved, sessions: readonly Session[]): Saved {
  const known = new Set(saved.order)
  const unseen = sessions.filter((s) => !known.has(keyOf(s))).toSorted((a, b) => b.updatedAt - a.updatedAt)
  const first = saved.order.length === 0
  const fresh = unseen.filter((s) => first || born(s) > saved.watermark)
  const old = unseen.filter((s) => !fresh.includes(s))
  const snapshots: Record<string, Session> = {}
  for (const key of saved.pins) {
    const current = sessions.find((s) => keyOf(s) === key) ?? saved.snapshots[key]
    if (current) {
      snapshots[key] = { ...current, running: false }
    }
  }
  return {
    ...saved,
    order: [...fresh.map(keyOf), ...saved.order, ...old.map(keyOf)].slice(0, MAX_ORDER),
    snapshots,
    watermark: Math.max(saved.watermark, ...sessions.map(born))
  }
}

function moveIn(list: readonly string[], key: string, before?: string, after?: string): string[] {
  const target = before ?? after
  if (!list.includes(key) || target === undefined || target === key || !list.includes(target)) {
    return [...list]
  }
  const next = list.filter((k) => k !== key)
  next.splice(next.indexOf(target) + (before === undefined ? 1 : 0), 0, key)
  return next
}

/** Mueve una sesión dentro de su sección, junto a otra visible. */
export function move(saved: Saved, key: string, to: { before?: string; after?: string }): Saved {
  const target = to.before ?? to.after
  const pinned = saved.pins.includes(key)
  if (target === undefined || saved.pins.includes(target) !== pinned) {
    return saved
  }
  return pinned
    ? { ...saved, pins: moveIn(saved.pins, key, to.before, to.after) }
    : { ...saved, order: moveIn(saved.order, key, to.before, to.after) }
}

export function setPinned(saved: Saved, key: string, pinned: boolean, session?: Session): Saved {
  const pins = saved.pins.filter((k) => k !== key)
  const { [key]: previous, ...snapshots } = saved.snapshots
  if (!pinned) {
    return { ...saved, pins, snapshots }
  }
  const copy = session ?? previous
  return {
    ...saved,
    pins: saved.pins.includes(key) ? saved.pins : [...pins, key],
    snapshots: copy ? { ...snapshots, [key]: { ...copy, running: false } } : snapshots
  }
}

export function setAlias(saved: Saved, key: string, title: string): Saved {
  const { [key]: _previous, ...aliases } = saved.aliases
  return { ...saved, aliases: title === '' ? aliases : { ...aliases, [key]: title } }
}

export function cleanTitle(title: string): string {
  return title.replace(/\s+/g, ' ').trim()
}

export type ViewInput = {
  saved: Saved
  sessions: readonly Session[]
  /** Workspace activo; null cuando se listan todos. */
  workspaceId: string | null
  workspaceName: string | null
  truncated: boolean
  states: ReadonlyMap<string, AgentState>
  /** Títulos ya guardados en Hermes que el historial de Orca (30 s de caché) aún no refleja. */
  titles: ReadonlyMap<string, string>
  pending: ReadonlyMap<string, Pending>
  errors: ReadonlyMap<string, string>
  notice: string | null
}

export function buildView(input: ViewInput): View {
  const { saved, pending } = input
  const byKey = new Map(input.sessions.map((s) => [keyOf(s), s]))
  const isPinned = (key: string) => pending.get(key)?.pinned ?? saved.pins.includes(key)
  const inScope = (s: Session) =>
    saved.scope === 'all' || input.workspaceId === null || s.workspaceId === input.workspaceId
  const row = (key: string, s: Session): Row => ({
    key,
    agent: s.agent,
    title: pending.get(key)?.title ?? saved.aliases[key] ?? input.titles.get(key) ?? s.title,
    aliased: key in saved.aliases,
    renamesInAgent: isHermes(key),
    updatedAt: s.updatedAt,
    messageCount: s.messageCount,
    running: isHermes(key) ? ['available', 'working', 'waiting', 'blocked'].includes(input.states.get(key) ?? '') : s.running,
    state: input.states.get(key) ?? null,
    pinned: isPinned(key),
    saving: pending.has(key),
    error: input.errors.get(key) ?? null
  })
  // Una fijada en espera de Hermes ya se muestra arriba, al final de las demás.
  const waiting = [...pending].filter(([k, p]) => p.pinned && !saved.pins.includes(k)).map(([k]) => k)
  const pinned = [...saved.pins, ...waiting].filter(isPinned).flatMap((key) => {
    const session = byKey.get(key) ?? saved.snapshots[key]
    return session && inScope(session) ? [row(key, session)] : []
  })
  const place = new Map(saved.order.map((key, index) => [key, index]))
  const rest = input.sessions
    .filter((s) => !isPinned(keyOf(s)) && inScope(s))
    .toSorted((a, b) =>
      saved.mode === 'recent'
        ? b.updatedAt - a.updatedAt
        : (place.get(keyOf(a)) ?? Infinity) - (place.get(keyOf(b)) ?? Infinity) || b.updatedAt - a.updatedAt
    )
    .map((s) => row(keyOf(s), s))
  return {
    scope: saved.scope,
    mode: saved.mode,
    workspaceName: input.workspaceName,
    pinned,
    rest,
    truncated: input.truncated,
    notice: input.notice
  }
}