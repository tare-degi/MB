import nodemailer from 'nodemailer'

function readSmtpConfiguration(env) {
  const host = env.SMTP_HOST
  const user = env.SMTP_USER
  const password = env.SMTP_APP_PASSWORD
  const portText = env.SMTP_PORT
  const secureText = env.SMTP_SECURE

  if (typeof host !== 'string' || !host.trim() || /[\s\r\n\0]/.test(host)) {
    throw new TypeError('SMTP_HOST must be a valid hostname.')
  }
  if (typeof user !== 'string' || !user.trim() || /[\r\n\0]/.test(user)) {
    throw new TypeError('SMTP_USER must be configured.')
  }
  if (typeof password !== 'string' || !password.trim()) {
    throw new TypeError('SMTP_APP_PASSWORD must be configured.')
  }
  if (typeof portText !== 'string' || !/^\d{1,5}$/.test(portText)) {
    throw new TypeError('SMTP_PORT must be a valid TCP port.')
  }
  const port = Number(portText)
  if (port < 1 || port > 65535) throw new TypeError('SMTP_PORT must be a valid TCP port.')
  if (typeof secureText !== 'string' || !/^(true|false)$/i.test(secureText)) {
    throw new TypeError('SMTP_SECURE must be true or false.')
  }
  const secure = secureText.toLowerCase() === 'true'
  if ((port === 465 && !secure) || (port === 587 && secure)) {
    throw new TypeError('SMTP_SECURE must match the standard security mode for SMTP_PORT.')
  }

  return { host: host.trim(), port, secure, user: user.trim(), password }
}

/** Create an SMTP adapter. No message content or provider response is logged. */
export function createSmtpTransport({ env = process.env, transportFactory = nodemailer.createTransport } = {}) {
  if (!env || typeof env !== 'object') throw new TypeError('SMTP environment configuration is required.')
  if (typeof transportFactory !== 'function') throw new TypeError('SMTP transport factory must be a function.')

  const config = readSmtpConfiguration(env)
  const transporter = transportFactory({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: { user: config.user, pass: config.password },
  })
  if (!transporter || typeof transporter.sendMail !== 'function') {
    throw new TypeError('SMTP transport factory must return a sendMail() transport.')
  }

  /**
   * Non-fatal startup self-check. It validates connection, TLS and
   * authentication without sending a message, so credential or relay problems
   * become visible in the server log instead of silently affecting both
   * patient verification and password-reset email. Only static event names are
   * logged: never log configuration values, provider responses, message
   * content, or recipients. A failed check does not stop the server.
   */
  function runTransportSelfCheck() {
    if (typeof transporter.verify !== 'function') return
    Promise.resolve(transporter.verify())
      .then(() => {
        console.log('smtp_transport_verify_ok', { event: 'smtp_transport_verify_ok' })
      })
      .catch(() => {
        console.error('smtp_transport_verify_failed', { event: 'smtp_transport_verify_failed' })
      })
  }
  runTransportSelfCheck()

  return Object.freeze({
    async send(message) {
      return transporter.sendMail({ ...message, from: `CarePoint Support Team <${config.user}>`, replyTo: 'carepointsupport2@gmail.com' })
    },
    close() {
      if (typeof transporter.close === 'function') transporter.close()
    },
  })
}

export default createSmtpTransport
