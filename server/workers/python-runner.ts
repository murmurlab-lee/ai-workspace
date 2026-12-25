import { sanitizedWorkerEnvironment } from './process-environment.ts'
import { runWorkerProcess } from './process-runner.ts'

export interface PythonRunRequest {
  args: readonly string[]
  cwd: string
  signal: AbortSignal
  timeoutMs?: number
}

export interface PythonRunResult {
  stdout: string
  stderr: string
}

export interface PythonRunner {
  run(request: PythonRunRequest): Promise<PythonRunResult>
}

export class ProcessPythonRunner implements PythonRunner {
  private readonly executable: string
  private readonly environment: NodeJS.ProcessEnv

  constructor(executable = process.env.ATELIER_PYTHON || 'python', environment: NodeJS.ProcessEnv = process.env) {
    this.executable = executable
    this.environment = sanitizedWorkerEnvironment(environment)
  }

  run(request: PythonRunRequest): Promise<PythonRunResult> {
    return runWorkerProcess({
      executable: this.executable,
      args: request.args,
      cwd: request.cwd,
      env: this.environment,
      signal: request.signal,
      timeoutMs: request.timeoutMs ?? 120_000,
      label: 'Worker Python 执行',
    })
  }
}
