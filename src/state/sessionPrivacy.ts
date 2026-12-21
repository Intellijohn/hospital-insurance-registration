const IDLE_MS = 15 * 60 * 1000

export function clearLegacySession() {
  try {
    window.localStorage.removeItem('hospital-intake-session')
  } catch {
    // Storage can be disabled. Never read or restore the legacy registration.
  }
}

export function watchInactivity(onExpire: () => void, onActivity?: () => void) {
  let deadline = Date.now() + IDLE_MS
  let timer = window.setTimeout(check, IDLE_MS)
  let lastSent = 0
  let pending: number | undefined

  function send() {
    // Don't replay buffered activity after a long background suspension.
    if (!deadline || Date.now() - (deadline - IDLE_MS) > 5000) return
    lastSent = Date.now()
    onActivity?.()
  }

  function check() {
    window.clearTimeout(timer)
    if (!deadline) return
    const remaining = deadline - Date.now()
    if (remaining > 0) {
      timer = window.setTimeout(check, remaining)
    } else {
      // Stay disarmed on an untouched welcome screen.
      deadline = 0
      onExpire()
    }
  }

  function activity(event: Event) {
    // A suspended tab may receive input before its overdue timer fires.
    if (deadline && Date.now() >= deadline) {
      event.stopImmediatePropagation()
      check()
      return
    }
    if (!deadline) timer = window.setTimeout(check, IDLE_MS)
    deadline = Date.now() + IDLE_MS
    // Coalesce pointer movement. No periodic keepalive while the user is idle.
    if (onActivity) {
      window.clearTimeout(pending)
      if (Date.now() - lastSent >= 30_000) send()
      else pending = window.setTimeout(send, 1000)
    }
  }

  const events = ['pointerdown', 'pointermove', 'click', 'keydown', 'input', 'wheel', 'touchmove']
  const options = { capture: true, passive: true }
  for (const event of events) window.addEventListener(event, activity, options)
  document.addEventListener('visibilitychange', check)
  window.addEventListener('pageshow', check)
  window.addEventListener('focus', check)
  return () => {
    window.clearTimeout(pending)
    window.clearTimeout(timer)
    for (const event of events) window.removeEventListener(event, activity, options)
    document.removeEventListener('visibilitychange', check)
    window.removeEventListener('pageshow', check)
    window.removeEventListener('focus', check)
  }
}
