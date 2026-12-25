import { readdirSync, readFileSync } from 'node:fs'
import type { SkillManifest } from '../src/registry/types.ts'

const directory = new URL('../src/registry/manifests/', import.meta.url)
export const builtInManifests = readdirSync(directory)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(new URL(name, directory), 'utf8')) as SkillManifest)

const manifests = builtInManifests

/** 服务端只信任本地发布清单中的执行权限，不接受浏览器伪造 Demo 开关。 */
export function getServerManifest(skillIdOrVersion: string | undefined) {
  if (!skillIdOrVersion) return undefined
  return manifests.find((manifest) => manifest.name === skillIdOrVersion || `${manifest.name}@${manifest.version}` === skillIdOrVersion)
}
