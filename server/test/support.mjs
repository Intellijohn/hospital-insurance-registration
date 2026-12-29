// The real API with a database in memory and a local stand-in for Azure storage. Nothing real is contacted.
import assert from 'node:assert/strict'
import { once } from 'node:events'
import http from 'node:http'

process.env.DATABASE_URL = 'postgresql://localhost:1/unused'
process.env.AADHAAR_ENCRYPTION_KEY = 'test-only'
process.env.AADHAAR_ENCRYPTION_KEY_ID = 'k1'
process.env.AADHAAR_PREVIOUS_ENCRYPTION_KEYS = ''
process.env.STAFF_API_KEY = 'test-only'.repeat(5)
const SECRET = process.env.PROXY_SECRET = 'proxy-test'.repeat(4)
for (const name of [
  'MEDISEP_ELIGIBILITY_SERVICE_URL', 'MEDISEP_ELIGIBILITY_SERVICE_TOKEN', 'AZURE_DI_ENDPOINT', 'AZURE_DI_KEY',
]) process.env[name] = ''

/** `refuse(method, path)` returning true makes storage answer 403. `delayMs` slows every answer down. */
export const storage = { files: new Map(), refuse: () => false, delayMs: 0 }
const blobs = http.createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (storage.delayMs) await new Promise((resolve) => setTimeout(resolve, storage.delayMs))
  const path = decodeURIComponent(req.url.split('?')[0]).replace('/fake/box/', '')
  const fail = (status, code) => res.writeHead(status, { 'x-ms-error-code': code }).end()
  if (storage.refuse(req.method, path)) return fail(403, 'AuthorizationFailure')
  if (req.method === 'PUT') {
    storage.files.set(path, Buffer.concat(chunks))
    return res.writeHead(201, { etag: '"1"' }).end()
  }
  const file = storage.files.get(path)
  if (!file) return fail(404, 'BlobNotFound')
  if (req.method === 'DELETE') {
    storage.files.delete(path)
    return res.writeHead(202).end()
  }
  const headers = { etag: '"1"', 'content-length': file.length, 'accept-ranges': 'bytes' }
  res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : file)
}).listen(0, '127.0.0.1')
await once(blobs, 'listening')
process.env.AZURE_STORAGE_CONNECTION_STRING =
  `DefaultEndpointsProtocol=http;AccountName=fake;AccountKey=ZmFrZQ==;BlobEndpoint=http://127.0.0.1:${blobs.address().port}/fake;`
process.env.AZURE_STORAGE_CONTAINER = 'box'

const { app } = await import('../dist/index.js')
export const { prisma } = await import('../dist/prismaClient.js')

export const rows = new Map()
export const records = new Map()
const find = ({ where }) => {
  const row = rows.get(where.id)
  if (!row || (where.draftTokenHash && where.draftTokenHash !== row.draftTokenHash)) return null
  return where.submissionStatus?.not === row.submissionStatus ? null : row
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
  update: ({ where, data }) => Object.assign(find({ where }), data),
})
const documentOf = ({ sessionId, documentType }) =>
  rows.get(sessionId).documents.find((doc) => doc.documentType === documentType) ?? null
Object.assign(prisma.document, {
  findUnique: ({ where }) => documentOf(where.sessionId_documentType),
  upsert({ create, update }) {
    const doc = documentOf(create)
    if (doc) Object.assign(doc, update)
    else rows.get(create.sessionId).documents.push({ id: `${create.sessionId}/${create.documentType}`, ...create })
  },
  update({ where, data }) {
    const [sessionId, documentType] = where.id.split('/')
    return Object.assign(documentOf({ sessionId, documentType }), data)
  },
})
prisma.amala.upsert = ({ where, create }) => records.set(where.sessionId, create)
prisma.$transaction = (op) => (typeof op === 'function' ? op(prisma) : Promise.all(op))

const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
export const port = server.address().port
export function close() {
  for (const each of [server, blobs]) {
    each.close()
    each.closeAllConnections()
  }
}

export const via = (ip) => ({ 'X-Intake-Client-IP': ip, 'X-Intake-Proxy-Secret': SECRET, 'X-Intake-Request': '1' })
export const send = (path, method, { cookie = '', body, ip = '203.0.113.1', type = 'application/json', headers } = {}) =>
  fetch(`http://127.0.0.1:${port}/api${path}`, { method, headers: { cookie, 'Content-Type': type, ...via(ip), ...headers }, body })
export async function register(ip) {
  const response = await send('/sessions', 'POST', { body: '{"language":"en"}', ip })
  assert.equal(response.status, 201)
  const { sessionId } = await response.json()
  return { cookie: response.headers.get('set-cookie').split(';')[0], id: sessionId, path: '/sessions/' + sessionId }
}
export const saveDocument = (draft, type, fields) => send(`${draft.path}/documents/${type}`, 'PUT', {
  cookie: draft.cookie,
  body: JSON.stringify({
    status: 'accepted',
    extractedFields: Object.entries(fields).map(([key, value]) => ({ labelKey: 'fields.' + key, value })),
  }),
})
export const uploadPdf = (draft, type, pdf, ip) =>
  send(`${draft.path}/documents/${type}/pdf`, 'PUT', { cookie: draft.cookie, body: pdf, type: 'application/pdf', ip })
