import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'

// Exercise the actual HTTP routes without loading .env or contacting a shared database.
process.env.DATABASE_URL = 'postgresql://localhost:1/unused'
process.env.AADHAAR_ENCRYPTION_KEY = 'test-only'
process.env.STAFF_API_KEY = 'test-only'.repeat(5)
const { app } = await import('../dist/index.js')
const { prisma } = await import('../dist/prismaClient.js')

test('draft ownership, recovery, renewal, rotation, timeout and submission', async (t) => {
  const rows = new Map()
  function find({ where }) {
    const row = rows.get(where.id)
    if (!row || (where.draftTokenHash && where.draftTokenHash !== row.draftTokenHash)) return null
    if (where.draftExpiresAt && !(row.draftExpiresAt > where.draftExpiresAt.gt)) return null
    if (where.submissionStatus?.not === row.submissionStatus) return null
    return row
  }
  Object.assign(prisma.session, {
    create({ data }) {
      const row = { ...data, createdAt: new Date(), documents: [], bedPreferences: [], submissionStatus: 'idle' }
      rows.set(row.id, row)
      return row
    },
    findFirst: find,
    findUnique: find,
    findUniqueOrThrow: find,
    update({ where, data }) { return Object.assign(find({ where }), data) },
    updateMany({ where, data }) {
      const row = find({ where })
      if (row) Object.assign(row, data)
      return { count: row ? 1 : 0 }
    },
  })
  prisma.$transaction = (op) => typeof op === 'function' ? op(prisma) : Promise.all(op)
  prisma.amala.upsert = async () => ({})
  prisma.document.findUnique = ({ where }) => rows.get(where.sessionId_documentType.sessionId).documents[0]
  prisma.document.upsert = ({ create, update }) => {
    const docs = rows.get(create.sessionId).documents
    if (docs.length) Object.assign(docs[0], update)
    else docs.push(create)
  }

  const server = app.listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port + '/api'
  function request(path, cookie = '', method = 'POST', body, extra = {}) {
    return fetch(base + path, {
      method,
      headers: { cookie, 'X-Intake-Request': '1', 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify(body),
    })
  }
  async function create(cookie) {
    const response = await request('/sessions', cookie, 'POST', { language: 'en' })
    assert.equal(response.status, 201)
    const header = response.headers.get('set-cookie')
    for (const flag of ['__Host-intake=', 'Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=900']) {
      assert.ok(header.includes(flag))
    }
    const draft = await response.json()
    assert.ok(!('draftTokenHash' in draft))
    return { cookie: header.split(';')[0], id: draft.sessionId, path: '/sessions/' + draft.sessionId }
  }

  assert.equal(await (await request('/draft')).json(), null)
  assert.equal((await request('/draft', '', 'POST', undefined, { 'X-Intake-Request': '' })).status, 403)
  const a = await create()
  const b = await create()
  const wrongSecret = a.cookie.split('.')[0] + '.' + b.cookie.split('.')[1]
  assert.equal((await request(a.path, wrongSecret, 'GET')).status, 401)
  assert.equal((await request('/draft', wrongSecret)).status, 401)
  assert.equal((await request('/sessions', a.cookie, 'POST', { sessionId: a.id, language: 'en' })).status, 400)
  for (const path of ['', '/documents/aadhaar/pdf', '/bed-preferences', '/eligibility', '/submit']) {
    assert.equal((await request(a.path + path, b.cookie)).status, 401)
  }
  assert.equal((await request(a.path, '', 'GET')).status, 401)
  assert.equal((await request('/ocr', b.cookie, 'POST', { sessionId: a.id, image: 'x'.repeat(100) })).status, 401)
  assert.equal((await request(a.path, a.cookie, 'PATCH', { contactPhone: 'test-phone' })).status, 200)
  const row = rows.get(a.id)
  const putNumber = (value) => request(a.path + '/documents/aadhaar', a.cookie, 'PUT', {
    status: 'accepted', extractedFields: [{ labelKey: 'fields.aadhaarNumber', value }],
  })
  assert.equal((await putNumber('000000001234')).status, 200)
  const stored = row.documents[0].extractedFields[0].value
  const response = await request('/draft', a.cookie)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const draft = await response.json()
  assert.equal(draft.contactPhone, 'test-phone')
  const mask = draft.documents.aadhaar.extractedFields[0].value
  assert.equal(mask, 'XXXXXXXX1234')
  assert.equal((await putNumber(mask)).status, 200)
  assert.equal(row.documents[0].extractedFields[0].value, stored)

  row.draftExpiresAt = new Date(Date.now() + 10_000)
  assert.equal((await request(a.path + '/activity', a.cookie)).status, 200)
  assert.ok(row.draftExpiresAt.getTime() > Date.now() + 899_000)
  row.draftExpiresAt = new Date(Date.now() - 1)
  assert.equal((await request(a.path + '/activity', a.cookie)).status, 401)
  assert.equal((await request('/draft', a.cookie)).status, 401)

  const c = await create(b.cookie)
  assert.equal((await request('/draft', b.cookie)).status, 401)
  assert.equal((await request(c.path, c.cookie, 'DELETE')).status, 200)
  assert.equal((await request('/draft', c.cookie)).status, 401)

  const d = await create()
  Object.assign(rows.get(d.id), {
    bedPreferencesConfirmed: true,
    eligibility: { medisepId: 'TEST1234' },
    documents: [
      { documentType: 'aadhaar', status: 'accepted' },
      { documentType: 'insuranceCard', status: 'accepted', extractedFields: [{ labelKey: 'fields.medisepId', value: 'TEST1234' }] },
    ],
  })
  const submitted = await request(d.path + '/submit', d.cookie)
  assert.equal(submitted.status, 200)
  assert.match(submitted.headers.get('set-cookie'), /__Host-intake=;/)
  assert.equal((await request('/draft', d.cookie)).status, 401)
})
