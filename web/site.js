const english = document.documentElement.lang === 'en'
const copy = document.querySelector('#copy')
const statusText = copy.querySelector('[role=status]')
const command = document.querySelector('code')
let reset
copy.addEventListener('click', async () => {
  clearTimeout(reset)
  try {
    await navigator.clipboard.writeText(command.textContent)
    statusText.textContent = english ? 'Command copied' : 'Comando copiado'
  } catch {
    const range = document.createRange()
    range.selectNodeContents(command)
    window.getSelection().removeAllRanges()
    window.getSelection().addRange(range)
    statusText.textContent = english ? 'Copy the selection manually' : 'Copia la selección a mano'
  }
  reset = setTimeout(() => { statusText.textContent = copy.dataset.label }, 3500)
})
const image = document.querySelector('.screen img')
const buttons = document.querySelectorAll('.tabs button')
buttons.forEach((button, i) => button.addEventListener('click', () => {
  buttons.forEach(item => item.setAttribute('aria-pressed', String(button === item)))
  image.src = button.dataset.src
  image.alt = button.dataset.alt
  document.querySelector('figcaption span').textContent = `0${i + 1} / 03`
}))
