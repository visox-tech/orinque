// SPDX-License-Identifier: AGPL-3.0-or-later
// Cliente del ayudante de Python que escribe en Hermes con su propia librería (hermes_helper.py).
import { spawn, type Child } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type PinnedSession = { id: string; title: string; updatedAt: number; messageCount: number }
export type Runtime = Record<string, { busy: boolean; terminal?: string; unbound?: boolean }>
export type HermesApi = {
  runtime?(ids: string[]): Promise<Runtime>
  rename(id: string, title: string): Promise<void>
  pin(id: string, pinned: boolean): Promise<void>
  /** `known`: si Hermes tiene fijado cada id (null: no lo conoce). `pinned`: todas las fijadas. */
  pins(ids: readonly string[]): Promise<{ known: Record<string, boolean | null>; pinned: PinnedSession[] }>
  dispose(): void
}
export type Launch = { file: string; args: string[]; env: Record<string, string | undefined> }

/** Lo que contesta hermes_helper.py cuando la sesión ya no existe. */
export const NOT_FOUND = 'Hermes no encontró esta sesión'
// Con la CPU ocupada, abrir la librería de Hermes ha llegado a tardar cerca de un minuto.
const START_MS = 240_000
const CALL_MS = 60_000
// El ayudante mantiene ocupados archivos de Hermes: no debe quedarse abierto sin uso.
const IDLE_MS = 5 * 60_000

export function hermesLaunch(): Launch {
  const windows = process.platform === 'win32'
  const home =
    process.env.HERMES_HOME ||
    (windows
      ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'hermes')
      : join(homedir(), '.hermes'))
  const agent = join(home, 'hermes-agent')
  const file = windows ? join(agent, 'venv', 'Scripts', 'python.exe') : join(agent, 'venv', 'bin', 'python')
  if (!existsSync(file)) {
    throw new Error('No encuentro la instalación de Hermes en ' + agent)
  }
  const helper = join(dirname(fileURLToPath(import.meta.url)), 'hermes_helper.py')
  return { file, args: ['-u', helper, agent, home], env: { HERMES_HOME: home } }
}

type Waiting = { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }

export function createHermes(
  launch: () => Launch = hermesLaunch,
  log: (line: string) => void = () => {},
  limits: { startMs?: number; callMs?: number; idleMs?: number } = {}
): HermesApi {
  let child: Child | null = null
  let ready = false
  let nextId = 1
  let idle: ReturnType<typeof setTimeout> | undefined
  const waiting = new Map<number, Waiting>()

  function stop(reason: string): void {
    const old = child
    child = null
    ready = false
    clearTimeout(idle)
    for (const [id, call] of waiting) {
      clearTimeout(call.timer)
      waiting.delete(id)
      call.reject(new Error(reason))
    }
    if (old) {
      old.stdin.end()
      old.kill()
    }
  }

  function rest(): void {
    clearTimeout(idle)
    if (child && waiting.size === 0) {
      idle = setTimeout(() => stop('inactivo'), limits.idleMs ?? IDLE_MS)
    }
  }

  function receive(line: string): void {
    let message: { id?: number; ready?: boolean; ok?: boolean; result?: unknown; error?: string }
    try {
      message = JSON.parse(line)
    } catch {
      log('respuesta ilegible del ayudante')
      return
    }
    if (message.ready) {
      ready = true
      return
    }
    const call = waiting.get(message.id ?? -1)
    if (!call) {
      return
    }
    waiting.delete(message.id ?? -1)
    clearTimeout(call.timer)
    if (message.ok) {
      call.resolve(message.result)
    } else {
      call.reject(new Error(message.error ?? 'Hermes no pudo guardar el cambio'))
    }
    rest()
  }

  function start(): Child {
    if (child) {
      return child
    }
    const { file, args, env } = launch()
    const started = spawn(file, args, {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, ...env, PYTHONUTF8: '1' }
    })
    child = started
    let buffer = ''
    let errors = ''
    started.stdout.setEncoding('utf8')
    started.stdout.on('data', (chunk) => {
      buffer += chunk
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      lines.filter((line) => line.trim() !== '').forEach(receive)
    })
    started.stderr.setEncoding('utf8')
    started.stderr.on('data', (chunk) => {
      errors = (errors + chunk).slice(-2000)
    })
    started.stdin.on('error', () => {})
    const ended = (detail: string) => {
      if (child === started) {
        log(`el ayudante de Hermes terminó (${detail}) ${errors.trim()}`)
        stop('El ayudante de Hermes se cerró; el cambio no se guardó')
      }
    }
    started.on('error', (error) => ended(error.message))
    started.on('exit', (code) => ended(String(code)))
    return started
  }

  function call(op: string, params: Record<string, unknown>): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const target = start()
      clearTimeout(idle)
      const id = nextId++
      const ms = ready ? (limits.callMs ?? CALL_MS) : (limits.startMs ?? START_MS)
      // Un cambio que no contestó a tiempo podría escribirse luego: se cierra el proceso para que no pase.
      const timer = setTimeout(() => stop('Hermes no respondió a tiempo; revisa el nombre antes de reintentar'), ms)
      waiting.set(id, { resolve, reject, timer })
      target.stdin.write(JSON.stringify({ id, op, ...params }) + '\n')
    })
  }

  return {
    runtime: async (ids) => {
      if (!ids.length || process.platform !== 'win32') return {}
      const { file, args } = launch()
      return new Promise<Runtime>((resolve) => {
        const probe = spawn(file, ['-I', join(dirname(args[1]), 'runtime.py'), args[3]], {
          windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
        })
        const timer = setTimeout(() => { probe.kill(); resolve({}) }, 5000)
        let output = ''
        probe.stdout.setEncoding('utf8')
        probe.stdout.on('data', (part) => { output += part })
        probe.stdin.on('error', () => {})
        probe.on('error', () => { clearTimeout(timer); resolve({}) })
        probe.on('close', (code) => {
          clearTimeout(timer)
          try { resolve(code === 0 ? JSON.parse(output) : {}) } catch { resolve({}) }
        })
        probe.stdin.write(JSON.stringify(ids) + '\n')
        probe.stdin.end()
      })
    },
    rename: async (id, title) => void (await call('rename', { session: id, title })),
    pin: async (id, pinned) => void (await call('pin', { session: id, pinned })),
    pins: async (ids) =>
      (await call('pins', { ids })) as { known: Record<string, boolean | null>; pinned: PinnedSession[] },
    dispose: () => stop('El panel se cerró; el cambio no se guardó')
  }
}