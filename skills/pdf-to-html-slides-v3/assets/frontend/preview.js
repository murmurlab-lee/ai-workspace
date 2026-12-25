const TEMPLATES = new Set(['cover', 'text-center', 'split', 'image-full', 'image-grid', 'image-draw', 'dark-text-image', 'about'])
const pages = Array.isArray(window.PAGES_DATA) ? window.PAGES_DATA : []
const slidesData = Array.isArray(window.SLIDES_DATA) ? window.SLIDES_DATA : []
const teamJobId = typeof window.ATELIER_PDF_JOB_ID === 'string' ? window.ATELIER_PDF_JOB_ID : ''
let selectedIdx = 0
let batchMode = false
const selectedPages = new Set()

function byId(id) {
  return document.getElementById(id)
}

function renderThumbs() {
  const list = byId('thumb-list')
  list.replaceChildren()
  pages.forEach((page, index) => {
    const changed = page.user_template !== page.ai_template
    const item = document.createElement('div')
    item.className = `thumb-item${index === selectedIdx ? ' active' : ''}${changed ? ' changed' : ''}`
    item.tabIndex = 0
    item.setAttribute('role', 'button')
    item.setAttribute('aria-label', `选择第 ${index + 1} 页`)
    item.addEventListener('click', () => selectPage(index))
    item.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        selectPage(index)
      }
    })

    if (batchMode) {
      const checkbox = document.createElement('input')
      checkbox.type = 'checkbox'
      checkbox.checked = selectedPages.has(index)
      checkbox.setAttribute('aria-label', `批量选择第 ${index + 1} 页`)
      checkbox.addEventListener('click', (event) => event.stopPropagation())
      checkbox.addEventListener('change', () => toggleSelect(index))
      item.appendChild(checkbox)
    }

    const thumbnail = typeof page.thumbnail === 'string' && /^(?:thumbnails|images)\/[A-Za-z0-9._-]+$/.test(page.thumbnail) ? page.thumbnail : ''
    if (thumbnail) {
      const image = document.createElement('img')
      image.src = thumbnail
      image.alt = `第 ${index + 1} 页缩略图`
      item.appendChild(image)
    }
    const info = document.createElement('div')
    info.className = 'info'
    const number = document.createElement('div')
    number.className = 'page-num'
    number.textContent = `P${index + 1}`
    const template = document.createElement('span')
    template.className = 'tmpl'
    template.textContent = `${page.user_template}${changed ? ' (改)' : ''}`
    info.append(number, template)
    item.appendChild(info)
    list.appendChild(item)
  })
  byId('total-pages').textContent = String(pages.length)
  byId('header-meta').textContent = `共 ${pages.length} 页`
}

function selectPage(index) {
  if (!Number.isInteger(index) || !pages[index]) return
  selectedIdx = index
  const page = pages[index]
  byId('curr-page-num').textContent = String(index + 1)
  byId('template-select').value = page.user_template
  byId('status').textContent = page.user_template === page.ai_template ? 'AI推荐' : '已修改'
  byId('status').className = `status${page.user_template !== page.ai_template ? ' changed' : ''}`
  document.querySelectorAll('.thumb-item').forEach((item, itemIndex) => item.classList.toggle('active', itemIndex === index))
  updatePreview(index)
}

function updatePreview(index) {
  const iframe = byId('preview-iframe')
  const slideData = slidesData[index] || buildSlideData(pages[index])
  const encoded = encodeURIComponent(JSON.stringify([slideData]))
  iframe.src = `./preview-slide.html?_t=${Date.now()}#${encoded}`
}

function buildSlideData(page) {
  const template = page.user_template
  const base = { type: template, visible: true }
  const text = typeof page.text === 'string' ? page.text : ''
  const images = Array.isArray(page.images) ? page.images.filter((item) => typeof item === 'string') : []
  const summary = typeof page.summary === 'string' ? page.summary : ''
  const paragraphs = text.split('\n').filter((item) => item.trim())
  switch (template) {
    case 'cover': {
      const coverImage = page.cover_image || images[0] || ''
      return { ...base, bgImage: coverImage ? `/${coverImage}` : '', title: summary.slice(0, 40) || `Page ${page.page}`, titleEn: '' }
    }
    case 'text-center':
      return { ...base, title: '', body: paragraphs.length ? paragraphs : [text] }
    case 'split':
      return { ...base, title: paragraphs[0]?.slice(0, 30) || summary.slice(0, 20), body: paragraphs.length > 1 ? paragraphs.slice(1, 3) : [text.slice(0, 300)], images: images.slice(0, 3).map((src) => ({ src: `/${src}`, alt: '' })) }
    case 'image-full':
      return { ...base, bgImage: images[0] ? `/${images[0]}` : '', title: summary.slice(0, 30), body: text ? [text.slice(0, 100)] : [], metadata: { panelPosition: 'bottom' } }
    case 'image-grid':
      return { ...base, title: summary.slice(0, 30), body: text ? [text.slice(0, 100)] : [], images: images.map((src) => ({ src: `/${src}`, alt: '' })) }
    case 'image-draw':
      return { ...base, bgImage: images[0] ? `/${images[0]}` : '', title: summary.slice(0, 30), body: text ? [text.slice(0, 200)] : [] }
    case 'dark-text-image':
      return { ...base, title: summary.slice(0, 30), body: text ? [text.slice(0, 200)] : [], images: images.slice(0, 4).map((src) => ({ src: `/${src}`, alt: '' })) }
    case 'about':
      return { ...base, body: paragraphs.length ? paragraphs.slice(0, 3) : [text.slice(0, 300)], images: images.slice(0, 32).map((src) => ({ src: `/${src}`, alt: '' })), metadata: { gridCols: 4, gridRows: Math.min(8, Math.max(2, Math.ceil(images.length / 4))) } }
    default:
      return base
  }
}

function saveToLocal() {
  if (teamJobId) return
  try { localStorage.setItem('pdf_slides_preview', JSON.stringify(pages)) } catch { /* Optional standalone convenience only. */ }
}

function loadFromLocal() {
  if (teamJobId) return
  try {
    const saved = JSON.parse(localStorage.getItem('pdf_slides_preview') || 'null')
    if (Array.isArray(saved) && saved.length === pages.length) {
      saved.forEach((item, index) => {
        if (TEMPLATES.has(item?.user_template)) pages[index].user_template = item.user_template
      })
    }
  } catch { /* Ignore invalid standalone browser state. */ }
}

function changeTemplate(template) {
  if (!TEMPLATES.has(template) || !pages[selectedIdx]) return
  pages[selectedIdx].user_template = template
  renderThumbs()
  selectPage(selectedIdx)
  saveToLocal()
}

function toggleBatch() {
  batchMode = !batchMode
  selectedPages.clear()
  byId('batch-count').textContent = '已选 0 页'
  byId('batch-bar').classList.toggle('visible', batchMode)
  renderThumbs()
}

function toggleSelect(index) {
  if (selectedPages.has(index)) selectedPages.delete(index)
  else selectedPages.add(index)
  byId('batch-count').textContent = `已选 ${selectedPages.size} 页`
}

function applyBatch() {
  const template = byId('batch-template').value
  if (!TEMPLATES.has(template)) return
  selectedPages.forEach((index) => { if (pages[index]) pages[index].user_template = template })
  renderThumbs()
  selectPage(selectedIdx)
  saveToLocal()
  toggleBatch()
}

function applyAllAI() {
  pages.forEach((page) => { if (TEMPLATES.has(page.ai_template)) page.user_template = page.ai_template })
  renderThumbs()
  selectPage(selectedIdx)
  saveToLocal()
}

function confirmGenerate() {
  const fullConfig = {
    meta: window.PAGES_CONFIG?.meta || { projectName: '', themeColor: '' },
    pages,
    confirmed: true,
  }
  if (teamJobId) {
    // A sandboxed preview has an opaque origin. The parent validates event.source and jobId.
    parent.postMessage({ type: 'atelier:pdf-html:confirm', jobId: teamJobId, config: fullConfig }, '*')
    return
  }
  const blob = new Blob([JSON.stringify(fullConfig, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = 'pages_confirmed.json'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
  alert('配置已导出为 pages_confirmed.json。\n\n请将此文件上传给 AI Agent 以生成最终HTML。')
}

byId('apply-all-ai').addEventListener('click', applyAllAI)
byId('toggle-batch').addEventListener('click', toggleBatch)
byId('confirm-generate').addEventListener('click', confirmGenerate)
byId('apply-batch').addEventListener('click', applyBatch)
byId('cancel-batch').addEventListener('click', toggleBatch)
byId('template-select').addEventListener('change', (event) => changeTemplate(event.currentTarget.value))
byId('project-name').textContent = window.PAGES_CONFIG?.meta?.projectName || 'Presentation'
loadFromLocal()
renderThumbs()
if (pages.length) selectPage(0)
