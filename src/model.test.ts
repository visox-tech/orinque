// SPDX-License-Identifier: AGPL-3.0-or-later
import { assert, test } from 'orca/testing'
import {
  buildView, cleanTitle, EMPTY, keyOf, move, parseSaved, reconcile, setAlias, setPinned,
  type Saved, type Session, type ViewInput
} from './model.ts'

const s = (id: string, at: number, extra: Partial<Session> = {}): Session => ({
  sessionId: id, agent: 'hermes', title: 'T' + id, workspaceId: 'w1', createdAt: at, updatedAt: at,
  messageCount: 1, running: false, ...extra
})
const input = (saved: Saved, sessions: Session[], extra: Partial<ViewInput> = {}): ViewInput => ({
  saved, sessions, workspaceId: 'w1', workspaceName: 'W', truncated: false, states: new Map(),
  titles: new Map(), pending: new Map(), errors: new Map(), notice: null, ...extra
})
const ids = (rows: { key: string }[]) => rows.map((r) => r.key.split(':')[1]).join('')
const [a, b, c] = [s('a', 1), s('b', 2), s('c', 3)]
const start = reconcile(EMPTY, [a, b, c])

test('la primera vez ordena por actividad', () => {
  assert.equal(ids(buildView(input(start, [a, b, c])).rest), 'cba')
})
test('el orden manual no cambia cuando una sesión tiene actividad', () => {
  const active = [s('a', 1, { updatedAt: 99 }), b, c]
  assert.equal(ids(buildView(input(reconcile(start, active), active)).rest), 'cba')
  assert.equal(ids(buildView(input({ ...start, mode: 'recent' }, active)).rest), 'acb')
})
test('una sesión nueva entra arriba y una vieja recién vista va al final', () => {
  const all = [a, b, c, s('n', 10), s('v', 0)]
  assert.equal(ids(buildView(input(reconcile(start, all), all)).rest), 'ncbav')
})
test('mover antes, después y destinos inválidos', () => {
  const k = (x: Session) => keyOf(x)
  assert.equal(move(start, k(a), { before: k(c) }).order.join(), [a, c, b].map(k).join())
  assert.equal(move(start, k(c), { after: k(a) }).order.join(), [b, a, c].map(k).join())
  assert.deepEqual(move(start, k(a), { before: 'hermes:nada' }).order, start.order)
  assert.deepEqual(move(start, k(a), { before: k(a) }).order, start.order)
  assert.deepEqual(move(start, k(a), {}).order, start.order)
})
test('las fijadas van arriba en su propio orden y no se mezclan con el resto', () => {
  let saved = setPinned(setPinned(start, keyOf(a), true, a), keyOf(b), true, b)
  assert.equal(ids(buildView(input(saved, [a, b, c])).pinned), 'ab')
  saved = move(saved, keyOf(b), { before: keyOf(a) })
  const view = buildView(input(saved, [a, b, c]))
  assert.equal(ids(view.pinned) + '|' + ids(view.rest), 'ba|c')
  assert.deepEqual(move(saved, keyOf(c), { before: keyOf(a) }), saved)
  assert.equal(ids(buildView(input(setPinned(saved, keyOf(b), false), [a, b, c])).rest), 'cb')
})
test('una fijada fuera de las 200 de Orca sigue visible y con su workspace', () => {
  const saved = reconcile(setPinned(start, keyOf(a), true, a), [b, c])
  assert.equal(ids(buildView(input(saved, [b, c])).pinned), 'a')
  assert.equal(ids(buildView(input(saved, [b, c], { workspaceId: 'w2' })).pinned), '')
  assert.equal(ids(buildView(input({ ...saved, scope: 'all' }, [b, c], { workspaceId: null })).pinned), 'a')
})
test('alias: se aplica, y vacío recupera el nombre original', () => {
  const x = s('x', 5, { agent: 'claude' })
  const saved = setAlias(reconcile(start, [x]), keyOf(x), 'Mío')
  assert.equal(buildView(input(saved, [x])).rest[0]?.title, 'Mío')
  const back = buildView(input(setAlias(saved, keyOf(x), ''), [x])).rest[0]
  assert.equal(back?.title, 'Tx')
  assert.equal(back?.aliased, false)
})
test('un cambio en espera se ve guardando; al fijar ya sale arriba', () => {
  const pending = new Map([[keyOf(a), { title: 'Nuevo', pinned: true }]])
  const view = buildView(input(start, [a, b, c], { pending }))
  assert.equal(ids(view.pinned) + '|' + ids(view.rest), 'a|cb')
  assert.equal(view.pinned[0]?.title, 'Nuevo')
  assert.equal(view.pinned[0]?.saving, true)
})
test('datos guardados dañados no rompen el panel', () => {
  assert.deepEqual(parseSaved('x'), EMPTY)
  const parsed = parseSaved({ pins: ['a', 'a', 3], aliases: { a: 1, b: 'B' }, snapshots: { a: { title: 1 } }, mode: 'z' })
  assert.deepEqual(parsed, { ...EMPTY, pins: ['a'], aliases: { b: 'B' } })
})
test('los títulos se limpian', () => assert.equal(cleanTitle('  a \n b  '), 'a b'))
