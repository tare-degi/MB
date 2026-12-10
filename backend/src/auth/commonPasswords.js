// Small, reviewable blocklist for passwords that are widely reused or
// predictable. Keep entries lowercase; matching also removes punctuation and
// common numeric suffixes so e.g. "Password123!" is rejected.
const commonPasswordBases = new Set([
  '123456',
  '1234567',
  '12345678',
  '123456789',
  '1234567890',
  'password',
  'password1',
  'password123',
  'passw0rd',
  'qwerty',
  'qwerty123',
  'letmein',
  'welcome',
  'welcome1',
  'admin',
  'admin123',
  'administrator',
  'changeme',
  'iloveyou',
  'monkey',
  'dragon',
  'football',
  'sunshine',
  'princess',
  'trustno1',
  'abc123',
  'qazwsx',
  '1q2w3e4r',
  'asdfgh',
  'carepoint',
])

const commonPasswordRoots = [
  'password',
  'passw0rd',
  'qwerty',
  'letmein',
  'welcome',
  'admin',
  'changeme',
  'carepoint',
]

function compact(value) {
  return value
    .toLowerCase()
    .replace(/@/g, 'a')
    .replace(/\$/g, 's')
    .replace(/[^a-z0-9]/g, '')
}

export function isCommonPassword(password) {
  if (typeof password !== 'string') return false

  const normalized = compact(password)
  if (commonPasswordBases.has(normalized)) return true

  return commonPasswordRoots.some(root =>
    new RegExp(`^${root}(?:[0-9]{1,8}|20[0-9]{2})?$`).test(normalized),
  )
}
