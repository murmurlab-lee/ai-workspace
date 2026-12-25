import { z } from 'zod'

/* eslint-disable no-control-regex -- 显式拦截控制字符，防止其进入日志、标注台或 Radiance。 */
const finite = z.number().finite()
const worldCoordinate = finite.min(-100_000).max(100_000)
const pixelCoordinate = finite.min(0).max(100_000)
const worldPoint = z.tuple([worldCoordinate, worldCoordinate])
const pixelPoint = z.tuple([pixelCoordinate, pixelCoordinate])
const label = z.string().trim().min(1).max(120).regex(/^[^\u0000-\u001f\u2028\u2029]*$/, '文本不能包含控制字符或换行。')
const material = z.enum(['floor_mat', 'wall_mat', 'ceil_mat', 'counter_mat', 'glass_mat', 'slat_mat', 'void_mat'])

export const lightingCameraSchema = z.object({
  cx: worldCoordinate,
  cy: worldCoordinate,
  cz: finite.min(0.1).max(20),
  yaw_deg: finite.min(-360).max(360),
  pitch_deg: finite.min(-89).max(89),
  f: finite.min(100).max(20_000),
  v0p: finite.min(-10_000).max(10_000),
}).strict()

const correspondenceSchema = z.object({
  plan: z.tuple([worldCoordinate, worldCoordinate, worldCoordinate]),
  px: pixelPoint,
}).strict()

const boundarySchema = z.object({
  closed: z.boolean(),
  smooth: z.boolean(),
  nodes: z.array(pixelPoint).min(3).max(256),
}).strict()

const fixtureCode = z.string().regex(/^(?:L[1-9]|L1[01])(?:-\d{2})?$/).transform((value) => value.split('-')[0])
const fixtureMounts: Record<string, string> = {
  L1: 'ceiling', L2: 'pendant', L3: 'strip', L4: 'ceiling', L5: 'ceiling', L6: 'ceiling',
  L7: 'ceiling', L8: 'wall', L9: 'ceiling', L10: 'floor', L11: 'floor',
}

const pointSchema = z.object({
  code: fixtureCode,
  type: label,
  mount: z.enum(['ceiling', 'pendant', 'strip', 'wall', 'floor']),
  x: pixelCoordinate,
  y: pixelCoordinate,
  plane: z.enum(['天花', '展柜', '地面', '墙面']).optional(),
  cct: finite.min(1000).max(20_000),
  beam: finite.min(1).max(180),
  watt: finite.positive().max(100_000),
  seg: z.boolean().optional(),
  emit_shape: z.enum(['point', 'ring', 'line']).optional(),
  ring_rx: finite.min(2).max(20_000).optional(),
  ring_ry: finite.min(2).max(20_000).optional(),
  z: finite.min(0).max(20).optional(),
  proposed: z.boolean().optional(),
  seg_id: z.string().regex(/^S\d{1,6}$/).optional(),
  seg_role: z.enum(['start', 'end']).optional(),
  calc: z.boolean().optional(),
}).strict().superRefine((point, context) => {
  if (point.mount !== fixtureMounts[point.code]) context.addIssue({ code: 'custom', path: ['mount'], message: '灯具编号与安装方式不匹配。' })
  if (point.seg) {
    if (!['L3', 'L9'].includes(point.code) || !point.seg_id || !point.seg_role || point.emit_shape !== 'line') {
      context.addIssue({ code: 'custom', message: '灯带必须使用受控编号、线段 ID、起终点和 line 发光形态。' })
    }
  } else if (point.emit_shape === 'line' || point.seg_id || point.seg_role) {
    context.addIssue({ code: 'custom', message: '非灯带不能包含线段字段。' })
  }
})

const areaSchema = z.object({
  code: z.string().regex(/^L12(?:-\d{2})?$/).transform(() => 'L12'),
  type: z.literal('面光源'),
  mount: z.literal('area').optional(),
  emit_shape: z.literal('area').optional(),
  surface: z.enum(['ceiling', 'wall']),
  nodes: z.array(pixelPoint).min(3).max(128),
  plane: z.enum(['天花', '展柜', '地面', '墙面']).optional(),
  z: finite.min(0).max(20).optional(),
  wall_edge: z.number().int().min(0).max(255).optional(),
  center_z: finite.min(0).max(20).nullable().optional(),
  power_mode: z.enum(['total', 'density']),
  watt: finite.positive().max(100_000),
  watt_per_m2: finite.positive().max(100_000),
  cct: finite.min(1000).max(20_000),
  proposed: z.boolean().optional(),
}).strict()

const annotationObjectSchema = z.object({
  project: label,
  image: z.literal('base.png'),
  width: z.number().int().min(1).max(20_000),
  height: z.number().int().min(1).max(20_000),
  height_m: finite.min(0.5).max(20),
  camera: lightingCameraSchema,
  correspondences: z.array(correspondenceSchema).max(64),
  boundary: boundarySchema,
  exported: z.string().max(64),
  points: z.array(pointSchema).max(512),
  area_sources: z.array(areaSchema).max(128),
}).strict()

export const lightingAnnotationSchema = annotationObjectSchema.superRefine((annotation, context) => {
  const withinImage = (point: readonly number[]) => point[0] <= annotation.width && point[1] <= annotation.height
  annotation.points.forEach((point, index) => {
    if (!withinImage([point.x, point.y])) context.addIssue({ code: 'custom', path: ['points', index], message: '灯具坐标超出原图像素范围。' })
    if (point.z !== undefined && point.z > annotation.height_m) context.addIssue({ code: 'custom', path: ['points', index, 'z'], message: '灯具安装高度不能超过层高。' })
  })
  annotation.boundary.nodes.forEach((point, index) => {
    if (!withinImage(point)) context.addIssue({ code: 'custom', path: ['boundary', 'nodes', index], message: '边界坐标超出原图像素范围。' })
  })
  annotation.area_sources.forEach((area, areaIndex) => {
    area.nodes.forEach((point, nodeIndex) => {
      if (!withinImage(point)) context.addIssue({ code: 'custom', path: ['area_sources', areaIndex, 'nodes', nodeIndex], message: '面光源坐标超出原图像素范围。' })
    })
    if (area.z !== undefined && area.z > annotation.height_m) context.addIssue({ code: 'custom', path: ['area_sources', areaIndex, 'z'], message: '面光源安装高度不能超过层高。' })
    if (area.center_z != null && area.center_z > annotation.height_m) context.addIssue({ code: 'custom', path: ['area_sources', areaIndex, 'center_z'], message: '面光源中心高度不能超过层高。' })
  })
})

const furnitureSchema = z.object({
  box: z.tuple([worldPoint, worldPoint]).optional(),
  corners: z.array(worldPoint).min(3).max(64).optional(),
  c: worldPoint.optional(),
  r: finite.positive().max(1000).optional(),
  h: finite.min(0).max(20),
  mat: material.optional(),
}).strict().superRefine((furniture, context) => {
  const shapes = [furniture.box, furniture.corners, furniture.c].filter((value) => value !== undefined)
  if (shapes.length !== 1) context.addIssue({ code: 'custom', message: '家具必须且只能使用 box、corners 或 c+r 中的一种几何。' })
  if (furniture.c && furniture.r === undefined) context.addIssue({ code: 'custom', path: ['r'], message: '圆形家具缺少半径。' })
  if (!furniture.c && furniture.r !== undefined) context.addIssue({ code: 'custom', path: ['r'], message: '半径只能与中心点一起使用。' })
})

const featureWallSchema = z.object({
  p0: worldPoint,
  p1: worldPoint,
  thick: finite.positive().max(10),
  h: finite.positive().max(20),
}).strict()

export const lightingPlanModelSchema = z.object({
  poly: z.array(worldPoint).min(3).max(256),
  scale_m_per_pt: finite.positive().max(1000).optional(),
  area_net_m2: finite.positive().max(100_000).optional(),
  furniture: z.record(z.string().min(1).max(120).regex(/^[^\u0000-\u001f\u2028\u2029]*$/), furnitureSchema).default({}),
  interior_walls: z.array(z.tuple([worldCoordinate, worldCoordinate, worldCoordinate, worldCoordinate, finite.min(0).max(20)])).max(128).default([]),
  ceil_void: z.object({ center: worldPoint, r: finite.positive().max(1000) }).strict().optional(),
  feature_walls: z.array(featureWallSchema).max(128).default([]),
  glass_edges: z.array(z.number().int().min(0).max(255)).max(256).default([]),
  edge_mats: z.record(z.string().regex(/^\d{1,3}$/), material).default({}),
  source: z.string().max(1000).optional(),
  geometry_note: z.string().max(1000).optional(),
}).strict().superRefine((model, context) => {
  if (Object.keys(model.furniture).length > 256) context.addIssue({ code: 'custom', path: ['furniture'], message: '家具数量不能超过 256。' })
  model.glass_edges.forEach((edge) => {
    if (edge >= model.poly.length) context.addIssue({ code: 'custom', path: ['glass_edges'], message: '玻璃墙索引超出轮廓边数量。' })
  })
  Object.keys(model.edge_mats).forEach((edge) => {
    if (Number(edge) >= model.poly.length) context.addIssue({ code: 'custom', path: ['edge_mats'], message: '墙体材质索引超出轮廓边数量。' })
  })
  const xs = model.poly.map((point) => point[0])
  const ys = model.poly.map((point) => point[1])
  if (Math.max(...xs) <= 0 || Math.max(...ys) <= 0) context.addIssue({ code: 'custom', path: ['poly'], message: '空间轮廓必须位于可用于计算的正向坐标范围。' })
})

export function parseLightingPrefill(value: {
  plan_model: Record<string, unknown>
  camera?: Record<string, unknown>
  boundary: { closed?: boolean; smooth?: boolean; nodes: unknown[] }
  points: Array<Record<string, unknown>>
  area_sources: Array<Record<string, unknown>>
}) {
  if (!value || typeof value !== 'object') throw new Error('视觉预填不是有效对象。')
  const boundary = boundarySchema.parse({ ...value.boundary, closed: true, smooth: Boolean(value.boundary?.smooth) })
  const points = z.array(pointSchema).max(512).parse(value.points)
  const areas = z.array(areaSchema).max(128).parse(value.area_sources)
  if (points.length + areas.length < 1) throw new Error('视觉预填未识别灯具或建议灯位，未以空模板继续。')
  return {
    plan_model: lightingPlanModelSchema.parse(value.plan_model),
    camera: value.camera ? lightingCameraSchema.parse(value.camera) : undefined,
    boundary,
    points,
    area_sources: areas,
  }
}

export type LightingConfirmationStage = 'camera' | 'boundary' | 'fixtures'

export function rebuildLightingConfirmation(stage: LightingConfirmationStage, value: unknown, base: unknown) {
  const submitted = lightingAnnotationSchema.parse(value)
  const previous = lightingAnnotationSchema.parse(base)
  if (stage === 'camera') return { ...previous, camera: submitted.camera, correspondences: submitted.correspondences }
  if (stage === 'boundary') return { ...previous, boundary: { ...submitted.boundary, closed: true as const } }
  if (submitted.points.length + submitted.area_sources.length < 1) throw new Error('请至少保留一个灯具点或一组面光源。')
  return { ...previous, points: submitted.points, area_sources: submitted.area_sources }
}

export function lightingValidationMessage(error: unknown) {
  if (error instanceof z.ZodError) {
    const issue = error.issues[0]
    return `${issue.path.length ? `${issue.path.join('.')}：` : ''}${issue.message}`
  }
  return error instanceof Error ? error.message : '照明标注数据无效。'
}
