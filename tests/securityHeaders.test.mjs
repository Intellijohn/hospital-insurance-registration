import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const cloudflare = read('public/_headers')
const policy = cloudflare.match(/^ {2}Content-Security-Policy: (.+)$/m)?.[1]

test('Cloudflare and Caddy enforce the same content policy', () => {
  assert.ok(policy)
  assert.equal(read('Caddyfile').match(/Content-Security-Policy "(.+)"/)?.[1], policy)
  // Cloudflare ignores longer lines.
  assert.ok(cloudflare.split('\n').every((line) => line.length <= 2000))
})

// A library update changes these addresses. If the policy still had the old ones, scanning would break only when live.
test('the content policy allows the exact library versions the app loads', () => {
  const tesseract = JSON.parse(read('node_modules/tesseract.js/package.json'))
  const core = tesseract.dependencies['tesseract.js-core'].slice(1)
  const openCv = read('src/services/ocr/cardCrop.ts').match(/OPENCV_URL = '(.+)'/)[1]
  for (const url of [
    openCv,
    `https://cdn.jsdelivr.net/npm/tesseract.js@v${tesseract.version}/dist/worker.min.js`,
    `https://cdn.jsdelivr.net/npm/tesseract.js-core@v${core}/`,
  ]) assert.ok(policy.includes(url + ' ') || policy.includes(url + ';'), url)
})
