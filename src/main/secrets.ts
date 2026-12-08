import { readFile, rm, writeFile } from 'node:fs/promises'
import { safeStorage } from 'electron'

export async function readSecret(file: string): Promise<string> {
  try {
    if (!safeStorage.isEncryptionAvailable()) return ''
    return safeStorage.decryptString(await readFile(file))
  } catch {
    return ''
  }
}

export async function writeSecret(file: string, key: string): Promise<void> {
  const trimmed = key.trim()
  if (!trimmed) {
    await rm(file, { force: true })
    return
  }
  if (trimmed.length > 500) throw new Error('API 密钥太长。')
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('这台电脑没有可用的系统密钥库，不能保存 API 密钥。')
  }
  await writeFile(file, safeStorage.encryptString(trimmed))
}
