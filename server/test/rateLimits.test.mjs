import assert from 'node:assert/strict'
import { once } from 'node:events'
import test from 'node:test'

process.env.DATABASE_URL = 'postgresql://localhost:1/unused'
process.env.AADHAAR_ENCRYPTION_KEY = 'test-only'
// Prisma loads server/.env but keeps values already set, so blank out every real service.
for (const name of [
  'MEDISEP_ELIGIBILITY_SERVICE_URL', 'MEDISEP_ELIGIBILITY_SERVICE_TOKEN',
  'AZURE_DI_ENDPOINT', 'AZURE_DI_KEY', 'AZURE_STORAGE_CONNECTION_STRING', 'AZURE_STORAGE_CONTAINER',
]) process.env[name] = ''
const SECRET = process.env.PROXY_SECRET = 'proxy-test'.repeat(4)
const { app } = await import('../dist/index.js')
const { prisma } = await import('../dist/prismaClient.js')
const { default: worker } = await import('../../worker/index.js')

const rows = new Map()
Object.assign(prisma.session, {
  create({ data }) {
    const row = { ...data, createdAt: new Date(), documents: [], bedPreferences: [], submissionStatus: 'idle' }
    rows.set(row.id, row)
    return row
  },
  findFirst: ({ where }) => {
    const row = rows.get(where.id)
    return row?.draftTokenHash === where.draftTokenHash ? row : null
  },
  findUnique: ({ where }) => rows.get(where.id) ?? null,
})
prisma.$transaction = (op) => op(prisma)

const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
test.after(() => server.close())
const base = 'http://127.0.0.1:' + server.address().port

function request(path, { cookie = '', method = 'POST', body, headers } = {}) {
  return fetch(base + path, {
    method,
    headers: { cookie, 'X-Intake-Request': '1', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}
const via = (ip, secret = SECRET) => ({ 'X-Intake-Client-IP': ip, 'X-Intake-Proxy-Secret': secret })
const start = (headers) => request('/api/sessions', { body: { language: 'en' }, headers })
async function register(headers) {
  const response = await start(headers)
  assert.equal(response.status, 201)
  return { cookie: response.headers.get('set-cookie').split(';')[0], id: (await response.json()).sessionId }
}
const check = ({ id, cookie }, headers) =>
  request(`/api/sessions/${id}/eligibility`, { cookie, body: { medisepId: 'TEST1234' }, headers })
async function statuses(count, send) {
  const seen = []
  for (let i = 0; i < count; i++) seen.push((await send(i)).status)
  return seen
}

test('patients on the same Wi-Fi do not use up each other\'s limits', async () => {
  const wifi = via('203.0.113.10')
  const first = await register(wifi)
  assert.deepEqual(await statuses(6, () => check(first, wifi)), [200, 200, 200, 200, 200, 429])
  for (let i = 0; i < 30; i++) {
    assert.equal((await check(await register(wifi), wifi)).status, 200)
  }
})

test('one address still has a ceiling, and other addresses are unaffected', async () => {
  const seen = await statuses(121, () => start(via('203.0.113.20')))
  assert.ok(seen.slice(0, 120).every((status) => status === 201))
  assert.equal(seen[120], 429)
  assert.equal((await start(via('203.0.113.21'))).status, 201)
})

test('a direct caller cannot choose its address', async () => {
  const seen = await statuses(121, (i) => start({
    ...via('198.51.100.' + i, i % 2 ? 'wrong' : ''),
    // The nearest proxy appends the real address after whatever the caller sent.
    'X-Forwarded-For': `198.51.100.${i}, 192.0.2.7`,
  }))
  assert.equal(seen[120], 429)
})

test('OCR rejects made-up cookies before reading the photo, and limits each registration', async () => {
  const wifi = via('203.0.113.30')
  const forged = `__Host-intake=session-${'a'.repeat(32)}.${'b'.repeat(64)}`
  const body = { image: 'x'.repeat(13_000_000) }
  assert.equal((await request('/api/ocr', { cookie: forged, body, headers: wifi })).status, 401)
  const draft = await register(wifi)
  const seen = await statuses(16, () => request('/api/ocr', { cookie: draft.cookie, body: {}, headers: wifi }))
  assert.ok(seen.slice(0, 15).every((status) => status === 400))
  assert.equal(seen[15], 429)
})

test('the Worker reports the visitor and drops forged headers', async (t) => {
  let sent
  t.mock.method(globalThis, 'fetch', async (_url, init) => { sent = init.headers; return new Response() })
  const visit = (env) => worker.fetch(new Request('https://example.test/api/health', {
    headers: { ...via('9.9.9.9', 'forged'), 'X-Forwarded-For': '9.9.9.9', 'CF-Connecting-IP': '203.0.113.40' },
  }), env)
  await visit({ PROXY_SECRET: SECRET })
  assert.equal(sent.get('X-Intake-Client-IP'), '203.0.113.40')
  assert.equal(sent.get('X-Intake-Proxy-Secret'), SECRET)
  assert.equal(sent.get('X-Forwarded-For'), null)
  await visit({})
  assert.equal(sent.get('X-Intake-Client-IP'), null)
  assert.equal(sent.get('X-Intake-Proxy-Secret'), null)
})
