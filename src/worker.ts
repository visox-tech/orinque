// SPDX-License-Identifier: AGPL-3.0-or-later
// Une Orca (historial, terminales), Hermes (títulos y fijadas) y lo guardado por la persona.
import type { OrcaWorkerApi } from 'orca/worker'
import { createHermes, NOT_FOUND, type HermesApi, type Runtime } from './hermes.ts'
import {
  buildView,
  cleanTitle,
  idOf,
  isHermes,
  keyOf,
  move,
  parseSaved,
  reconcile,
  setAlias,
  setPinned,
  type Pending,
  type Saved,
  type Session
} from './model.ts'
import type { AgentState, Requests, View } from './protocol.ts'

const STATE = 'state'
const LIMIT = 200
const MAX_TITLE = 100
// El historial de Orca tiene 30 s de caché: pasado este plazo, un título viejo ya no es por eso.
const STALE_MS = 90_000

type Agent = { terminalId: string | null; agent: string | null; state: AgentState; sessionId?: string | null }
// Orca valida el agente; aquí solo se le pasa el que dio su propio historial.
const resumeParams = (agent: string, workspaceId: string, sessionId: string) => ({
  agent: agent as 'hermes',
  workspaceId,
  sessionId
})

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function createService(orca: OrcaWorkerApi, hermes: HermesApi, staleMs = STALE_MS) {
  let saved: Saved | null = null
  let sessions: Session[] = []
  let truncated = false
  let workspaceId: string | null = null
  let workspaceName: string | null = null
  let states = new Map<string, AgentState>()
  let notice: string | null = null
  const titles = new Map<string, { title: string; was: string; at: number }>()
  const pending = new Map<string, Pending>()
  const errors = new Map<string, string>()
  const opening = new Map<string, Promise<{ focused: boolean; started: boolean }>>()
  let writes: Promise<unknown> = Promise.resolve()
  let hermesWork: Promise<unknown> = Promise.resolve()

  async function load(): Promise<Saved> {
    saved ??= parseSaved(await orca.storage.get(STATE))
    return saved
  }

  /** Aplica y guarda un cambio; en fila, para que dos seguidos no se pisen. */
  function change(update: (current: Saved) => Saved): Promise<void> {
    const run = writes.then(async () => {
      const current = await load()
      const next = update(current)
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        await orca.storage.set(STATE, next)
        saved = next
      }
    })
    writes = run.catch(() => {})
    return run
  }

  async function view(): Promise<View> {
    return buildView({
      saved: await load(),
      sessions,
      workspaceId,
      workspaceName,
      truncated,
      states,
      titles: new Map([...titles].map(([key, value]) => [key, value.title])),
      pending,
      errors,
      notice
    })
  }

  const changed = () => orca.panels.post('changed')

  async function inspect(ids: string[], rows: Session[]) {
    const local = rows.filter(s => s.agent === 'hermes').map(s => s.sessionId)
    const info = hermes.runtime?.(local).catch((): Runtime => ({})) ?? Promise.resolve<Runtime>({})
    let incomplete = false
    const groups = await Promise.all(ids.map(async workspaceId => {
      try {
        const [group, tabs] = await Promise.all([
          orca.host.call('agents.list', { workspaceId }),
          orca.host.call('terminal.list', { workspaceId })
        ])
        if (tabs.truncated) incomplete = true
        return { agents: group.agents as Agent[], tabs: tabs.terminals.map(t => t.id) }
      } catch { incomplete = true; return { agents: [], tabs: [] } }
    }))
    const tabs = new Set(groups.flatMap(g => g.tabs))
    const linked = new Map<string, Agent>()
    for (const a of groups.flatMap(g => g.agents)) {
      if (a.agent && a.sessionId && a.terminalId && tabs.has(a.terminalId)) linked.set(`${a.agent}:${a.sessionId}`, a)
    }
    const runtime = await info
    return (s: Session) => {
      const a = linked.get(keyOf(s))
      if (s.agent !== 'hermes') return { terminal: a?.terminalId, state: a?.state, ambiguous: s.running }
      const r = runtime[s.sessionId]
      const terminal = r?.terminal && tabs.has(r.terminal) ? r.terminal : a?.terminalId
      const ambiguous = !!(r?.busy || r?.unbound || r?.terminal || (!r && s.running) || incomplete)
      const state: AgentState = !terminal ? (ambiguous ? 'disconnected' : 'closed')
        : r?.busy ? 'working' : a?.state === 'blocked' ? 'blocked' : 'available'
      return { terminal, state, ambiguous }
    }
  }

  async function refresh(): Promise<void> {
    const { scope } = await load()
    const context = await orca.host.call('workspace.readContext', {})
    const active = context?.workspaceId ?? null
    const scoped = scope === 'workspace' && active !== null
    const answer = await orca.host.call('agent.listSessions', {
      limit: LIMIT,
      ...(scoped ? { workspaceId: active } : {})
    })
    sessions = answer.sessions
    truncated = answer.truncated
    // Orca acepta dos formas del mismo id; las filas traen la definitiva.
    workspaceId = scoped ? (sessions[0]?.workspaceId ?? active) : null
    workspaceName = context?.displayName ?? null
    for (const session of sessions) {
      const known = titles.get(keyOf(session))
      if (known && session.title !== known.was) {
        titles.delete(keyOf(session))
      } else if (known && Date.now() - known.at > staleMs) {
        titles.delete(keyOf(session))
        errors.set(keyOf(session), 'Hermes aceptó el nombre, pero Orca sigue mostrando el anterior')
      }
    }
    const rows = [...sessions, ...Object.values((await load()).snapshots)]
    const ids = new Set(rows.flatMap(s => (s.running || s.agent === 'hermes') && s.workspaceId ? [s.workspaceId] : []))
    if (active && !ids.size) ids.add(active)
    const status = await inspect([...ids], rows)
    states = new Map()
    for (const row of rows) {
      const { state } = status(row)
      if (state) states.set(keyOf(row), state)
    }
    await change((current) => reconcile(current, sessions))
  }

  const find = async (key: string): Promise<Session | undefined> =>
    sessions.find((s) => keyOf(s) === key) ?? (await load()).snapshots[key]

  async function required(key: string): Promise<Session> {
    const session = await find(key)
    if (!session) {
      throw new Error('Esta sesión ya no está en la lista; actualízala')
    }
    return session
  }

  /** Envía un cambio a Hermes sin hacer esperar al panel; al terminar confirma o revierte. */
  function sendToHermes(key: string, part: Pending, work: () => Promise<void>): void {
    errors.delete(key)
    pending.set(key, { ...pending.get(key), ...part })
    hermesWork = hermesWork.then(async () => {
      try {
        await work()
      } catch (error) {
        errors.set(key, messageOf(error))
      }
      const { ...left } = pending.get(key)
      // Un cambio posterior del mismo tipo sigue en espera.
      for (const name of Object.keys(part) as (keyof Pending)[]) {
        if (left[name] === part[name]) {
          delete left[name]
        }
      }
      if (Object.keys(left).length > 0) {
        pending.set(key, left)
      } else {
        pending.delete(key)
      }
      changed()
    })
  }

  /** Trae las fijadas hechas fuera del panel (Hermes Desktop o su CLI). */
  function syncPins(): void {
    hermesWork = hermesWork.then(async () => {
      try {
        const mine = (await load()).pins.filter(isHermes)
        const answer = await hermes.pins(mine.map(idOf))
        await change((current) => {
          let next = current
          for (const [id, pinned] of Object.entries(answer.known)) {
            // null: la sesión se borró en Hermes.
            if (pinned !== true && !pending.has(`hermes:${id}`)) {
              next = setPinned(next, `hermes:${id}`, false)
            }
          }
          for (const pin of answer.pinned) {
            const key = `hermes:${pin.id}`
            if (!next.pins.includes(key) && !pending.has(key)) {
              next = setPinned(next, key, true, sessions.find((s) => keyOf(s) === key) ?? {
                sessionId: pin.id,
                agent: 'hermes',
                title: pin.title,
                workspaceId: null,
                createdAt: null,
                updatedAt: pin.updatedAt,
                messageCount: pin.messageCount,
                running: false
              })
            }
          }
          return next
        })
        notice = null
      } catch (error) {
        notice = 'No pude leer las fijadas de Hermes: ' + messageOf(error)
      }
      changed()
    })
  }

  async function rename(key: string, input: string): Promise<void> {
    const session = await required(key)
    const title = cleanTitle(input)
    if (title.length > MAX_TITLE) {
      throw new Error(`El nombre admite hasta ${MAX_TITLE} caracteres`)
    }
    if (!isHermes(key)) {
      await change((current) => setAlias(current, key, title === session.title ? '' : title))
      return
    }
    if (title === '') {
      throw new Error('El nombre no puede quedar vacío')
    }
    sendToHermes(key, { title }, async () => {
      await hermes.rename(session.sessionId, title)
      titles.set(key, { title, was: (await find(key))?.title ?? session.title, at: Date.now() })
      await change((current) => {
        const copy = current.snapshots[key]
        return copy ? { ...current, snapshots: { ...current.snapshots, [key]: { ...copy, title } } } : current
      })
    })
  }

  async function pin(key: string, pinned: boolean): Promise<void> {
    const session = await required(key)
    const save = () => change((current) => setPinned(current, key, pinned, session))
    if (!isHermes(key)) {
      await save()
      return
    }
    sendToHermes(key, { pinned }, async () => {
      try {
        await hermes.pin(session.sessionId, pinned)
      } catch (error) {
        // Desfijar una sesión borrada en Hermes solo tiene que quitarla de aquí.
        if (pinned || messageOf(error) !== NOT_FOUND) {
          throw error
        }
      }
      await save()
    })
  }

  async function openNow(key: string, force: boolean): Promise<{ focused: boolean; started: boolean }> {
    await refresh()
    const session = await required(key)
    const { workspaces, truncated } = await orca.host.call('workspace.list', {})
    const ids = workspaces.filter(w => w.hostId === null || w.hostId === 'local').map(w => w.id)
    if (session.workspaceId) ids.push(session.workspaceId)
    const resolve = await inspect([...new Set(ids)], [session])
    const { terminal: live, ambiguous } = resolve(session)
    if (live) {
      return { ...(await orca.host.call('terminal.focus', { terminalId: live })), started: false }
    }
    if ((ambiguous || truncated) && !(force && isHermes(key))) {
      throw new Error(isHermes(key) ? 'Sin terminal confirmada. Usa ··· → Reanudar de todas formas.' : 'No se pudo descartar otra terminal activa')
    }
    const target = session.workspaceId ?? (await orca.host.call('workspace.readContext', {}))?.workspaceId
    if (!target) {
      throw new Error('Abre un workspace para reanudar esta sesión')
    }
    const { terminalId, started } = await orca.host.call(
      'agent.resume',
      resumeParams(session.agent, target, session.sessionId)
    )
    return { ...(await orca.host.call('terminal.focus', { terminalId })), started }
  }

  function open(key: string, force: boolean): Promise<{ focused: boolean; started: boolean }> {
    const current = opening.get(key)
    if (current) {
      return current // Dos clics seguidos no abren dos terminales.
    }
    const run = openNow(key, force).finally(() => opening.delete(key))
    opening.set(key, run)
    return run
  }

  const handlers: { [K in keyof Requests]: (input: Requests[K]['input']) => Promise<Requests[K]['output']> } = {
    list: async ({ refresh: full }) => {
      await refresh()
      if (full) {
        syncPins()
      }
      return view()
    },
    scope: async ({ scope }) => {
      await change((current) => ({ ...current, scope: scope === 'all' ? 'all' : 'workspace' }))
      await refresh()
      return view()
    },
    mode: async ({ mode }) => {
      await change((current) => ({ ...current, mode: mode === 'recent' ? 'recent' : 'manual' }))
      return view()
    },
    rename: async ({ key, title }) => {
      await rename(key, String(title))
      return view()
    },
    pin: async ({ key, pinned }) => {
      await pin(key, pinned === true)
      return view()
    },
    move: async ({ key, before, after }) => {
      await change((current) => move(current, key, { before, after }))
      return view()
    },
    dismiss: async ({ key }) => {
      errors.delete(key)
      return view()
    },
    open: ({ key, force }) => open(key, force === true)
  }
  /** Para las pruebas: espera a que Hermes termine lo que tiene en fila. */
  return { handlers, settled: () => hermesWork }
}

let hermes: HermesApi | null = null

export default function activate(orca: OrcaWorkerApi): void {
  hermes = createHermes(undefined, (line) => orca.log(line))
  const { handlers } = createService(orca, hermes)
  for (const [name, handler] of Object.entries(handlers)) {
    orca.panels.handle(name as string, (input) => (handler as (value: unknown) => unknown)(input ?? {}))
  }
}

export function deactivate(): void {
  hermes?.dispose()
}