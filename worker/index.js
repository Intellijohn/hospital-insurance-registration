const apiOrigin = 'https://hospital-registration-api.thankfulhill-b3a78bdf.centralindia.azurecontainerapps.io'

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request)

    // Keep the upstream fixed. Never forward unrelated browser cookies or follow redirects.
    const headers = new Headers()
    for (const name of ['Content-Type', 'X-Intake-Request', 'Origin', 'Sec-Fetch-Site']) {
      const value = request.headers.get(name)
      if (value) headers.set(name, value)
    }
    const cookie = request.headers.get('Cookie')?.split(/;\s*/).find(part => part.startsWith('__Host-intake='))
    if (cookie) headers.set('Cookie', cookie)
    const client = request.headers.get('CF-Connecting-IP')
    if (client) headers.set('X-Forwarded-For', client)

    return fetch(apiOrigin + url.pathname + url.search, {
      method: request.method,
      headers,
      body: request.body,
      redirect: 'manual',
      cache: 'no-store',
    })
  },
}
