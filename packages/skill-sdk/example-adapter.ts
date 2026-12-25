import { defineSkillAdapter } from './execution.ts'

export const echoTextAdapter = defineSkillAdapter({
  id: 'sdk-echo-text',
  supports: (manifest) => manifest.name === 'sdk-echo-text',
  execute: async (request, context) => {
    const prompt = typeof request.input.prompt === 'string' ? request.input.prompt : ''
    await context.reportProgress({ stepId: 'execute', progress: 50, message: '正在生成示例文本' })
    if (context.signal.aborted) throw new Error('任务已取消。')
    return {
      summary: 'Skill SDK 最小示例执行完成。',
      usagePoints: 0,
      artifacts: [{
        name: 'result',
        fileName: `${request.jobId}-echo.txt`,
        type: 'text',
        mimeType: 'text/plain; charset=utf-8',
        required: true,
        content: `Job: ${request.jobId}\nSkill: ${request.skillVersionId}\nInput: ${prompt}\n`,
      }],
    }
  },
})
