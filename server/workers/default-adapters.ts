import { resolve } from 'node:path'
import type { AppConfig } from '../config.ts'
import { designTimetableAdapter } from './design-timetable-adapter.ts'
import { createLightingConsultantAdapter } from './lighting-consultant-adapter.ts'
import { HttpLightingProviderGateway } from './lighting-provider-gateway.ts'
import { ProcessPythonRunner } from './python-runner.ts'
import { createPdfHtmlSlidesAdapter } from './pdf-html-adapter.ts'
import { createCadDetailAdapter } from './cad-detail-adapter.ts'
import { createSwissCardAdapter } from './swiss-card-adapter.ts'

export function createDefaultWorkerAdapters(config: AppConfig) {
  return [
    designTimetableAdapter,
    createSwissCardAdapter({
      skillRoot: resolve(process.cwd(), 'skills', 'guizang-social-card-skill'),
      workRoot: resolve(config.dataDir, 'worker', 'guizang-social-card-skill'),
    }),
    createLightingConsultantAdapter({
      skillRoot: resolve(process.cwd(), 'skills', 'lighting-consultant'),
      workRoot: resolve(config.dataDir, 'worker', 'lighting-consultant'),
      python: new ProcessPythonRunner(),
      providers: new HttpLightingProviderGateway(fetch, { allowPrivateNetwork: config.allowPrivateNetwork }),
    }),
    createPdfHtmlSlidesAdapter({
      skillRoot: resolve(process.cwd(), 'skills', 'pdf-to-html-slides-v3'),
      workRoot: resolve(config.dataDir, 'worker', 'pdf-to-html-slides-v3'),
      python: new ProcessPythonRunner(),
    }),
    createCadDetailAdapter({
      skillRoot: resolve(process.cwd(), 'skills', 'cad-detail-to-rhino-gh'),
      workRoot: resolve(config.dataDir, 'worker', 'cad-detail-to-rhino-gh'),
      python: new ProcessPythonRunner(),
    }),
  ] as const
}
