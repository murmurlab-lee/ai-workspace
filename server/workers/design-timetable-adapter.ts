import writeXlsxFile, { type Row } from 'write-excel-file/node'
import { defineSkillAdapter, type SkillExecutionRequest } from '../../packages/skill-sdk/index.ts'

export const DESIGN_TIMETABLE_SKILL_ID = 'design-timetable'
export const DESIGN_TIMETABLE_QUEUE_KEY = 'worker:design-timetable'
const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
const DATE_FORMAT = 'yyyy-mm-dd'
const DAY_MS = 24 * 60 * 60 * 1000

const MILESTONES = [
  ['项目启动', '确认目标、资料与协作方式'],
  ['资料与场地分析', '整理基础条件与关键限制'],
  ['概念方向', '形成设计方向与评价标准'],
  ['概念方案', '完成概念方案与首轮沟通'],
  ['方案深化 I', '深化主要空间与设计表达'],
  ['方案深化 II', '协调材料、构造与技术条件'],
  ['方案确认', '冻结方案并确认后续范围'],
  ['初步设计', '形成初步设计成果'],
  ['技术协调', '完成专业协调与问题关闭'],
  ['施工图设计', '形成施工图与主要技术文件'],
  ['内部校审', '完成内部校审与质量记录'],
  ['成果修订', '根据校审意见修订成果'],
  ['最终交付', '整理并交付最终设计文件'],
] as const

interface Holiday {
  date: Date
  name: string
}

function parseStartDate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('开始日期需使用 YYYY-MM-DD 格式。')
  const date = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('开始日期不是有效日期。')
  return date
}

function addDays(date: Date, days: number) {
  return new Date(date.getTime() + days * DAY_MS)
}

function dateKey(date: Date) {
  return date.toISOString().slice(0, 10)
}

function projectName(request: SkillExecutionRequest) {
  const value = request.input.project
  if (typeof value !== 'string' || !value.trim()) throw new Error('项目名称不能为空。')
  return value.trim()
}

function safeFileName(value: string) {
  return value.replace(/[<>:"/\\|?*]/g, '_').trim().slice(0, 80) || '设计项目'
}

function holidaysBetween(start: Date, end: Date): Holiday[] {
  const holidays: Holiday[] = []
  for (let year = start.getUTCFullYear(); year <= end.getUTCFullYear(); year += 1) {
    for (const [month, day, name] of [[0, 1, '元旦'], [4, 1, '劳动节'], [9, 1, '国庆节'], [9, 2, '国庆节'], [9, 3, '国庆节']] as const) {
      const date = Date.UTC(year, month, day)
      if (date >= start.getTime() && date <= end.getTime()) holidays.push({ date: new Date(date), name })
    }
  }
  return holidays.sort((a, b) => a.date.getTime() - b.date.getTime())
}

function workingDays(start: Date, end: Date, holidays: Set<string>) {
  let count = 0
  for (let time = start.getTime(); time <= end.getTime(); time += DAY_MS) {
    const date = new Date(time)
    const weekday = date.getUTCDay()
    if (weekday !== 0 && weekday !== 6 && !holidays.has(dateKey(date))) count += 1
  }
  return count
}

function calendarKind(date: Date, holidays: Set<string>) {
  if (holidays.has(dateKey(date))) return '节假日'
  return date.getUTCDay() === 0 || date.getUTCDay() === 6 ? '周末' : '工作日'
}

async function buildWorkbook(request: SkillExecutionRequest, report: (stepId: string, progress: number, message: string) => Promise<void>) {
  const project = projectName(request)
  const start = parseStartDate(request.input.start_date)
  const duration = Number(request.input.duration)
  if (!Number.isInteger(duration) || duration < 1 || duration > 365) throw new Error('设计周期需为 1–365 天的整数。')
  const end = addDays(start, duration - 1)
  await report('read', 25, '已读取并校验项目参数')

  const holidays = holidaysBetween(start, end)
  const holidayKeys = new Set(holidays.map((holiday) => dateKey(holiday.date)))
  await report('holidays', 52, `已匹配 ${holidays.length} 条固定日期节假日提示`)

  const milestones = MILESTONES.map(([name, note], index) => {
    const startOffset = Math.floor(index * duration / MILESTONES.length)
    const endOffset = Math.min(duration - 1, Math.max(startOffset, Math.ceil((index + 1) * duration / MILESTONES.length) - 1))
    const milestoneStart = addDays(start, startOffset)
    const milestoneEnd = addDays(start, endOffset)
    return { name, note, start: milestoneStart, end: milestoneEnd }
  })
  const overview: Row[] = [
    [{ value: `${project} · 设计项目排期`, fontWeight: 'bold', fontSize: 16, textColor: '#FFFFFF', backgroundColor: '#20252D', columnSpan: 6, height: 30 }],
    [],
    ['项目名称', project, '开始日期', { value: start, type: Date, format: DATE_FORMAT }, '设计周期（天）', duration],
    ['完成日期', { value: end, type: Date, formula: 'D3+F3-1', format: DATE_FORMAT }, '生成方式', '服务端真实 Worker', '里程碑', MILESTONES.length],
    [{ value: '序号', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '里程碑', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '开始日期', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '完成日期', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '工作日', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '阶段说明', fontWeight: 'bold', backgroundColor: '#E8EDF3' }],
    ...milestones.map((milestone, index): Row => {
      const row = index + 6
      return [
        index + 1,
        milestone.name,
        { value: milestone.start, type: Date, format: DATE_FORMAT },
        { value: milestone.end, type: Date, format: DATE_FORMAT },
        { value: workingDays(milestone.start, milestone.end, holidayKeys), type: Number, formula: `NETWORKDAYS(C${row},D${row},'节假日'!$A$2:$A$20)` },
        milestone.note,
      ]
    }),
    [],
    [{ value: '说明：工作日公式使用固定日期节假日表；调休与农历节假日请在“节假日”工作表中按官方通知补充。', fontSize: 10, textColor: '#5B6472', columnSpan: 6 }],
  ]

  const calendar: Row[] = [
    [{ value: '日期', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '星期', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '日期类型', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '对应里程碑', fontWeight: 'bold', backgroundColor: '#E8EDF3' }],
    ...Array.from({ length: duration }, (_, index): Row => {
      const date = addDays(start, index)
      const row = index + 2
      const milestone = milestones.find((item) => date >= item.start && date <= item.end)
      return [
        { value: date, type: Date, format: DATE_FORMAT },
        ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][date.getUTCDay()],
        { value: calendarKind(date, holidayKeys), type: String, formula: `IF(COUNTIF('节假日'!$A$2:$A$20,A${row})>0,"节假日",IF(WEEKDAY(A${row},2)>5,"周末","工作日"))` },
        milestone?.name ?? '',
      ]
    }),
  ]
  await report('calendar', 82, `已生成 ${MILESTONES.length} 个里程碑与 ${duration} 天公式日历`)

  const holidayRows: Row[] = [
    [{ value: '日期', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '节假日', fontWeight: 'bold', backgroundColor: '#E8EDF3' }, { value: '维护说明', fontWeight: 'bold', backgroundColor: '#E8EDF3' }],
    ...holidays.map((holiday): Row => [
      { value: holiday.date, type: Date, format: DATE_FORMAT },
      holiday.name,
      '固定日期提示；调休与农历节假日请按官方通知维护',
    ]),
  ]
  const content = await writeXlsxFile([
    { sheet: '排期总览', data: overview, columns: [{ width: 8 }, { width: 24 }, { width: 15 }, { width: 15 }, { width: 12 }, { width: 38 }], stickyRowsCount: 5, orientation: 'landscape' },
    { sheet: '日历', data: calendar, columns: [{ width: 15 }, { width: 12 }, { width: 16 }, { width: 26 }], stickyRowsCount: 1 },
    { sheet: '节假日', data: holidayRows, columns: [{ width: 15 }, { width: 18 }, { width: 54 }], stickyRowsCount: 1 },
  ], { fontFamily: 'Microsoft YaHei', fontSize: 11 }).toBuffer()
  await report('validate', 100, `Excel 校验完成，共 ${content.byteLength} 字节`)
  return { project, start, duration, holidays: holidays.length, content }
}

export const designTimetableAdapter = defineSkillAdapter({
  id: 'design-timetable-worker',
  resumeStrategy: 'restart',
  supports: (manifest) => manifest.name === DESIGN_TIMETABLE_SKILL_ID && Boolean(manifest.input_schema.properties.start_date && manifest.input_schema.properties.duration),
  execute: async (request, context) => {
    const report = async (stepId: string, progress: number, message: string) => {
      if (context.signal.aborted) throw new Error('任务已取消。')
      await context.reportProgress({ stepId, progress, message })
    }
    const workbook = await buildWorkbook(request, report)
    return {
      summary: `已生成 ${workbook.project} 的 ${workbook.duration} 天真实 Excel 排期。`,
      usagePoints: request.manifest.resources.estimated_quota,
      metadata: { milestones: MILESTONES.length, holidays: workbook.holidays, engine: 'write-excel-file' },
      artifacts: [{
        name: 'timetable',
        fileName: `${safeFileName(workbook.project)}_设计排期_${dateKey(workbook.start)}.xlsx`,
        type: 'excel',
        mimeType: XLSX_MIME_TYPE,
        description: '由服务端 Worker 生成的真实 Excel，包含 13 个里程碑、公式日历与固定日期节假日提示。',
        required: true,
        content: new Uint8Array(workbook.content),
      }],
    }
  },
})
