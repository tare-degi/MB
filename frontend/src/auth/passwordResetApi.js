export async function requestPasswordReset(apiPost, email) {
  if (typeof apiPost !== 'function') throw new TypeError('An API request function is required.')
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw new TypeError('Enter a valid email address.')
  }
  return apiPost('/api/auth/forgot-password', { email: email.trim() })
}

export async function submitPasswordReset(apiPost, token, password) {
  if (typeof apiPost !== 'function') throw new TypeError('An API request function is required.')
  if (typeof token !== 'string' || !token || typeof password !== 'string') {
    throw new TypeError('The reset link is invalid or has expired.')
  }
  return apiPost('/api/auth/reset-password', { token, password })
}

export function readResetToken(hash) {
  if (typeof hash !== 'string') return ''
  const fragment = hash.startsWith('#') ? hash.slice(1) : hash
  return new URLSearchParams(fragment).get('token') || ''
}
