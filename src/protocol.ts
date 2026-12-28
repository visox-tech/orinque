// SPDX-License-Identifier: AGPL-3.0-or-later
// Contrato entre el panel y el worker.
export type Scope = 'workspace' | 'all'
export type Mode = 'manual' | 'recent'
export type AgentState = 'working' | 'blocked' | 'waiting' | 'done' | 'available' | 'closed' | 'disconnected'

export type Row = {
  key: string
  agent: string
  title: string
  /** El nombre es un alias del plugin, no el título del agente. */
  aliased: boolean
  /** Renombrarla cambia el título real en Hermes. */
  renamesInAgent: boolean
  updatedAt: number
  messageCount: number
  running: boolean
  state: AgentState | null
  pinned: boolean
  /** Hermes todavía no confirmó el último cambio. */
  saving: boolean
  error: string | null
}

export type View = {
  scope: Scope
  mode: Mode
  workspaceName: string | null
  pinned: Row[]
  rest: Row[]
  /** Orca entrega como máximo 200 sesiones; puede haber más antiguas. */
  truncated: boolean
  /** Un aviso que no es de una sesión concreta. */
  notice: string | null
}

export type Requests = {
  list: { input: { refresh?: boolean }; output: View }
  scope: { input: { scope: Scope }; output: View }
  mode: { input: { mode: Mode }; output: View }
  rename: { input: { key: string; title: string }; output: View }
  pin: { input: { key: string; pinned: boolean }; output: View }
  move: { input: { key: string; before?: string; after?: string }; output: View }
  dismiss: { input: { key: string }; output: View }
  open: { input: { key: string; force?: boolean }; output: { focused: boolean; started: boolean } }
}