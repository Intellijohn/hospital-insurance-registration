/*
 * Re-encrypts every stored Aadhaar number with the active key (AADHAAR_ENCRYPTION_KEY_ID), after a rotation.
 *
 *   npm run aadhaar:rotate              dry run: decrypts and re-encrypts in memory, writes nothing
 *   npm run aadhaar:rotate -- --apply   writes the re-encrypted values in one transaction
 *   (in the API container:  node dist/scripts/rotateAadhaarKey.js [--apply])
 *
 * Covers amala.intake.aadhaarNumber and the fields.aadhaarNumber entry in amala.intake_documents.extractedFields.
 * Old values are read with any configured key (active or AADHAAR_PREVIOUS_ENCRYPTION_KEYS), so the old key must
 * stay configured until this has been applied. If any value can't be decrypted, nothing is written. Each row is
 * only updated if it still holds the value that was read, and every new value is decrypted again and compared
 * before the transaction commits. Decrypted numbers are never printed.
 */
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '../prismaClient.js'
import { activeKeyId, decryptAadhaarStrict, encryptAadhaar, encryptedKeyId } from '../lib/encryption.js'

const AADHAAR_FIELD = 'fields.aadhaarNumber'

interface Field {
  labelKey: string
  value: string
}

interface Stats {
  total: number
  current: number
  toRotate: number
  notEncrypted: number
  failed: number
  bySourceKey: Record<string, number>
}

const newStats = (): Stats => ({ total: 0, current: 0, toRotate: 0, notEncrypted: 0, failed: 0, bySourceKey: {} })
const fingerprint = (plain: string) => createHash('sha256').update(plain).digest('hex')

function isEncrypted(value: string): boolean {
  return value.includes(':')
}

/** Re-encrypts one stored value, or returns null when it's already on the active key or isn't encrypted. */
function rotateValue(value: string, stats: Stats, where: string): { next: string; check: string } | null {
  stats.total++
  if (!isEncrypted(value)) {
    stats.notEncrypted++
    return null
  }
  const source = encryptedKeyId(value) ?? 'legacy (no key id)'
  if (source === activeKeyId()) {
    stats.current++
    return null
  }
  try {
    const plain = decryptAadhaarStrict(value)
    const next = encryptAadhaar(plain)
    if (decryptAadhaarStrict(next) !== plain) throw new Error('re-encrypted value does not decrypt back')
    stats.toRotate++
    stats.bySourceKey[source] = (stats.bySourceKey[source] ?? 0) + 1
    return { next, check: fingerprint(plain) }
  } catch (error) {
    stats.failed++
    console.error(`  cannot rotate ${where}: ${(error as Error).message}`)
    return null
  }
}

function fieldsOf(json: Prisma.JsonValue | null): Field[] | null {
  return Array.isArray(json) ? (json as unknown as Field[]) : null
}

async function main() {
  const apply = process.argv.includes('--apply')
  const active = activeKeyId()
  console.log(`Active Aadhaar key: ${active}${apply ? '' : '  (dry run, nothing will be written)'}`)

  const intakeStats = newStats()
  const intakeUpdates: { id: string; from: string; to: string; check: string }[] = []
  for (const row of await prisma.amala.findMany({ where: { aadhaarNumber: { not: null } }, select: { id: true, aadhaarNumber: true } })) {
    const rotated = rotateValue(row.aadhaarNumber!, intakeStats, `amala.intake ${row.id}`)
    if (rotated) intakeUpdates.push({ id: row.id, from: row.aadhaarNumber!, to: rotated.next, check: rotated.check })
  }

  const docStats = newStats()
  const docUpdates: { id: string; from: Prisma.JsonValue; to: Field[]; check: string }[] = []
  for (const row of await prisma.document.findMany({ where: { documentType: 'aadhaar' }, select: { id: true, extractedFields: true } })) {
    const fields = fieldsOf(row.extractedFields)
    const index = fields?.findIndex((field) => field.labelKey === AADHAAR_FIELD) ?? -1
    if (!fields || index < 0) continue
    const rotated = rotateValue(fields[index]!.value, docStats, `amala.intake_documents ${row.id}`)
    if (!rotated) continue
    const to = fields.map((field, i) => (i === index ? { ...field, value: rotated.next } : field))
    docUpdates.push({ id: row.id, from: row.extractedFields, to, check: rotated.check })
  }

  const report = (name: string, s: Stats) =>
    console.log(
      `${name}: ${s.total} values | already on ${active}: ${s.current} | to re-encrypt: ${s.toRotate}` +
        ` ${JSON.stringify(s.bySourceKey)} | not encrypted (left as is): ${s.notEncrypted} | cannot decrypt: ${s.failed}`,
    )
  report('amala.intake.aadhaarNumber          ', intakeStats)
  report('amala.intake_documents.extractedFields', docStats)

  if (intakeStats.failed + docStats.failed > 0) {
    console.error('Some values could not be decrypted with any configured key. Nothing was written.')
    process.exitCode = 1
    return
  }
  if (intakeUpdates.length + docUpdates.length === 0) {
    console.log('Nothing to re-encrypt.')
    return
  }
  if (!apply) {
    console.log('Dry run OK. Run again with --apply to write the re-encrypted values.')
    return
  }

  await prisma.$transaction(
    async (tx) => {
      for (const update of intakeUpdates) {
        // Only if the row still holds the value we read; otherwise roll everything back.
        const { count } = await tx.amala.updateMany({ where: { id: update.id, aadhaarNumber: update.from }, data: { aadhaarNumber: update.to } })
        if (count !== 1) throw new Error(`amala.intake ${update.id} changed while rotating; rolled back`)
      }
      for (const update of docUpdates) {
        const { count } = await tx.document.updateMany({
          where: { id: update.id, extractedFields: { equals: update.from as Prisma.InputJsonValue } },
          data: { extractedFields: update.to as unknown as Prisma.InputJsonValue },
        })
        if (count !== 1) throw new Error(`amala.intake_documents ${update.id} changed while rotating; rolled back`)
      }

      // Read back inside the transaction: every new value must use the active key and hold the same number.
      for (const update of intakeUpdates) {
        const row = await tx.amala.findUniqueOrThrow({ where: { id: update.id }, select: { aadhaarNumber: true } })
        if (encryptedKeyId(row.aadhaarNumber!) !== active || fingerprint(decryptAadhaarStrict(row.aadhaarNumber!)) !== update.check) {
          throw new Error(`verification failed for amala.intake ${update.id}; rolled back`)
        }
      }
      for (const update of docUpdates) {
        const row = await tx.document.findUniqueOrThrow({ where: { id: update.id }, select: { extractedFields: true } })
        const value = fieldsOf(row.extractedFields)?.find((field) => field.labelKey === AADHAAR_FIELD)?.value ?? ''
        if (encryptedKeyId(value) !== active || fingerprint(decryptAadhaarStrict(value)) !== update.check) {
          throw new Error(`verification failed for amala.intake_documents ${update.id}; rolled back`)
        }
      }
    },
    { timeout: 120_000 },
  )

  console.log(`Re-encrypted ${intakeUpdates.length + docUpdates.length} values with key ${active}, verified and committed.`)
  console.log('Keep the previous key in AADHAAR_PREVIOUS_ENCRYPTION_KEYS (and its backup) until you are sure nothing else needs it.')
}

main()
  .catch((error) => {
    console.error(`Rotation failed, nothing was changed: ${(error as Error).message}`)
    process.exitCode = 1
  })
  .finally(() => prisma.$disconnect())
