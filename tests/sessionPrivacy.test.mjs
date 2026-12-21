import assert from 'node:assert/strict'
import test from 'node:test'
import { clearLegacySession, watchInactivity } from '../src/state/sessionPrivacy.ts'

const minute = 60_000

function browser(t) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  globalThis.window = Object.assign(new EventTarget(), { setTimeout, clearTimeout })
  globalThis.document = new EventTarget()
  t.after(() => {
    delete globalThis.window
    delete globalThis.document
  })
  return t.mock.timers
}

test('only the old intake key is cleared, and blocked storage does not prevent startup', (t) => {
  browser(t)
  const keys = new Set(['hospital-intake-session', 'other'])
  window.localStorage = { removeItem: (key) => keys.delete(key) }
  clearLegacySession()
  assert.deepEqual([...keys], ['other'])
  Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked') } })
  assert.doesNotThrow(clearLegacySession)
})

test('activity extends the deadline, expiry fires once and cleanup stops tracking', (t) => {
  const clock = browser(t)
  const expire = t.mock.fn()
  const stop = watchInactivity(expire)
  clock.tick(14 * minute)
  window.dispatchEvent(new Event('keydown'))
  clock.tick(15 * minute - 1)
  assert.equal(expire.mock.callCount(), 0)
  clock.tick(1)
  clock.tick(30 * minute)
  assert.equal(expire.mock.callCount(), 1)
  window.dispatchEvent(new Event('pointerdown'))
  clock.tick(15 * minute)
  assert.equal(expire.mock.callCount(), 2)
  stop()
  window.dispatchEvent(new Event('click'))
  clock.tick(15 * minute)
  assert.equal(expire.mock.callCount(), 2)
})

test('suspended tabs expire on return or before late input can extend the deadline', (t) => {
  const clock = browser(t)
  const expire = t.mock.fn()
  const stop = watchInactivity(expire)
  clock.setTime(16 * minute)
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(expire.mock.callCount(), 1)
  window.dispatchEvent(new Event('input'))
  clock.setTime(32 * minute)
  window.dispatchEvent(new Event('pointermove'))
  assert.equal(expire.mock.callCount(), 2)
  stop()
})

test('activity reports stop during inactivity and on unmount', (t) => {
  const clock = browser(t)
  const report = t.mock.fn()
  const stop = watchInactivity(t.mock.fn(), report)
  clock.tick(minute)
  assert.equal(report.mock.callCount(), 0)
  window.dispatchEvent(new Event('keydown'))
  window.dispatchEvent(new Event('input'))
  window.dispatchEvent(new Event('input'))
  assert.equal(report.mock.callCount(), 1)
  clock.tick(1000)
  assert.equal(report.mock.callCount(), 2)
  clock.tick(10 * minute)
  assert.equal(report.mock.callCount(), 2)
  window.dispatchEvent(new Event('click'))
  window.dispatchEvent(new Event('input'))
  stop()
  clock.tick(minute)
  assert.equal(report.mock.callCount(), 3)
})
