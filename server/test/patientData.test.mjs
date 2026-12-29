import assert from 'node:assert/strict'
import test from 'node:test'
import { close, prisma, records, register, rows, saveDocument, send, storage, uploadPdf } from './support.mjs'

const { decryptAadhaarStrict, encryptAadhaar, isEncryptedAadhaar } = await import('../dist/lib/encryption.js')
const { amalaDataFromSession } = await import('../dist/lib/amalaFromSession.js')
const { describeError, HttpError } = await import('../dist/lib/errors.js')
test.after(close)

const numberOf = (draft) => rows.get(draft.id).documents[0].extractedFields[0].value
async function readyToSubmit(aadhaarNumber = '000000001234') {
  const draft = await register()
  await saveDocument(draft, 'aadhaar', { aadhaarNumber, aadhaarName: 'Testname Person' })
  await saveDocument(draft, 'insuranceCard', { medisepId: 'FAKEID123' })
  await uploadPdf(draft, 'aadhaar', '%PDF-test')
  Object.assign(rows.get(draft.id), { bedPreferencesConfirmed: true, eligibility: { medisepId: 'FAKEID123' } })
  return draft
}
const submit = (draft) => send(draft.path + '/submit', 'POST', { cookie: draft.cookie })

test('text with a colon is never taken for an encrypted Aadhaar number', async () => {
  const draft = await register()
  for (const typed of ['123412341234:', '1234 1234 1234', '1234-1234-1234', '1234:1234:1234']) {
    assert.equal((await saveDocument(draft, 'aadhaar', { aadhaarNumber: typed })).status, 200)
    assert.equal(decryptAadhaarStrict(numberOf(draft)), '123412341234', typed)
  }
  const real = encryptAadhaar('123412341234')
  for (const typed of ['not:real', 'v2:k1:00:00:00', real, `${'0'.repeat(32)}:${'0'.repeat(32)}`]) {
    await saveDocument(draft, 'aadhaar', { aadhaarNumber: typed })
    assert.ok(!numberOf(draft).includes(':'), typed)
  }
  // Values already in the database from before this check.
  const record = (value) =>
    amalaDataFromSession([{ documentType: 'aadhaar', extractedFields: [{ labelKey: 'fields.aadhaarNumber', value }] }]).aadhaarNumber
  assert.equal(record('not:real'), null)
  assert.equal(record('123412341234:'), null)
  assert.equal(record(real), real)
  const legacy = `${'0a'.repeat(16)}:${'0b'.repeat(16)}`
  assert.ok(isEncryptedAadhaar(legacy))
  assert.equal(record(legacy), legacy)
})

test('a submitted record holds the encrypted number, and submitting twice copies the PDFs once', async () => {
  const draft = await readyToSubmit()
  storage.delayMs = 50
  const answers = await Promise.all([submit(draft), submit(draft)])
  storage.delayMs = 0
  assert.deepEqual(answers.map((r) => r.status).sort(), [200, 409])
  assert.equal(decryptAadhaarStrict(records.get(draft.id).aadhaarNumber), '000000001234')
  assert.equal([...storage.files.keys()].filter((name) => name.startsWith('FAKEID123_Testname/')).length, 1)
})

test('storage failures are logged without the patient\'s details, and submitting can be retried', async (t) => {
  const draft = await readyToSubmit()
  const logged = []
  for (const level of ['error', 'warn', 'info', 'log']) t.mock.method(console, level, (...args) => logged.push(args.join(' ')))
  storage.refuse = (method, path) => method === 'PUT' && path.startsWith('FAKEID123')
  assert.equal((await submit(draft)).status, 500)
  storage.refuse = (method) => method === 'DELETE'
  assert.equal((await submit(draft)).status, 200)
  storage.refuse = () => false
  const text = logged.join('\n')
  assert.match(text, /POST \/api\/sessions\/session-\w+\/submit: RestError.*status=403/)
  assert.match(text, /couldn't remove pending PDF/)
  assert.doesNotMatch(text, /FAKEID123|Testname/)
})

test('error descriptions keep the cause and drop the content', () => {
  const secret = 'Asha 1234\n    at Asha 1234'
  const described = describeError(Object.assign(new TypeError(secret), { code: 'P2025', statusCode: 500, body: secret }))
  assert.match(described, /^TypeError code=P2025 status=500\n\s+at /)
  assert.doesNotMatch(described, /Asha/)
  assert.doesNotMatch(describeError(Object.assign(new Error('x'), { name: secret, code: secret })), /Asha/)
  assert.match(describeError(new HttpError(502, 'ocr_service_error')), /ocr_service_error/)
  assert.doesNotMatch(describeError(secret), /Asha/)
})

test('one bad stored value does not stop the encryption key change', async (t) => {
  const logged = []
  for (const level of ['error', 'log']) t.mock.method(console, level, (...args) => logged.push(args.join(' ')))
  prisma.amala.findMany = async () => [
    { id: 'bad', aadhaarNumber: 'not:real' }, { id: 'good', aadhaarNumber: encryptAadhaar('123412341234') },
  ]
  prisma.document.findMany = async () => []
  await import('../dist/scripts/rotateAadhaarKey.js')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.match(logged.join('\n'), /2 values \| already on k1: 1 .*left as is\): 1 \| cannot decrypt: 0/)
  assert.ok(!process.exitCode)
})
