// Minimal JSON API client.
//
// Requests use relative paths (for example `/api/specialties`) so the Vite dev
// server can proxy them to the Express backend (see vite.config.js). No
// third-party HTTP library is used. Every failure path throws an Error so the
// caller can decide how to fall back; a failed request is never swallowed.

const DEFAULT_TIMEOUT_MS = 8000

export class ApiRequestError extends Error {
  constructor(message, { status, payload, retryAfterSeconds = null } = {}) {
    super(message)
    this.name = 'ApiRequestError'
    this.status = status
    this.payload = payload
    this.retryAfterSeconds = retryAfterSeconds
  }
}

function readCsrfCookie() {
  if (typeof document === 'undefined' || typeof document.cookie !== 'string') return null
  for (const cookie of document.cookie.split(';')) {
    const separator = cookie.indexOf('=')
    if (separator < 0 || cookie.slice(0, separator).trim() !== 'carepoint_session_csrf') continue
    return cookie.slice(separator + 1).trim() || null
  }
  return null
}

async function requestJson(path, options, timeoutMs) {
  if (typeof path !== 'string' || !path) {
    throw new Error('A request path is required.')
  }

  const controller = typeof AbortController === 'function' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null

  try {
    const response = await fetch(path, {
      ...options,
      headers: { Accept: 'application/json', ...options.headers },
      credentials: 'same-origin',
      signal: controller?.signal,
    })
    let payload
    try {
      payload = await response.json()
    } catch {
      payload = null
    }

    if (!response.ok) {
      throw new ApiRequestError(
        typeof payload?.error === 'string' ? payload.error : `Request failed with status ${response.status}.`,
        {
          status: response.status,
          payload,
          retryAfterSeconds: Number.parseInt(response.headers.get('Retry-After') ?? '', 10) || null,
        },
      )
    }
    return payload
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('The request timed out. Please try again.', { cause: error })
    }
    throw error
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function apiGet(path, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof path !== 'string' || !path) {
    throw new Error('apiGet requires a request path.')
  }

  return requestJson(path, {
    method: 'GET',
  }, timeoutMs)
}

export async function apiPost(path, body, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const csrfToken = readCsrfCookie()
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  return requestJson(path, {
    method: 'POST',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    },
    body: isFormData ? body : JSON.stringify(body),
  }, timeoutMs)
}

export async function apiPatch(path, body = {}, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const csrfToken = readCsrfCookie()
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  return requestJson(path, {
    method: 'PATCH',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    },
    body: isFormData ? body : JSON.stringify(body),
  }, timeoutMs)
}

export async function apiPut(path, body, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const csrfToken = readCsrfCookie()
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  return requestJson(path, {
    method: 'PUT',
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    },
    body: isFormData ? body : JSON.stringify(body),
  }, timeoutMs)
}

export async function apiDelete(path, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const csrfToken = readCsrfCookie()
  return requestJson(path, {
    method: 'DELETE',
    headers: {
      ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
    },
  }, timeoutMs)
}
