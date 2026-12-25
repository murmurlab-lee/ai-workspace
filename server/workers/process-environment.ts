const BASE_ENVIRONMENT_KEYS = [
  'PATH', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TZ', 'ELECTRON_RUN_AS_NODE',
  'SystemRoot', 'WINDIR', 'COMSPEC', 'PATHEXT', 'OS',
  'TEMP', 'TMP', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA',
] as const

const WORKER_ENVIRONMENT_KEYS = [
  'PYTHONUTF8', 'PLAYWRIGHT_BROWSERS_PATH', 'GUIZANG_CHROMIUM_EXECUTABLE',
  'ATELIER_RADIANCE_BIN', 'PYRADIANCE_LIB', 'ATELIER_CJK_FONT', 'ATELIER_CJK_FONT_BOLD',
] as const

/**
 * 第三方 Worker 只取得明确允许的运行环境，不继承 API Key、会话、Worker Token 或任意业务变量。
 * 这是进程加固，不等同于操作系统用户、文件系统或网络沙箱。
 */
export function sanitizedWorkerEnvironment(
  source: NodeJS.ProcessEnv = process.env,
  overrides: NodeJS.ProcessEnv = {},
): NodeJS.ProcessEnv {
  const allowed = new Set<string>([...BASE_ENVIRONMENT_KEYS, ...WORKER_ENVIRONMENT_KEYS, ...Object.keys(overrides)])
  const environment: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined && allowed.has(key)) environment[key] = value
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) environment[key] = value
  }
  environment.PYTHONUTF8 = '1'
  return environment
}
