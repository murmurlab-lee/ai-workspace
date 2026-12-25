import type { SkillProviderContext } from '../../packages/skill-sdk/index.ts'
import type { NetworkSafetyOptions } from '../network-safety.ts'
import { PROVIDER_IMAGE_RESPONSE_BYTES, safeProviderFetch } from '../provider-fetch.ts'
import { redactSensitiveText, sensitiveEnvironmentValues } from '../log.ts'

export interface LightingPrefill {
  plan_model: Record<string, unknown>
  camera?: Record<string, unknown>
  boundary: { closed?: boolean; smooth?: boolean; nodes: unknown[] }
  points: Array<Record<string, unknown>>
  area_sources: Array<Record<string, unknown>>
}

export interface VisionPrefillRequest {
  provider: SkillProviderContext
  project: string
  spaceType: string
  areaM2: number
  cct: number
  heightM: number
  daylight: Uint8Array
  plan: Uint8Array
  autoPlanModel?: Record<string, unknown>
  signal: AbortSignal
}

export interface NightGenerationRequest {
  provider: SkillProviderContext
  daylight: Uint8Array
  prompt: string
  signal: AbortSignal
}

export interface LightingProviderGateway {
  prefill(request: VisionPrefillRequest): Promise<LightingPrefill>
  generateNight(request: NightGenerationRequest): Promise<Uint8Array>
}

function dataUrl(bytes: Uint8Array, mimeType: string) {
  return `data:${mimeType};base64,${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')}`
}

function modelEndpoint(provider: SkillProviderContext, path: string) {
  if (!provider.baseUrl) throw new Error(`${provider.service} 未配置真实 API 基地址。`)
  if (!provider.model) throw new Error(`${provider.service} 未配置模型名称。`)
  return `${provider.baseUrl.replace(/\/$/, '')}${path}`
}

async function errorMessage(response: Response, secrets: readonly string[]) {
  const body = redactSensitiveText(await response.text(), [...secrets, ...sensitiveEnvironmentValues()]).slice(0, 2000)
  return `Provider 返回 HTTP ${response.status}${body ? `：${body}` : ''}`
}

function parseJsonContent(content: string) {
  const clean = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const parsed = JSON.parse(clean) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('视觉 Provider 未返回 JSON 对象。')
  return parsed as LightingPrefill
}

export class HttpLightingProviderGateway implements LightingProviderGateway {
  private readonly fetcher: typeof fetch
  private readonly network: NetworkSafetyOptions

  constructor(fetcher: typeof fetch = fetch, network: NetworkSafetyOptions = {}) {
    this.fetcher = fetcher
    this.network = network
  }

  async prefill(request: VisionPrefillRequest): Promise<LightingPrefill> {
    const apiKey = await request.provider.resolveSecret('')
    const prompt = `你是室内照明顾问的视觉预填器。项目：${request.project}；空间：${request.spaceType}；面积：${request.areaM2}㎡；色温：${request.cct}K；层高：${request.heightM}m。\n读取第一张白天效果图和第二张平面图，只返回一个 JSON 对象，不要 Markdown。字段：plan_model、camera、boundary、points、area_sources。plan_model 必须含米制 poly、furniture（家具需含高度 h）、interior_walls；boundary.nodes 与灯位坐标均为白天效果图原始像素。可见灯具 proposed:false，方案推断增补 proposed:true；普通灯 emit_shape:point，环形灯 emit_shape:ring 并给 ring_rx/ring_ry，灯带使用 seg:true 和 seg_id 起终点，面光源放 area_sources。不得返回空边界或全空灯具。相机字段含 cx,cy,cz,yaw_deg,pitch_deg,f,v0p。${request.autoPlanModel ? `平面脚本已提取米制轮廓，请保持其 poly/scale_m_per_pt/area_net_m2 不变，只补全家具、墙体等：${JSON.stringify(request.autoPlanModel)}` : '平面脚本未能提取轮廓，请根据面积与平面图描绘米制 poly，并给 area_net_m2。'}`
    const response = await safeProviderFetch(modelEndpoint(request.provider, '/chat/completions'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        model: request.provider.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: [
          { type: 'text', text: prompt },
          { type: 'image_url', image_url: { url: dataUrl(request.daylight, 'image/png') } },
          { type: 'image_url', image_url: { url: dataUrl(request.plan, 'image/png') } },
        ] }],
      }),
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(180_000)]),
    }, { ...this.network, label: '视觉 API 地址', secrets: [apiKey], fetcher: this.fetcher })
    if (!response.ok) throw new Error(await errorMessage(response, [apiKey]))
    const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> }
    const content = payload.choices?.[0]?.message?.content
    if (!content) throw new Error('视觉 Provider 返回为空，未生成预填。')
    return parseJsonContent(content)
  }

  async generateNight(request: NightGenerationRequest): Promise<Uint8Array> {
    const apiKey = await request.provider.resolveSecret('')
    const form = new FormData()
    form.set('model', request.provider.model!)
    form.set('prompt', request.prompt)
    form.set('response_format', 'b64_json')
    form.set('image', new Blob([request.daylight], { type: 'image/png' }), 'daylight.png')
    const response = await safeProviderFetch(modelEndpoint(request.provider, '/images/edits'), {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
      body: form,
      signal: AbortSignal.any([request.signal, AbortSignal.timeout(300_000)]),
    }, {
      ...this.network, label: '夜景生图 API 地址', maxBytes: 25 * 1024 * 1024,
      secrets: [apiKey], fetcher: this.fetcher,
    })
    if (!response.ok) throw new Error(await errorMessage(response, [apiKey]))
    const payload = await response.json() as { data?: Array<{ b64_json?: string; url?: string }> }
    const result = payload.data?.[0]
    if (result?.b64_json) return Uint8Array.from(Buffer.from(result.b64_json, 'base64'))
    if (result?.url) {
      const image = await safeProviderFetch(result.url, {
        headers: { Accept: 'image/*' }, signal: AbortSignal.any([request.signal, AbortSignal.timeout(120_000)]),
      }, {
        ...this.network, label: 'Provider 图像下载地址', maxBytes: PROVIDER_IMAGE_RESPONSE_BYTES,
        secrets: [apiKey], fetcher: this.fetcher,
      })
      if (!image.ok) throw new Error(await errorMessage(image, [apiKey]))
      return new Uint8Array(await image.arrayBuffer())
    }
    throw new Error('夜景 Provider 未返回图像，未使用替代图片。')
  }
}
