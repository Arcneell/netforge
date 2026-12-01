// Apply the persisted theme before paint to avoid a flash of the wrong palette.
// Loaded as an external classic script from index.html (the production CSP
// forbids inline scripts), so it must stay plain, non-module and dependency-free.
;(function () {
  try {
    var stored = localStorage.getItem('netforge.theme')
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches
    var theme = stored || (prefersDark ? 'dark' : 'light')
    if (theme === 'dark') document.documentElement.classList.add('dark')
    document.documentElement.dataset.theme = theme
  } catch {
    // Storage or matchMedia unavailable: keep the default (light) palette.
  }
})()
