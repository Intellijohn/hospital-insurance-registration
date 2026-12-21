import { useEffect, useState } from 'react'
import { watchInactivity } from '@/state/sessionPrivacy'
import { recoverDraft, reportActivity, revokeDraft } from '@/services/api/sessionApi'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { useSessionStore } from '@/state/sessionStore'
import { WelcomePage } from '@/pages/WelcomePage'
import { LanguagePage } from '@/pages/LanguagePage'
import { ContactInfoPage } from '@/pages/ContactInfoPage'
import { DocumentsPage } from '@/pages/DocumentsPage'
import { DocumentCapturePage } from '@/pages/DocumentCapturePage'
import { DocumentProcessingPage } from '@/pages/DocumentProcessingPage'
import { BedPreferencePage } from '@/pages/BedPreferencePage'
import { ReviewPage } from '@/pages/ReviewPage'
import { SuccessPage } from '@/pages/SuccessPage'
import { NotFoundPage } from '@/pages/NotFoundPage'

export default function App() {
  const language = useSessionStore((state) => state.language)
  const sessionId = useSessionStore((state) => state.sessionId)
  const submitted = useSessionStore((state) => state.submissionStatus === 'submitted')
  const [recovery, setRecovery] = useState<'loading' | 'ready' | 'error'>('loading')
  const { pathname } = useLocation()

  useEffect(() => {
    if (recovery !== 'loading') return
    const controller = new AbortController()
    recoverDraft(controller.signal).then((draft) => {
      if (controller.signal.aborted) return
      if (draft) useSessionStore.getState().restoreDraft(draft)
      setRecovery('ready')
    }).catch(() => {
      if (!controller.signal.aborted) setRecovery('error')
    })
    return () => controller.abort()
  }, [recovery])

  useEffect(() => {
    if (!sessionId && !submitted) return
    return watchInactivity(() => {
      if (useSessionStore.getState().sessionId !== sessionId) return
      useSessionStore.getState().resetSession()
      if (sessionId) void revokeDraft(sessionId).catch(() => {})
    }, sessionId ? () => {
      void reportActivity(sessionId).catch(() => {
        // A 401 clears the store. Transient failures can retry on the next interaction.
      })
    } : undefined)
  }, [sessionId, submitted])

  useEffect(() => {
    document.documentElement.lang = language ?? 'en'
  }, [language])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])

  if (recovery === 'loading') return <main className="p-8 text-center" role="status">Checking for a saved registration…</main>
  if (recovery === 'error') return (
    <main className="p-8 text-center">
      <p role="alert">Could not check for a saved registration. Check your connection.</p>
      <button className="mt-4 underline" onClick={() => setRecovery('loading')}>Try again</button>
    </main>
  )
  if (submitted && pathname !== '/success') return <Navigate to="/success" replace />
  if (!sessionId && !submitted && pathname !== '/welcome') return <Navigate to="/welcome" replace />

  return (
    <Routes key={sessionId ?? 'no-draft'}>
      <Route path="/" element={<Navigate to="/welcome" replace />} />
      <Route path="/welcome" element={<WelcomePage />} />
      <Route path="/language" element={<LanguagePage />} />
      <Route path="/contact" element={<ContactInfoPage />} />
      <Route path="/documents" element={<DocumentsPage />} />
      <Route path="/documents/:documentType" element={<DocumentCapturePage />} />
      <Route path="/documents/:documentType/processing" element={<DocumentProcessingPage />} />
      <Route path="/preferences" element={<BedPreferencePage />} />
      <Route path="/review" element={<ReviewPage />} />
      <Route path="/success" element={<SuccessPage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
