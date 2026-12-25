// Read one slide from the URL hash before the renderer loads.
try {
  const hash = window.location.hash.slice(1)
  window.SLIDES_DATA = hash ? JSON.parse(decodeURIComponent(hash)) : []
} catch {
  window.SLIDES_DATA = []
}
