// SPDX-License-Identifier: AGPL-3.0-or-later
// Cliente contra un ayudante falso: respuestas, caída a mitad y falta de respuesta.
import { assert, test } from 'orca/testing'
import { createHermes } from './hermes.ts'

declare const process: { execPath: string }
const fake = (body: string) => () => ({
  file: process.execPath,
  args: ['-e', `const say=(m)=>process.stdout.write(JSON.stringify(m)+"\\n");say({ready:true});
    require("readline").createInterface({input:process.stdin}).on("line",(l)=>{const m=JSON.parse(l);${body}})`],
  env: { ELECTRON_RUN_AS_NODE: '1' }
})

test('guarda y conserva acentos', async () => {
  const hermes = createHermes(fake('say(m.title==="Áñ é"?{id:m.id,ok:true}:{id:m.id,ok:false,error:"mal"})'))
  await hermes.rename('1', 'Áñ é')
  await assert.rejects(hermes.rename('1', 'otro'), /mal/)
  hermes.dispose()
})
test('si el ayudante se cae, el cambio falla y el siguiente lo vuelve a iniciar', async () => {
  const hermes = createHermes(fake('if(m.title==="cae")process.exit(3);say({id:m.id,ok:true})'))
  await assert.rejects(hermes.rename('1', 'cae'), /no se guardó/)
  await hermes.rename('1', 'bien')
  hermes.dispose()
})
test('si no responde, no espera para siempre', async () => {
  const hermes = createHermes(fake(''), () => {}, { startMs: 700, callMs: 700 })
  await assert.rejects(hermes.rename('1', 'x'), /no respondió/)
  hermes.dispose()
})
test('sin Hermes instalado el error es claro', async () => {
  const hermes = createHermes(() => { throw new Error('No encuentro Hermes') })
  await assert.rejects(hermes.pin('1', true), /No encuentro/)
})
