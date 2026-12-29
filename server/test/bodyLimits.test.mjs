import assert from 'node:assert/strict'
import { once } from 'node:events'
import net from 'node:net'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import express from 'express'
import { close, port, register, send, storage, uploadPdf, via } from './support.mjs'

const { BodyPool, limitedBody } = await import('../dist/lib/bodyLimits.js')
test.after(close)
const MB = 1024 * 1024
const pdf = (size) => Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(size - 5, 1)])

/** Starts a request that announces `size` bytes, sends `sent` of them, and then goes quiet. */
async function hang(toPort, path, headers, size, sent) {
  const socket = net.connect(toPort, '127.0.0.1')
  socket.on('error', () => {})
  const reply = new Promise((resolve) => {
    let text = ''
    socket.on('data', (data) => { text += data })
    socket.on('close', () => resolve(text))
  })
  const lines = Object.entries({ Host: 'x', 'Content-Length': size, ...headers }).map(([k, v]) => `${k}: ${v}\r\n`)
  socket.write(`PUT ${path} HTTP/1.1\r\n${lines.join('')}\r\n`)
  const piece = Buffer.alloc(MB, 65)
  for (let left = sent; left > 0 && !socket.destroyed; left -= MB) {
    if (!socket.write(piece.subarray(0, Math.min(left, MB)))) await Promise.race([once(socket, 'drain').catch(() => {}), reply])
  }
  return { socket, reply }
}

test('unfinished uploads from one address cannot take all the memory', async () => {
  const [bad, good] = ['203.0.113.50', '203.0.113.51']
  const attacker = await register(bad)
  const headers = { ...via(bad), Cookie: attacker.cookie, 'Content-Type': 'application/pdf' }
  const path = `/api${attacker.path}/documents/aadhaar/pdf`
  const held = []
  // 24 MB counts as 48 MB, so three fit under the 150 MB one address may use.
  for (let i = 0; i < 3; i++) held.push(await hang(port, path, headers, 25 * MB, 24 * MB))
  const refused = await (await hang(port, path, headers, 25 * MB, 24 * MB)).reply
  assert.match(refused, /^HTTP\/1\.1 503 [\s\S]*"server_busy"/)

  // Everyone else can still upload, including large files, and fill in the form.
  const patient = await register(good)
  assert.equal((await uploadPdf(patient, 'aadhaar', pdf(20 * MB), good)).status, 200)
  const details = { cookie: patient.cookie, body: '{"contactPhone":"test"}', ip: good }
  assert.equal((await send(patient.path, 'PATCH', details)).status, 200)

  // Memory is handed back once those uploads are gone.
  for (const { socket } of held) socket.destroy()
  await Promise.all(held.map(({ reply }) => reply))
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal((await uploadPdf(attacker, 'aadhaar', pdf(20 * MB), bad)).status, 200)
})

test('stalled and endlessly slow uploads are dropped, and steady ones are not', async (t) => {
  const pool = new BodyPool(MB, MB)
  const app = express()
  app.use(limitedBody({
    type: 'text/plain', parser: express.text({ limit: MB }), pool, copies: 1, idleMs: 150, maxMs: 600,
  }), (req, res) => res.send(String(req.body.length)))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const start = () => hang(server.address().port, '/', { 'Content-Type': 'text/plain', Connection: 'close' }, 1000, 10)
  const drip = ({ socket }, times, bytes) => {
    const timer = setInterval(() => (times-- > 0 ? socket.write(Buffer.alloc(bytes, 65)) : clearInterval(timer)), 50)
    socket.on('close', () => clearInterval(timer))
  }
  const [stalled, endless, steady] = await Promise.all([start(), start(), start()])
  drip(endless, 100, 1)
  drip(steady, 5, 198)
  const replies = await Promise.all([stalled.reply, endless.reply, steady.reply])
  assert.match(replies[0], /408 [\s\S]*"upload_stalled"/)
  assert.match(replies[1], /408 [\s\S]*"upload_too_slow"/)
  assert.match(replies[2], /200 OK[\s\S]*1000$/)
  // Refused uploads count until their connection is cut, about 2 seconds after the answer.
  assert.ok(!pool.take('anyone', MB))
  await new Promise((resolve) => setTimeout(resolve, 2300))
  assert.ok(pool.take('anyone', MB), 'all memory is handed back')
})

test('bodies are read only after the access check', async () => {
  const draft = await register()
  // Broken JSON answers 400 once it is parsed, so 401 shows it never was.
  assert.equal((await send(draft.path, 'PATCH', { body: '{' })).status, 401)
  assert.equal((await send('/amala', 'POST', { body: '{' })).status, 401)
  assert.equal((await send(draft.path, 'PATCH', { cookie: draft.cookie, body: '{' })).status, 400)
  const staff = { Authorization: `Bearer ${process.env.STAFF_API_KEY}` }
  assert.equal((await send('/amala', 'POST', { body: '{', headers: staff })).status, 400)
  assert.equal((await send('/sessions', 'POST', { body: JSON.stringify({ language: 'x'.repeat(20_000) }) })).status, 413)
  const packed = { cookie: draft.cookie, body: gzipSync('{}'), headers: { 'Content-Encoding': 'gzip' } }
  assert.equal((await send(draft.path, 'PATCH', packed)).status, 415)
})

test('a stored PDF downloads unchanged, and one over 25 MB is refused', async () => {
  const draft = await register()
  const file = pdf(3 * MB + 7)
  assert.equal((await uploadPdf(draft, 'aadhaar', file)).status, 200)
  const get = () => send(`${draft.path}/documents/aadhaar/pdf`, 'GET', { cookie: draft.cookie })
  const response = await get()
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  assert.equal(response.headers.get('content-length'), String(file.length))
  assert.ok(Buffer.from(await response.arrayBuffer()).equals(file))
  storage.files.clear()
  assert.equal((await get()).status, 404)
  assert.equal((await uploadPdf(draft, 'aadhaar', pdf(25 * MB + 1)).catch(() => ({ status: 413 }))).status, 413)
})
