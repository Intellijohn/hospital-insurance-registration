import crypto from 'node:crypto'

/*
 * Aadhaar numbers are encrypted with a keyring so the key can be rotated without losing old values:
 *
 *   AADHAAR_ENCRYPTION_KEY_ID          id of the active key (default "k1"); new values are encrypted with it
 *   AADHAAR_ENCRYPTION_KEY             the active key's secret
 *   AADHAAR_PREVIOUS_ENCRYPTION_KEYS   retired keys still used for decrypting, "id:secret,id:secret"
 *
 * Stored formats:
 *   v2:<keyId>:<iv>:<tag>:<ciphertext>   AES-256-GCM, current (hex parts)
 *   <iv>:<ciphertext>                    AES-256-CBC, legacy (before key ids); tried against every key
 *
 * Rotate: make the new key active, move the old one into AADHAAR_PREVIOUS_ENCRYPTION_KEYS, restart, then run
 * `npm run aadhaar:rotate` to re-encrypt stored values with the active key. Never drop a previous key while
 * any value still uses it.
 */

const CURRENT_PREFIX = 'v2'
const KEY_ID_PATTERN = /^[A-Za-z0-9_-]{1,32}$/
// The exact shape of an encrypted 12-digit number in each stored format.
const CURRENT_FORMAT = /^v2:[A-Za-z0-9_-]{1,32}:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]{24}$/i
const LEGACY_FORMAT = /^[0-9a-f]{32}:[0-9a-f]{32}$/i

interface Keyring {
  activeId: string
  keys: Map<string, Buffer>
}

let keyring: Keyring | null = null

function deriveKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret).digest()
}

function loadKeyring(): Keyring {
  if (keyring) return keyring
  const activeSecret = process.env.AADHAAR_ENCRYPTION_KEY || process.env.ENCRYPTION_KEY
  // No built-in fallback: a key everyone can read from the source would make the encryption pointless.
  if (!activeSecret) throw new Error('AADHAAR_ENCRYPTION_KEY is not set')
  const activeId = process.env.AADHAAR_ENCRYPTION_KEY_ID || 'k1'
  if (!KEY_ID_PATTERN.test(activeId)) throw new Error('AADHAAR_ENCRYPTION_KEY_ID must be 1-32 letters, digits, _ or -')

  const keys = new Map<string, Buffer>([[activeId, deriveKey(activeSecret)]])
  for (const entry of (process.env.AADHAAR_PREVIOUS_ENCRYPTION_KEYS ?? '').split(',')) {
    if (!entry.trim()) continue
    const separator = entry.indexOf(':')
    const id = entry.slice(0, separator).trim()
    const secret = entry.slice(separator + 1).trim()
    if (separator < 1 || !secret || !KEY_ID_PATTERN.test(id)) {
      throw new Error('AADHAAR_PREVIOUS_ENCRYPTION_KEYS entries must look like "id:secret"')
    }
    if (keys.has(id)) throw new Error(`Aadhaar encryption key id "${id}" is configured twice`)
    keys.set(id, deriveKey(secret))
  }

  keyring = { activeId, keys }
  return keyring
}

/** Throws at startup when the keyring is missing or malformed, instead of on a patient's submission. */
export function assertEncryptionConfigured(): void {
  loadKeyring()
}

export function activeKeyId(): string {
  return loadKeyring().activeId
}

export function validateAadhaarNumber(aadhaar: string): void {
  const aadhaarRegex = /^[0-9]{12}$/
  if (!aadhaar || !aadhaarRegex.test(aadhaar)) {
    throw new Error('Aadhaar number must contain exactly 12 digits.')
  }
}

export function encryptAadhaar(aadhaarNumber: string): string {
  validateAadhaarNumber(aadhaarNumber)
  const { activeId, keys } = loadKeyring()
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', keys.get(activeId)!, iv)
  const encrypted = Buffer.concat([cipher.update(aadhaarNumber, 'utf8'), cipher.final()])
  return [CURRENT_PREFIX, activeId, iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join(':')
}

/** Whether a stored value is one of our encrypted ones, rather than text a card reader or a patient put there. */
export function isEncryptedAadhaar(value: string): boolean {
  return CURRENT_FORMAT.test(value) || LEGACY_FORMAT.test(value)
}

/** The id of the key a stored value was encrypted with, or null for legacy values that don't record one. */
export function encryptedKeyId(encryptedAadhaar: string): string | null {
  const parts = encryptedAadhaar.split(':')
  return parts[0] === CURRENT_PREFIX && parts.length === 5 ? (parts[1] ?? null) : null
}

/** Decrypts or throws; for code that must not silently pass ciphertext along (e.g. key rotation). */
export function decryptAadhaarStrict(encryptedAadhaar: string): string {
  const { keys } = loadKeyring()
  const parts = encryptedAadhaar.split(':')

  if (parts[0] === CURRENT_PREFIX) {
    const [, keyId = '', ivHex = '', tagHex = '', dataHex = ''] = parts
    const key = keys.get(keyId)
    if (parts.length !== 5 || !key) throw new Error(`No Aadhaar decryption key configured for id "${keyId}"`)
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'))
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
    const plain = Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8')
    validateAadhaarNumber(plain)
    return plain
  }

  // Legacy AES-256-CBC: the value doesn't say which key encrypted it, so try each one. A wrong key either
  // fails the padding check or yields bytes that aren't 12 digits.
  const [ivHex = '', ...rest] = parts
  const iv = Buffer.from(ivHex, 'hex')
  if (iv.length !== 16 || rest.length === 0) throw new Error('Not an encrypted Aadhaar value')
  for (const key of keys.values()) {
    try {
      const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv)
      const plain = decipher.update(rest.join(':'), 'hex', 'utf8') + decipher.final('utf8')
      if (/^[0-9]{12}$/.test(plain)) return plain
    } catch {
      // wrong key; try the next one
    }
  }
  throw new Error('No configured key decrypts this legacy Aadhaar value')
}

export function decryptAadhaar(encryptedAadhaar: string): string {
  try {
    return decryptAadhaarStrict(encryptedAadhaar)
  } catch {
    return encryptedAadhaar
  }
}

export function maskAadhaar(aadhaarNumber: string): string {
  if (!aadhaarNumber) return ''
  // If input is an encrypted string, try decrypting first
  const plainAadhaar = aadhaarNumber.includes(':') ? decryptAadhaar(aadhaarNumber) : aadhaarNumber
  if (plainAadhaar.length >= 4) {
    const lastFour = plainAadhaar.slice(-4)
    return 'XXXXXXXX' + lastFour
  }
  return plainAadhaar
}
