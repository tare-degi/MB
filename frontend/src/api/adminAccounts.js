import { apiGet, apiPatch } from './client.js'

const BASE_PATH = '/api/admin/accounts'
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100

function assertPaginationValue(value, label, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
    throw new TypeError(`${label} must be a positive safe integer.`)
  }
}

export async function getAdminAccounts({ page = 1, limit = DEFAULT_LIMIT } = {}) {
  assertPaginationValue(limit, 'Account page size', MAX_LIMIT)
  assertPaginationValue(page, 'Account page', Math.floor(Number.MAX_SAFE_INTEGER / limit))
  const query = new URLSearchParams({ page: String(page), limit: String(limit) })
  return apiGet(`${BASE_PATH}?${query}`)
}

export async function activateAdminAccount(accountId) {
  if (typeof accountId !== 'string' || !accountId) {
    throw new TypeError('An Admin account ID is required.')
  }
  return apiPatch(`${BASE_PATH}/${encodeURIComponent(accountId)}/activate`)
}

export async function deactivateAdminAccount(accountId) {
  if (typeof accountId !== 'string' || !accountId) {
    throw new TypeError('An Admin account ID is required.')
  }
  return apiPatch(`${BASE_PATH}/${encodeURIComponent(accountId)}/deactivate`)
}
