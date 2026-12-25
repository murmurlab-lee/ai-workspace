import assert from 'node:assert/strict'
import test from 'node:test'
import { rebuildPdfHtmlConfirmation } from './pdf-html-confirmation.ts'

const extracted = {
  meta: { projectName: '真实项目', themeColor: '#ff914d', bilingual: true },
  pages: [
    { page: 1, text: '真实封面', summary: '原始摘要', images: ['cover.png'], thumbnail: 'page-1.png', ai_template: 'cover', user_template: 'cover' },
    { page: 2, text: '真实正文', summary: '第二页摘要', images: ['figure.png'], thumbnail: 'page-2.png', ai_template: 'split', user_template: 'split' },
  ],
}

test('PDF 确认只采用逐页模板，正文、图片、摘要和元数据始终来自服务端提取结果', () => {
  const submitted = structuredClone(extracted)
  submitted.meta.projectName = '伪造项目'
  submitted.pages[0].text = '伪造封面'
  submitted.pages[0].images = ['stolen.png']
  submitted.pages[1].summary = '伪造摘要'
  submitted.pages[1].user_template = 'image-full'

  const rebuilt = rebuildPdfHtmlConfirmation({ ...submitted, confirmed: true }, extracted)
  assert.equal(rebuilt.meta.projectName, '真实项目')
  assert.equal(rebuilt.pages[0].text, '真实封面')
  assert.deepEqual(rebuilt.pages[0].images, ['cover.png'])
  assert.equal(rebuilt.pages[1].summary, '第二页摘要')
  assert.equal(rebuilt.pages[1].user_template, 'image-full')
  assert.equal(rebuilt.confirmed, true)
})

test('PDF 确认拒绝缺失提取事实、页数不符、错误页码和未知模板', () => {
  assert.throws(() => rebuildPdfHtmlConfirmation({ ...extracted, confirmed: true }, undefined), /提取结果/)
  assert.throws(() => rebuildPdfHtmlConfirmation({ ...extracted, confirmed: true, pages: [extracted.pages[0]] }, extracted), /页数/)
  assert.throws(() => rebuildPdfHtmlConfirmation({ ...extracted, confirmed: true, pages: [{ ...extracted.pages[0], page: 2 }, extracted.pages[1]] }, extracted), /页码/)
  assert.throws(() => rebuildPdfHtmlConfirmation({ ...extracted, confirmed: true, pages: [extracted.pages[0], { ...extracted.pages[1], user_template: 'script' }] }, extracted), /模板/)
})
