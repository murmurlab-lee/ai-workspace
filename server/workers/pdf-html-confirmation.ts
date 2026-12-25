const PDF_HTML_TEMPLATES = new Set(['cover', 'text-center', 'split', 'image-full', 'image-grid', 'image-draw', 'dark-text-image', 'about'])

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

interface PdfHtmlPageConfirmation extends Record<string, unknown> {
  page: number
  user_template: string
}

interface PdfHtmlConfirmation extends Record<string, unknown> {
  meta: Record<string, unknown>
  pages: PdfHtmlPageConfirmation[]
  confirmed: true
}

/** Only template selections cross the review gate; extracted facts stay server-canonical. */
export function rebuildPdfHtmlConfirmation(submitted: unknown, expected: unknown): PdfHtmlConfirmation {
  if (!record(expected) || !record(expected.meta) || !Array.isArray(expected.pages) || !expected.pages.length || expected.pages.length > 200) {
    throw new Error('服务端 PDF 提取结果无效，请重新执行提取阶段。')
  }
  if (!record(submitted) || submitted.confirmed !== true || !Array.isArray(submitted.pages)) throw new Error('请提交已确认的页面版式配置。')
  const expectedPages = expected.pages
  const submittedPages = submitted.pages
  if (submittedPages.length !== expectedPages.length) throw new Error('确认配置的页数与原 PDF 不一致。')

  const pages = expectedPages.map((expectedPage, index): PdfHtmlPageConfirmation => {
    const submittedPage = submittedPages[index]
    if (!record(expectedPage) || expectedPage.page !== index + 1) throw new Error(`服务端第 ${index + 1} 页提取结果无效。`)
    if (!record(submittedPage) || submittedPage.page !== index + 1) throw new Error(`第 ${index + 1} 页的页码无效。`)
    if (typeof submittedPage.user_template !== 'string' || !PDF_HTML_TEMPLATES.has(submittedPage.user_template)) {
      throw new Error(`第 ${index + 1} 页的模板无效。`)
    }
    return { ...expectedPage, page: index + 1, user_template: submittedPage.user_template }
  })

  return { ...expected, meta: { ...expected.meta }, pages, confirmed: true }
}
