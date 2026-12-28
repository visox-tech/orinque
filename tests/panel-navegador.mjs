// SPDX-License-Identifier: AGPL-3.0-or-later
// Prueba el panel real y el servicio real en un navegador Chromium sin ventana, con un Orca y un Hermes simulados.
// Uso: node tests/panel-navegador.mjs [carpeta de capturas]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { stripTypeScriptTypes } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createService } from '../src/worker.ts'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shots = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'orinque-capturas-'))
mkdirSync(shots, { recursive: true })
const sleep = (ms) => new Promise((done) => setTimeout(done, ms))

// --- Orca y Hermes simulados -------------------------------------------------
const now = Date.now()
const names = [
  'Corregir el inicio de sesión', 'Migrar la API a Fastify', 'Diseñar la pantalla de pagos', 'Traducir los correos',
  'Pruebas del carrito', 'Revisión de dependencias', 'Buscador con filtros', 'Exportar pedidos a CSV', 'Accesibilidad del menú',
  'Imágenes más livianas', 'Roles y permisos', 'Panel de ventas', 'Notas de la versión 2.4', 'Limpiar tablas sin uso',
  'Error al subir archivos', 'Webhooks de pago', 'Modo oscuro', 'Reducir el tiempo de carga', 'Plantilla de factura', 'Copias de seguridad',
  '<img src=x onerror=alert(1)> título hostil', 'Un título larguísimo que no entra en una barra lateral angosta de ninguna manera'
]
const sessions = Array.from({ length: 30 }, (_, i) => ({
  sessionId: 's' + i, agent: i % 5 === 1 ? 'claude' : i % 7 === 3 ? 'codex' : 'hermes', title: names[i] ?? 'Sesión de prueba ' + i,
  workspaceId: i % 4 === 3 ? 'w2' : 'w1', hostId: 'local', branch: null, createdAt: now - i * 3.6e6, updatedAt: now - i * 3.6e6,
  messageCount: 610 - i * 9, totalTokens: 0, running: i < 2
}))
const calls = []
const storage = new Map()
let failHermes = null
const host = {
  'workspace.readContext': () => ({ workspaceId: 'w1', branch: 'main', displayName: 'tienda', terminals: [] }),
  'workspace.list': () => ({ workspaces: ['w1', 'w2'].map((id) => ({ id, hostId: null })), truncated: false }),
  'agent.listSessions': ({ workspaceId }) => ({ sessions: sessions.filter((s) => !workspaceId || s.workspaceId === workspaceId), truncated: true }),
  'agents.list': ({ workspaceId }) => ({ agents: sessions.filter((s) => s.running && s.workspaceId === workspaceId)
    .map((s, i) => ({ terminalId: 't-' + s.sessionId, agent: s.agent, sessionId: s.sessionId, state: i ? 'blocked' : 'working' })) }),
  'terminal.list': () => ({ terminals: sessions.filter(s => s.running).map(s => ({ id: 't-' + s.sessionId })), truncated: false }),
  'terminal.focus': () => ({ focused: true }),
  'agent.resume': ({ sessionId }) => ({ terminalId: 'nueva-' + sessionId, started: true })
}
const posts = []
const hermesWrite = async (...what) => {
  await sleep(500)
  if (failHermes) throw new Error(failHermes)
  calls.push(what)
}
const fakeOrca = {
  host: { call: async (method, params) => (calls.push([method, params]), host[method](params ?? {})) },
  storage: { get: async (key) => storage.get(key) ?? null, set: async (key, value) => void storage.set(key, structuredClone(value)) },
  panels: { post: (event) => posts.push(event) },
  log: () => {}
}
const newService = () => createService(fakeOrca, {
  rename: (id, title) => hermesWrite('hermes.rename', id, title),
  pin: (id, pinned) => hermesWrite('hermes.pin', id, pinned),
  pins: async () => ({ known: {}, pinned: [] }),
  dispose() {}
})
let service = newService()

const themes = {
  dark: { background: '#0f1115', foreground: '#e6e8ec', card: '#171a21', popover: '#1b1f27', 'popover-foreground': '#e6e8ec', primary: '#e6e8ec', 'muted-foreground': '#9aa1ad', accent: '#2a2f3a', 'accent-foreground': '#fff', destructive: '#f26d6d', border: '#262b35', ring: '#7aa2f7', radius: '8px' },
  light: { background: '#ffffff', foreground: '#1c1f24', card: '#f6f7f9', popover: '#fff', 'popover-foreground': '#1c1f24', primary: '#1c1f24', 'muted-foreground': '#5d6470', accent: '#e4e7ec', 'accent-foreground': '#111', destructive: '#c62828', border: '#dcdfe5', ring: '#2563eb', radius: '8px' }
}
const shell = (theme) => `<style>:root{${Object.entries(themes[theme]).map(([k, v]) => `--orca-${k}:${v}`).join(';')}}</style>
<script>
document.documentElement.classList.add('${theme}');const hear={};const rpc=(p,b)=>fetch(p,{method:'POST',body:JSON.stringify(b)}).then(r=>r.json());
window.orca={plugin:{request:async(name,input)=>{const r=await rpc('/rpc',{name,input});if(r.error)throw new Error(r.error);return r.output},
on:(e,f)=>{(hear[e]??=[]).push(f);return{dispose(){}}}},on:()=>({dispose(){}})};
setInterval(async()=>{for(const e of await rpc('/posts',{}))for(const f of hear[e]??[])f()},150)
</script>`
const csp = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:"

const server = createServer(async (request, response) => {
  const url = new URL(request.url, 'http://x')
  let body = ''
  for await (const chunk of request) body += chunk
  const json = (value) => response.setHeader('content-type', 'application/json').end(JSON.stringify(value))
  if (url.pathname === '/posts') return json(posts.splice(0))
  if (url.pathname === '/rpc') {
    const { name, input } = JSON.parse(body)
    try {
      return json({ output: await service.handlers[name](input ?? {}) })
    } catch (error) {
      return json({ error: error.message })
    }
  }
  const file = normalize(join(root, url.pathname))
  if (!file.startsWith(normalize(root)) || !existsSync(file)) return response.writeHead(404).end()
  let text = readFileSync(file, 'utf8')
  const type = file.endsWith('.html') ? 'text/html' : file.endsWith('.css') ? 'text/css' : 'text/javascript'
  if (file.endsWith('.ts')) text = stripTypeScriptTypes(text)
  if (file.endsWith('.html')) text = text.replace('<head>', '<head>' + shell(url.searchParams.get('theme') ?? 'dark'))
  response.writeHead(200, { 'content-type': type + '; charset=utf-8', 'content-security-policy': csp }).end(text)
})
await new Promise((done) => server.listen(0, '127.0.0.1', done))
const base = `http://127.0.0.1:${server.address().port}/panel/index.html`

// --- Edge --------------------------------------------------------------------
const profile = mkdtempSync(join(tmpdir(), 'orinque-navegador-'))
const browser = [
  process.env.BROWSER_PATH, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'
].find((path) => path && existsSync(path))
assert.ok(browser, 'Indica tu navegador Chromium en BROWSER_PATH')
const edge = spawn(browser,
  ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', 'about:blank'], { stdio: 'ignore' })
const problems = []
let socket
let failed = 0
try {
  const portFile = join(profile, 'DevToolsActivePort')
  for (let i = 0; i < 300 && !existsSync(portFile); i++) await sleep(200)
  await sleep(300)
  const port = readFileSync(portFile, 'utf8').split('\n')[0].trim()
  const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === 'page')
  socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((done) => (socket.onopen = done))
  let id = 0
  const waiting = new Map()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    if (message.id) return waiting.get(message.id)?.(message)
    if (message.method === 'Runtime.exceptionThrown') problems.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text)
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') problems.push('console.error')
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error' && !message.params.entry.url?.includes('favicon')) problems.push(message.params.entry.text)
  }
  const cdp = (method, params = {}) => new Promise((done, fail) => {
    const n = ++id
    waiting.set(n, (m) => (waiting.delete(n), m.error ? fail(new Error(method + ': ' + m.error.message)) : done(m.result)))
    socket.send(JSON.stringify({ id: n, method, params }))
  })
  const js = async (expression) => {
    const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  const until = async (expression, what = expression) => {
    for (let i = 0; i < 100; i++) {
      if (await js(expression)) return
      await sleep(100)
    }
    throw new Error('No ocurrió: ' + what)
  }
  const mouse = (type, x, y, more = {}) => cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...more })
  const key = async (name, code = name, modifiers = 0, vk = { Enter: 13, Escape: 27, F2: 113, ArrowUp: 38, ArrowDown: 40, Tab: 9 }[name]) => {
    await cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, modifiers, windowsVirtualKeyCode: vk, ...(name === 'Enter' ? { text: '\r' } : {}) })
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, modifiers, windowsVirtualKeyCode: vk })
  }
  const at = async (expression) => {
    const point = await js(`(()=>{const n=${expression};n.scrollIntoView({block:'nearest'});const b=n.getBoundingClientRect();const x=b.x+b.width/2,y=b.y+b.height/2;const hit=document.elementFromPoint(x,y);return{x,y,h:b.height,ok:n===hit||n.contains(hit)}})()`)
    assert.ok(point.ok, 'tapado: ' + expression)
    return point
  }
  const click = async (expression, clickCount = 1) => {
    const { x, y } = await at(expression)
    for (let n = 1; n <= clickCount; n++) {
      await mouse('mousePressed', x, y, { clickCount: n })
      await mouse('mouseReleased', x, y, { clickCount: n })
    }
  }
  const row = (k) => `[...document.querySelectorAll('li')].find(n=>n.dataset.key===${JSON.stringify(k)})`
  const keys = (section) => js(`[...document.querySelectorAll('li[data-section="${section}"]')].map(n=>n.dataset.key)`)
  const menuItem = (label) => `[...document.querySelectorAll('.menu button')].find(n=>n.textContent===${JSON.stringify(label)})`
  const shot = async (name) => writeFileSync(join(shots, name + '.png'), Buffer.from((await cdp('Page.captureScreenshot')).data, 'base64'))
  const visit = async (width, theme) => {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 2, mobile: false })
    await cdp('Page.navigate', { url: `${base}?theme=${theme}&n=${Math.random()}` })
    await until(`document.querySelectorAll('li').length>5`, 'lista cargada')
  }
  const drag = async (from, to, where, finish = true) => {
    const a = await at(row(from) + `.querySelector('.grip')`)
    const b = await js(`(()=>{const r=${row(to)}.getBoundingClientRect();return{y:r.top,h:r.height}})()`)
    const y = where === 'before' ? b.y + b.h * 0.2 : b.y + b.h * 0.8
    await mouse('mousePressed', a.x, a.y)
    for (let i = 1; i <= 8; i++) await mouse('mouseMoved', a.x + i, a.y + ((y - a.y) * i) / 8)
    if (finish) await mouse('mouseReleased', a.x, y)
  }
  const check = async (name, run) => {
    try {
      await run()
      console.log('✔ ' + name)
    } catch (error) {
      failed++
      console.log('✖ ' + name + '\n   ' + error.message)
      await shot('fallo-' + failed)
    }
  }
  await cdp('Runtime.enable')
  await cdp('Log.enable')
  await cdp('Page.enable')
  await cdp('Page.bringToFront')
  await visit(340, 'dark')

  await check('un título con HTML se muestra como texto', async () => {
    assert.equal(await js(`document.querySelectorAll('main img').length`), 0)
  })
  await check('arrastrar hacia abajo y hacia arriba ordena, y no abre la sesión', async () => {
    const [a, b, c, d] = await keys('rest')
    calls.length = 0
    await drag(a, c, 'after')
    await sleep(400)
    assert.deepEqual((await keys('rest')).slice(0, 4), [b, c, a, d])
    await drag(d, b, 'before')
    await sleep(400)
    assert.deepEqual((await keys('rest')).slice(0, 4), [d, b, c, a])
    assert.ok(!calls.some(([m]) => m === 'terminal.focus' || m === 'agent.resume'))
  })
  await check('Esc cancela un arrastre', async () => {
    const before = await keys('rest')
    await drag(before[0], before[3], 'after', false)
    await shot('arrastrando')
    await key('Escape')
    await mouse('mouseReleased', 5, 5)
    await sleep(200)
    assert.deepEqual(await keys('rest'), before)
  })
  await check('el orden sobrevive a reiniciar el worker y recargar', async () => {
    const before = await keys('rest')
    service = newService()
    await visit(340, 'dark')
    assert.deepEqual(await keys('rest'), before)
  })
  await check('fijar desde el menú: pasa arriba, queda guardada', async () => {
    for (const k of ['hermes:s5', 'hermes:s4']) {
      await click(row(k) + `.querySelector('[aria-haspopup]')`)
      await click(menuItem('Fijar'))
      await until(`${row(k)}?.dataset.section==='pinned' && !${row(k)}.textContent.includes('Guardando')`, 'fijada ' + k)
    }
    assert.deepEqual(await keys('pinned'), ['hermes:s5', 'hermes:s4'])
    await drag('hermes:s4', 'hermes:s5', 'before')
    await sleep(400)
    assert.deepEqual(await keys('pinned'), ['hermes:s4', 'hermes:s5'])
    assert.deepEqual(storage.get('state').pins, ['hermes:s4', 'hermes:s5'])
  })
  await check('doble clic renombra en Hermes y no abre la sesión', async () => {
    calls.length = 0
    await click(row('hermes:s0') + `.querySelector('.open')`, 2)
    await until(`document.activeElement?.getAttribute('aria-label')==='Nombre nuevo'`)
    await shot('renombrando')
    await cdp('Input.insertText', { text: 'Marca Ñandú' })
    await key('Enter')
    await until(`${row('hermes:s0')}.textContent.includes('Guardando')`)
    await until(`!${row('hermes:s0')}.textContent.includes('Guardando')`)
    assert.ok(await js(`${row('hermes:s0')}.textContent.includes('Marca Ñandú')`))
    assert.deepEqual(calls.filter(([m]) => m === 'hermes.rename'), [['hermes.rename', 's0', 'Marca Ñandú']])
    assert.ok(!calls.some(([m]) => m === 'terminal.focus' || m === 'agent.resume'))
  })
  await check('Esc cancela el nombre; clic fuera lo guarda', async () => {
    await js(`${row('claude:s1')}.querySelector('.open').focus()`)
    await key('F2')
    await cdp('Input.insertText', { text: 'No debe quedar' })
    await key('Escape')
    assert.ok(!(await js(`${row('claude:s1')}.textContent.includes('No debe quedar')`)))
    await key('F2')
    await cdp('Input.insertText', { text: 'Alias de Claude' })
    await click(`document.querySelector('.head h2')`)
    await until(`${row('claude:s1')}.textContent.includes('Alias de Claude')`)
    assert.equal(storage.get('state').aliases['claude:s1'], 'Alias de Claude')
  })
  await check('título repetido: vuelve el nombre anterior con aviso', async () => {
    failHermes = 'Ya hay otra sesión de Hermes con ese nombre'
    const name = await js(`${row('hermes:s2')}.querySelector('.name').textContent`)
    await click(row('hermes:s2') + `.querySelector('.open')`, 2)
    await cdp('Input.insertText', { text: 'Marca Ñandú' })
    await key('Enter')
    await until(`${row('hermes:s2')}.querySelector('.problem')`)
    assert.equal(await js(`${row('hermes:s2')}.querySelector('.name').textContent`), name)
    await shot('error-repetido')
    await click(row('hermes:s2') + `.querySelector('.problem button')`)
    await until(`!${row('hermes:s2')}.querySelector('.problem')`)
    failHermes = null
  })
  await check('recuperación manual: cancelar no abre y confirmar reanuda una vez', async () => {
    calls.length = 0
    for (const choice of [0, 1]) {
      await click(row('hermes:s4') + `.querySelector('[aria-haspopup]')`)
      await click(menuItem('Reanudar de todas formas'))
      await until(`document.querySelector('dialog[open]') !== null`)
      await click(`document.querySelectorAll('dialog button')[${choice}]`)
      await sleep(400)
      assert.equal(calls.filter(([m]) => m === 'agent.resume').length, choice)
    }
  })
  await check('un clic: enfoca la abierta y reanuda la cerrada', async () => {
    calls.length = 0
    await click(row('hermes:s0') + `.querySelector('.open')`)
    for (let i = 0; i < 30 && !calls.some(([m]) => m === 'terminal.focus'); i++) await sleep(100)
    assert.deepEqual(calls.filter(([m]) => /focus|resume/.test(m)), [['terminal.focus', { terminalId: 't-s0' }]])
    calls.length = 0
    await click(row('hermes:s4') + `.querySelector('.open')`)
    for (let i = 0; i < 30 && !calls.some(([m]) => m === 'terminal.focus'); i++) await sleep(100)
    assert.deepEqual(calls.filter(([m]) => /focus|resume/.test(m)).map(([m]) => m), ['agent.resume', 'terminal.focus'])
  })
  await check('teclado: Alt+flechas ordena; el menú se recorre y Esc devuelve el foco', async () => {
    const before = await keys('rest')
    await js(`${row(before[0])}.querySelector('.open').focus()`)
    await key('ArrowDown', 'ArrowDown', 1)
    await until(`[...document.querySelectorAll('li[data-section="rest"]')][1].dataset.key===${JSON.stringify(before[0])}`)
    await js(`${row(before[0])}.querySelector('[aria-haspopup]').focus()`)
    await key('Enter')
    await until(`document.activeElement?.textContent==='Renombrar'`)
    await key('ArrowDown')
    assert.equal(await js(`document.activeElement.textContent`), 'Fijar')
    await key('Escape')
    assert.equal(await js(`document.activeElement.getAttribute('aria-haspopup')`), 'menu')
  })
  await check('buscar sin acentos, sin resultados y limpiar', async () => {
    await click(`document.getElementById('search')`)
    await cdp('Input.insertText', { text: 'nandu' })
    await until(`document.querySelectorAll('li').length===1`)
    await cdp('Input.insertText', { text: 'zzz' })
    await until(`document.body.textContent.includes('Ninguna sesión tiene ese nombre')`)
    await key('Escape')
    await until(`document.querySelectorAll('li').length>5`)
  })
  await check('Recientes y Todo cambian la lista', async () => {
    const inWorkspace = (await keys('rest')).length
    await js(`(()=>{const s=document.querySelector('select');s.value='recent';s.dispatchEvent(new Event('change'))})()`)
    await until(`document.querySelector('li[data-section="rest"]').dataset.key==='hermes:s0'`)
    assert.ok(await js(`document.querySelector('li[data-section="rest"]').classList.contains('fixed')`))
    await js(`(()=>{const s=document.querySelector('select');s.value='manual';s.dispatchEvent(new Event('change'))})()`)
    await click(`document.querySelector('[data-scope=all]')`)
    await until(`document.querySelectorAll('li[data-section="rest"]').length>${inWorkspace}`)
    await click(`document.querySelector('[data-scope=workspace]')`)
    await until(`document.querySelectorAll('li[data-section="rest"]').length===${inWorkspace}`)
  })
  for (const theme of ['dark', 'light']) {
    for (const width of [240, 320, 340, 390, 520, 768, 1024, 1440]) {
      await check(`${theme} ${width}px sin desborde ni controles cortados`, async () => {
        await visit(width, theme)
        await click(row('hermes:s4') + `.querySelector('[aria-haspopup]')`)
        const facts = await js(`(()=>{const w=document.documentElement.clientWidth;return{over:document.documentElement.scrollWidth-w,list:document.querySelector('main').scrollWidth-document.querySelector('main').clientWidth,out:[...document.querySelectorAll('button,input,select')].filter(n=>{const b=n.getBoundingClientRect();return b.width&&(b.left<0||b.right>w+0.5)}).length}})()`)
        assert.deepEqual(facts, { over: 0, list: 0, out: 0 })
        await shot(`${theme}-${width}`)
      })
    }
  }
  for (const theme of ['dark', 'light']) {
    await visit(340, theme)
    await shot('panel-' + theme)
  }
  await check('sin errores de consola ni de CSP', async () => assert.deepEqual(problems, []))
} catch (error) {
  failed++
  console.log('✖ ' + error.stack)
} finally {
  socket?.close()
  edge.kill()
  edge.unref()
  server.close()
  server.closeAllConnections()
  await sleep(800)
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 400 }) } catch {}
}
console.log(failed ? `${failed} fallos` : 'Todo pasó', '· capturas en', shots)
process.exit(failed ? 1 : 0)