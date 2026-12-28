// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { OrcaWorkerApi } from 'orca/worker'
import type { HermesApi } from './hermes.ts'
import { createService } from './worker.ts'
import type { Session } from './model.ts'
import type { View } from './protocol.ts'

const session = (sessionId: string, agent: string, extra: Partial<Session> = {}) => ({
  sessionId, agent, title: 'T' + sessionId, workspaceId: 'w1', hostId: 'local', branch: null, createdAt: 1,
  updatedAt: 1, messageCount: 2, totalTokens: 0, running: false, ...extra
})
const workspace = (id: string) => ({
  id, kind: 'folder', name: id, project: null, projectId: null, path: 'C:/' + id, branch: null, hostId: null
})

async function setup(options: { sessions?: unknown[]; agents?: unknown; hermes?: Partial<HermesApi>; staleMs?: number; storage?: Record<string, never> } = {}) {
  const calls: string[] = []
  const hermes: HermesApi = {
    rename: async (id, title) => void calls.push(`rename ${id} ${title}`),
    pin: async (id, pinned) => void calls.push(`pin ${id} ${pinned}`),
    pins: async () => ({ known: {}, pinned: [] }),
    dispose: () => {},
    ...options.hermes
  }
  const host = mockHost({
    storage: options.storage ?? {},
    results: {
      'workspace.readContext': { workspaceId: 'w1', branch: 'main', displayName: 'tienda', terminals: [] },
      'workspace.list': { workspaces: [workspace('w1'), workspace('w2')], truncated: false },
      'agent.listSessions': { sessions: options.sessions ?? [session('h', 'hermes'), session('c', 'claude')], truncated: false },
      'terminal.list': { terminals: [{ id: 't1' }], truncated: false },
      'agents.list': options.agents ?? { agents: [] },
      'terminal.focus': { focused: true },
      'agent.resume': { terminalId: 'nueva', started: true }
    }
  })
  let service!: ReturnType<typeof createService>
  const worker = await mountWorker(
    { default: (orca: OrcaWorkerApi) => {
      service = createService(orca, hermes, options.staleMs)
      for (const [name, handler] of Object.entries(service.handlers)) {
        orca.panels.handle(name as string, (value) => (handler as (v: unknown) => unknown)(value ?? {}))
      }
    } },
    { host }
  )
  const ask = async (name: string, value: unknown = {}) => (await worker.request(name as string, value as never)) as View
  return { worker, host, calls, ask, settled: () => service.settled() }
}
const row = (view: View, key: string) => [...view.pinned, ...view.rest].find((r) => r.key === key)

test('renombrar Hermes: guardando al instante y confirmado después', async () => {
  const t = await setup()
  await t.ask('list')
  assert.equal(row(await t.ask('rename', { key: 'hermes:h', title: ' Mi  sesión ' }), 'hermes:h')?.saving, true)
  await t.settled()
  const after = row(await t.ask('list'), 'hermes:h')
  assert.deepEqual([after?.title, after?.saving, after?.error], ['Mi sesión', false, null])
  assert.deepEqual(t.calls, ['rename h Mi sesión'])
  assert.deepEqual(t.worker.refusals, [])
})
test('renombrar Hermes con error: vuelve el nombre anterior y muestra el motivo', async () => {
  const t = await setup({ hermes: { rename: async () => { throw new Error('Ya hay otra sesión') } } })
  await t.ask('list')
  await t.ask('rename', { key: 'hermes:h', title: 'Repetido' })
  await t.settled()
  const after = row(await t.ask('list'), 'hermes:h')
  assert.deepEqual([after?.title, after?.saving, after?.error], ['Th', false, 'Ya hay otra sesión'])
  assert.equal(row(await t.ask('dismiss', { key: 'hermes:h' }), 'hermes:h')?.error, null)
})
test('si Orca nunca muestra el título nuevo, avisa en vez de aparentar que quedó', async () => {
  const t = await setup({ staleMs: -1 })
  await t.ask('list')
  await t.ask('rename', { key: 'hermes:h', title: 'Nuevo' })
  await t.settled()
  const after = row(await t.ask('list'), 'hermes:h')
  assert.equal(after?.title, 'Th')
  assert.ok(after?.error)
})
test('Claude usa alias y no toca Hermes', async () => {
  const t = await setup()
  await t.ask('list')
  assert.equal(row(await t.ask('rename', { key: 'claude:c', title: 'Alias' }), 'claude:c')?.title, 'Alias')
  assert.deepEqual(t.calls, [])
})
test('un nombre vacío o muy largo se rechaza en Hermes', async () => {
  const t = await setup()
  await t.ask('list')
  await assert.rejects(t.ask('rename', { key: 'hermes:h', title: '  ' }))
  await assert.rejects(t.ask('rename', { key: 'hermes:h', title: 'x'.repeat(101) }))
  assert.deepEqual(t.calls, [])
})
test('fijar que falla en Hermes no queda guardado', async () => {
  const t = await setup({ hermes: { pin: async () => { throw new Error('ocupado') } } })
  await t.ask('list')
  assert.equal((await t.ask('pin', { key: 'hermes:h', pinned: true })).pinned.length, 1)
  await t.settled()
  const view = await t.ask('list')
  assert.equal(view.pinned.length, 0)
  assert.equal(row(view, 'hermes:h')?.error, 'ocupado')
})
test('fijar y ordenar persisten al reiniciar el worker', async () => {
  const t = await setup()
  await t.ask('list')
  await t.ask('pin', { key: 'claude:c', pinned: true })
  const again = await setup({ storage: t.host.data().storage as Record<string, never> })
  assert.equal((await again.ask('list')).pinned[0]?.key, 'claude:c')
})
test('actualizar trae las fijadas hechas en Hermes y quita las desfijadas', async () => {
  let pinned = true
  const t = await setup({ hermes: { pins: async (ids) => ({
    known: Object.fromEntries(ids.map((id) => [id, pinned])),
    pinned: pinned ? [{ id: 'h', title: 'Th', updatedAt: 1, messageCount: 1 }] : []
  }) } })
  await t.ask('list', { refresh: true })
  await t.settled()
  assert.equal((await t.ask('list')).pinned.length, 1)
  pinned = false
  await t.ask('list', { refresh: true })
  await t.settled()
  assert.equal((await t.ask('list')).pinned.length, 0)
})
test('una fijada que se borró en Hermes se puede quitar, a mano o al actualizar', async () => {
  let gone = false
  const t = await setup({ hermes: {
    pin: async () => { if (gone) throw new Error('Hermes no encontró esta sesión') },
    pins: async (ids) => ({ known: Object.fromEntries(ids.map((id) => [id, gone ? null : true])), pinned: [] })
  } })
  const pinned = async () => (await t.ask('list')).pinned.length
  await t.ask('list')
  for (const remove of [{ name: 'pin', input: { key: 'hermes:h', pinned: false } }, { name: 'list', input: { refresh: true } }]) {
    gone = false
    await t.ask('pin', { key: 'hermes:h', pinned: true })
    await t.settled()
    assert.equal(await pinned(), 1)
    gone = true
    await t.ask(remove.name, remove.input)
    await t.settled()
    assert.equal(await pinned(), 0, remove.name)
  }
})
test('abrir una sesión viva enfoca su terminal y nunca reanuda', async () => {
  const live = { agents: [{ terminalId: 't1', title: null, agent: 'hermes', state: 'working', stateStartedAt: 1, sessionId: 'h' }] }
  const t = await setup({ sessions: [session('h', 'hermes', { running: true, workspaceId: null })], agents: live })
  assert.deepEqual(await t.worker.request('open' as string, { key: 'hermes:h' }), { focused: true, started: false })
  assert.equal(t.host.callsOf('agent.resume').length, 0)
  assert.deepEqual(t.host.callsOf('terminal.focus').map((c) => (c as { params: unknown }).params ?? c), [{ terminalId: 't1' }])
})
test('viva pero sin terminal conocida: avisa y no duplica', async () => {
  const t = await setup({ sessions: [session('h', 'hermes', { running: true })] })
  await assert.rejects(t.ask('open', { key: 'hermes:h' }))
  assert.equal(t.host.callsOf('agent.resume').length, 0)
})
test('cerrada: se reanuda una sola vez aunque haya dos clics', async () => {
  const t = await setup()
  await Promise.all([t.ask('open', { key: 'hermes:h' }), t.ask('open', { key: 'hermes:h' })])
  assert.equal(t.host.callsOf('agent.resume').length, 1)
  assert.deepEqual(t.worker.refusals, [])
})
const ghost = session('h', 'hermes', { running: true })
const detached = { agents: [{ terminalId: null, title: null, agent: 'hermes', state: 'working', stateStartedAt: 1, sessionId: 'h' }] }
test('cierre: un estado de historial sin terminal no es trabajo', async () => {
  const t = await setup({ sessions: [ghost], agents: detached, hermes: { runtime: async () => ({ h: { busy: false } }) } })
  const r = row(await t.ask('list'), 'hermes:h')
  assert.equal(r?.state, 'closed')
  assert.equal(r?.running, false)
  await t.ask('open', { key: 'hermes:h' })
  assert.equal(t.host.callsOf('agent.resume').length, 1)
})
test('una terminal sin vínculo de historial se recupera por id exacto', async () => {
  const t = await setup({ sessions: [ghost], hermes: { runtime: async () => ({ h: { busy: false, terminal: 't1' } }) } })
  assert.equal(row(await t.ask('list'), 'hermes:h')?.state, 'available')
  await t.ask('open', { key: 'hermes:h', force: true })
  assert.equal(t.host.callsOf('agent.resume').length, 0)
  assert.equal(t.host.callsOf('terminal.focus').length, 1)
})
test('reserva activa sin terminal: desconectada, confirmación explícita', async () => {
  const t = await setup({ sessions: [ghost], agents: detached, hermes: { runtime: async () => ({ h: { busy: true } }) } })
  assert.equal(row(await t.ask('list'), 'hermes:h')?.state, 'disconnected')
  await assert.rejects(t.ask('open', {key:'hermes:h'}))
  await t.ask('open', {key:'hermes:h', force:true})
  assert.equal(t.host.callsOf('agent.resume').length, 1)
})
test('una terminal ya retirada de Orca no recibe el foco', async () => {
  const t = await setup({ sessions: [ghost], agents: {agents:[{...detached.agents[0],terminalId:'gone'}]}, hermes: {runtime:async()=>({h:{busy:false}})} })
  await t.ask('open',{key:'hermes:h'})
  assert.equal(t.host.callsOf('agent.resume').length,1)
})
