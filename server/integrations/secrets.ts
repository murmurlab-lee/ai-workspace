import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export class ProviderSecretBox {
  private readonly key: Buffer

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true })
    const keyPath = resolve(dataDir, 'provider-secret.key')
    if (!existsSync(keyPath)) {
      try { writeFileSync(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 }) } catch (reason) {
        if ((reason as NodeJS.ErrnoException).code !== 'EEXIST') throw reason
      }
    }
    this.key = readFileSync(keyPath)
    if (this.key.byteLength !== 32) throw new Error('Provider 密钥文件无效，请检查数据目录中的 provider-secret.key。')
  }

  encrypt(value: string) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.')
  }

  decrypt(payload: string) {
    const [version, ivValue, tagValue, encryptedValue, ...rest] = payload.split('.')
    if (version !== 'v1' || !ivValue || !tagValue || !encryptedValue || rest.length) throw new Error('Provider 密钥密文格式无效。')
    const decipher = createDecipheriv('aes-256-gcm', this.key, Buffer.from(ivValue, 'base64'))
    decipher.setAuthTag(Buffer.from(tagValue, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(encryptedValue, 'base64')), decipher.final()]).toString('utf8')
  }
}
