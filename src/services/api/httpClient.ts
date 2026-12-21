import { useSessionStore } from '@/state/sessionStore'

// Keep the HttpOnly draft cookie on the website host, including on Cloudflare.
const API_BASE_URL = import.meta.env.DEV ? import.meta.env.VITE_API_BASE_URL ?? '' : ''

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** True when our side (or the connection to it) failed, as opposed to the request or its content being refused. */
export function isServiceProblem(error: unknown): boolean {
  if (error instanceof ApiError) return error.status >= 500 || error.status === 429
  // fetch rejects with a TypeError when the server can't be reached at all.
  return error instanceof TypeError
}

export async function intakeFetch(path: string, init?: RequestInit) {
  const { sessionId } = useSessionStore.getState()
  const headers = new Headers(init?.headers)
  headers.set('X-Intake-Request', '1')

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    headers,
    credentials: 'include',
    cache: 'no-store',
  })
  const current = useSessionStore.getState()
  if (response.status === 401 && sessionId && current.sessionId === sessionId && current.submissionStatus !== 'submitted') {
    current.resetSession()
  }
  return response
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await intakeFetch(path, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  })

  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: response.statusText }))
    throw new ApiError(response.status, body.error ?? 'request_failed')
  }

  return response.json() as Promise<T>
}
