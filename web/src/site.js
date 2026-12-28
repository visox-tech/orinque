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

const reduce = matchMedia('(prefers-reduced-motion: reduce)')
const screen = document.querySelector('.screen')
const shots = [...screen.querySelectorAll('img')]
const tabs = document.querySelector('.tabs')
const buttons = [...tabs.querySelectorAll('button')]
let active = 0
function select(index) {
  if (active === index) return
  active = index
  tabs.style.setProperty('--index', index)
  buttons.forEach((button, i) => {
    button.setAttribute('aria-pressed', String(i === index))
    shots[i].setAttribute('aria-hidden', String(i !== index))
  })
}
buttons.forEach((button, i) => {
  button.addEventListener('click', () => select(i))
  button.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    select((i + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length)
    buttons[active].focus()
  })
})
const dialog = document.querySelector('dialog')
function expand() {
  const image = dialog.querySelector('img')
  image.src = shots[active].src
  image.alt = shots[active].alt
  dialog.showModal()
  dialog.scrollTop = 0
}
screen.addEventListener('click', expand)
document.querySelector('#expand').addEventListener('click', expand)
dialog.addEventListener('click', event => {
  if (event.target !== dialog.querySelector('img')) dialog.close()
})

// Keep native details semantics. On reversal, continue from the visible frame.
for (const item of document.querySelectorAll('details')) {
  const summary = item.querySelector('summary')
  const answer = item.querySelector('.answer')
  let animation
  let target = item.open
  summary.addEventListener('click', event => {
    event.preventDefault()
    target = animation ? !target : !item.open
    const from = item.open ? answer.getBoundingClientRect().height : 0
    const opacity = item.open ? getComputedStyle(answer).opacity : '0'
    animation?.cancel()
    animation = null
    item.classList.toggle('closing', !target)
    if (reduce.matches || !answer.animate) {
      item.open = target
      return
    }
    item.open = true
    const end = target ? answer.scrollHeight : 0
    const motion = answer.animate([
      { blockSize: `${from}px`, opacity },
      { blockSize: `${end}px`, opacity: target ? 1 : 0 }
    ], { duration: target ? 380 : 280, easing: 'cubic-bezier(.22,1,.36,1)' })
    animation = motion
    motion.onfinish = () => {
      if (animation !== motion) return
      item.open = target
      animation = null
    }
  })
}
