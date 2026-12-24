const key = 'inspire-study.language'
export let language = 'en'
try {
  if (localStorage.getItem(key) === 'zh') language = 'zh'
} catch {}

export const t = (en, zh) => language === 'zh' ? zh : en

export function bindLanguage(render) {
  const buttons = document.querySelectorAll('.language-button')
  function apply() {
    document.documentElement.lang = t('en', 'zh-CN')
    document.documentElement.dataset.language = language
    for (const button of buttons) {
      const active = language === button.dataset.language
      button.classList.toggle('active', active)
      button.setAttribute('aria-pressed', String(active))
    }
    document.querySelectorAll('[data-zh]').forEach(node => {
      node.dataset.en ??= node.textContent
      node.textContent = t(node.dataset.en, node.dataset.zh)
    })
    render(language)
  }
  for (const button of buttons) button.addEventListener('click', () => {
    if (language === button.dataset.language) return
    language = button.dataset.language
    try { localStorage.setItem(key, language) } catch {}
    apply()
  })
  apply()
}
