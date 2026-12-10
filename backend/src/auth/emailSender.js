const MAX_SUBJECT_LENGTH = 200
const MAX_CONTENT_LENGTH = 100_000
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

function validateRecipient(to) {
  if (typeof to !== 'string' || to.length > 254 || /[\r\n\0]/.test(to)) {
    throw new TypeError('Email recipient must be a valid email address.')
  }
  const recipient = to.trim()
  if (!EMAIL_PATTERN.test(recipient)) {
    throw new TypeError('Email recipient must be a valid email address.')
  }
  return recipient
}

function validateSubject(subject) {
  if (typeof subject !== 'string' || !subject.trim() || subject.length > MAX_SUBJECT_LENGTH || /[\r\n\0]/.test(subject)) {
    throw new TypeError('Email subject must be a non-empty single-line string of at most 200 characters.')
  }
  return subject.trim()
}

function validateBody(name, body) {
  if (body === undefined) return undefined
  if (typeof body !== 'string' || !body.trim() || body.length > MAX_CONTENT_LENGTH || body.includes('\0')) {
    throw new TypeError(`Email ${name} must be a non-empty string of at most ${MAX_CONTENT_LENGTH} characters.`)
  }
  return body
}

/** Create an email boundary around an injected delivery function. */
export function createEmailSender({ send } = {}) {
  if (typeof send !== 'function') {
    throw new TypeError('An injected email delivery function is required.')
  }

  return Object.freeze({
    async sendEmail({ to, subject, text, html } = {}) {
      const recipient = validateRecipient(to)
      const safeSubject = validateSubject(subject)
      const safeText = validateBody('text body', text)
      const safeHtml = validateBody('HTML body', html)
      if (safeText === undefined && safeHtml === undefined) {
        throw new TypeError('Email must include a non-empty text or HTML body.')
      }

      return send({
        to: recipient,
        subject: safeSubject,
        ...(safeText === undefined ? {} : { text: safeText }),
        ...(safeHtml === undefined ? {} : { html: safeHtml }),
      })
    },
  })
}
