import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { HttpError } from '../http.ts'

const derive = promisify(scrypt)
const KEY_LENGTH = 64

export function validatePassword(value: unknown) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
    throw new HttpError(400, '密码需为 8–128 个字符。')
  }
  return value
}

export async function hashPassword(password: string) {
  validatePassword(password)
  const salt = randomBytes(16)
  const derived = await derive(password, salt, KEY_LENGTH) as Buffer
  return `scrypt$16384$8$1$${salt.toString('base64url')}$${derived.toString('base64url')}`
}

export async function verifyPassword(password: string, encoded: string) {
  const parts = encoded.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false
  const [, n, r, p, salt, expected] = parts
  if (n !== '16384' || r !== '8' || p !== '1') return false
  try {
    const expectedBytes = Buffer.from(expected, 'base64url')
    const derived = await derive(password, Buffer.from(salt, 'base64url'), expectedBytes.length) as Buffer
    return derived.length === expectedBytes.length && timingSafeEqual(derived, expectedBytes)
  } catch {
    return false
  }
}
