import { useState } from 'react'
import { useSessionStore } from './sessionStore'

/** Commit the page transition only once the API confirms this draft was saved. */
export function useDraftSave() {
  const [saving, setSaving] = useState(false)
  const [saveFailed, setSaveFailed] = useState(false)

  async function save<T>(request: () => Promise<T>, commit: (result: T) => void) {
    if (saving) return
    const { sessionId } = useSessionStore.getState()
    setSaving(true)
    setSaveFailed(false)
    try {
      const result = await request()
      if (useSessionStore.getState().sessionId === sessionId) commit(result)
    } catch {
      setSaveFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return { saving, saveFailed, save }
}
