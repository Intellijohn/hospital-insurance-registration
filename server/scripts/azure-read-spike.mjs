// Spike: runs fictional synthetic cards (validation split only) through Azure Document Intelligence "prebuilt-read"
// and checks whether each ground-truth field appears in the OCR text. Prints aggregate numbers, never the key.
//
// Usage (from server/):  node scripts/azure-read-spike.mjs [perGroup=10]
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const dataset = resolve(here, '../../ocr-service/dataset/synthetic_v1')
const perGroup = Number(process.argv[2] ?? 10)

for (const line of readFileSync(resolve(here, '../.env'), 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"]*)"?\s*$/)
  if (m && !(m[1] in process.env)) process.env[m[1]] = m[2]
}
const endpoint = process.env.AZURE_DI_ENDPOINT?.replace(/\/+$/, '')
const key = process.env.AZURE_DI_KEY
if (!endpoint || !key) throw new Error('AZURE_DI_ENDPOINT / AZURE_DI_KEY missing in server/.env')

const annotations = readFileSync(resolve(dataset, 'annotations.jsonl'), 'utf8')
  .split('\n').filter(Boolean).map((l) => JSON.parse(l))
  .filter((a) => a.split === 'val')

// Pick `perGroup` cards per script/category (en Aadhaar, ml Aadhaar, MEDISEP), spread over degradations.
const groups = new Map()
for (const a of annotations) {
  const g = a.document_category === 'aadhaar' ? `aadhaar-${a.script}` : a.document_category
  if (!groups.has(g)) groups.set(g, [])
  groups.get(g).push(a)
}
const picked = []
for (const [, items] of groups) {
  const step = Math.max(1, Math.floor(items.length / perGroup))
  items.filter((_, i) => i % step === 0).slice(0, perGroup).forEach((a) => picked.push(a))
}

const norm = (s) => s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function read(path) {
  const base64Source = readFileSync(resolve(dataset, path)).toString('base64')
  const res = await fetch(`${endpoint}/documentintelligence/documentModels/prebuilt-read:analyze?api-version=2024-11-30`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ base64Source }),
  })
  if (res.status !== 202) throw new Error(`submit ${res.status}: ${(await res.text()).slice(0, 200)}`)
  const op = res.headers.get('operation-location')
  for (let i = 0; i < 40; i++) {
    await sleep(1000)
    const poll = await fetch(op, { headers: { 'Ocp-Apim-Subscription-Key': key } })
    const body = await poll.json()
    if (body.status === 'succeeded') return body.analyzeResult
    if (body.status === 'failed') throw new Error(`analyze failed: ${JSON.stringify(body.error)}`)
  }
  throw new Error('timeout')
}

const stats = {} // field -> {hit, total}
let pages = 0, confSum = 0, confN = 0, errors = 0
for (const a of picked) {
  let result
  try {
    result = await read(a.image_path)
  } catch (e) {
    errors++
    console.log(`ERROR ${a.sample_id}: ${e.message}`)
    await sleep(3500)
    continue
  }
  pages += result.pages.length
  for (const p of result.pages) for (const w of p.words ?? []) { confSum += w.confidence; confN++ }
  const text = norm(result.content)
  const digits = result.content.replace(/\D/g, '')
  for (const [field, value] of Object.entries(a.fields)) {
    if (!value) continue
    const hit = field === 'aadhaar_number' || field === 'medisep_id' || field === 'policy_number'
      ? digits.includes(String(value).replace(/\D/g, '')) || text.includes(norm(String(value)))
      : text.includes(norm(String(value)))
    const k = `${a.document_category}/${a.script}/${field}`
    stats[k] ??= { hit: 0, total: 0 }
    stats[k].total++
    if (hit) stats[k].hit++
  }
  await sleep(3500) // stay under the free tier's 20 calls/min
}

console.log(`\nimages sent: ${picked.length}, pages billed: ${pages}, errors: ${errors}, mean word confidence: ${(confSum / confN).toFixed(3)}`)
console.log('field present verbatim in OCR text (hit/total):')
for (const [k, s] of Object.entries(stats).sort()) console.log(`  ${k.padEnd(40)} ${s.hit}/${s.total}`)
