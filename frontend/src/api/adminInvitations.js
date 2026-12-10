import { apiDelete, apiPost } from './client.js'

const BASE_PATH = '/api/admin/invitations'

export async function createAdminInvitation({ fullName, email } = {}) {
  return apiPost(BASE_PATH, { fullName, email })
}

export async function revokeAdminInvitation(invitationId) {
  return apiDelete(`${BASE_PATH}/${encodeURIComponent(String(invitationId))}`)
}

export async function validateAdminInvitation(token) {
  return apiPost(`${BASE_PATH}/validate`, { token })
}

export async function acceptAdminInvitation({ token, password } = {}) {
  return apiPost(`${BASE_PATH}/accept`, { token, password })
}

export function readInvitationToken(location = window.location) {
  const query = new URLSearchParams(location.search)
  const hash = new URLSearchParams(location.hash.replace(/^#/, ''))
  const token = query.get('token') || hash.get('token') || ''

  query.delete('token')
  hash.delete('token')
  const search = query.toString()
  const remainingHash = hash.toString()
  const cleanUrl = `${location.pathname}${search ? `?${search}` : ''}${remainingHash ? `#${remainingHash}` : ''}`
  return Object.freeze({ token, cleanUrl })
}

export function validateInvitationRegistration({ password, confirmPassword } = {}) {
  if (typeof password !== 'string' || password.length < 8) {
    return 'Use at least 8 characters.'
  }
  if (Array.from(password).length > 128) {
    return 'Use no more than 128 characters.'
  }
  if (!/[A-Z]/.test(password)
    || !/[a-z]/.test(password)
    || !/[0-9]/.test(password)
    || !/[^A-Za-z0-9]/.test(password)) {
    return 'Include uppercase and lowercase letters, a number, and a special character.'
  }
  if (password !== confirmPassword || !confirmPassword) {
    return 'Passwords must match.'
  }
  return ''
}

export function validateAdminInvitationFields({ fullName, email } = {}) {
  if (typeof fullName !== 'string'
    || fullName.length > 200
    || /[\r\n\0]/.test(fullName)
    || fullName.trim().split(/\s+/u).filter(Boolean).length < 2) {
    return "Enter the invitee's first and last name."
  }
  const normalizedEmail = typeof email === 'string'
    ? email.replace(/^ +| +$/g, '').toLowerCase()
    : ''
  if (typeof email !== 'string'
    || email.length > 254
    || /[\r\n\0]/.test(email)
    || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalizedEmail)) {
    return 'Enter a valid email address.'
  }
  return ''
}
