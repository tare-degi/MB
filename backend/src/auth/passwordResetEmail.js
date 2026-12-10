const SUBJECT = 'Reset your Carepoint password'

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character])
}

export function buildPasswordResetEmail({ firstName, resetUrl, expiresInMinutes = 30 } = {}) {
  if (typeof resetUrl !== 'string' || !/^https?:\/\//.test(resetUrl) || /[\r\n\0]/.test(resetUrl)) {
    throw new TypeError('Password-reset URL must be a valid web URL.')
  }
  if (!Number.isSafeInteger(expiresInMinutes) || expiresInMinutes < 1) {
    throw new TypeError('Password-reset expiry must be a positive number of minutes.')
  }
  const name = typeof firstName === 'string' && firstName.trim() ? firstName.trim() : 'there'
  const text = [
    `Hello ${name},`, '',
    'We received a request to reset your Carepoint password.',
    `Use this secure link to choose a new password: ${resetUrl}`, '',
    `This link expires in ${expiresInMinutes} minutes and can be used once.`,
    'If you did not request this change, you can ignore this email.', '',
    'Warm regards,', 'CarePoint Support Team',
  ].join('\n')
  const safeName = escapeHtml(name)
  const safeUrl = escapeHtml(resetUrl)
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>Reset your password | Carepoint</title></head>
<body style="margin:0;padding:0;background:#f3f8fa;color:#18313b;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f8fa;padding:32px 12px;"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#fff;border:1px solid #dce9ec;border-radius:16px;overflow:hidden;">
      <tr><td style="padding:26px 32px;background:#e9f5f6;border-bottom:1px solid #dce9ec;"><div style="font-size:23px;font-weight:700;color:#145b66;">Carepoint</div><div style="margin-top:7px;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#477b82;">Care that starts with you</div></td></tr>
      <tr><td style="padding:32px;"><h1 style="margin:0 0 16px;font-size:24px;color:#18313b;">Reset your password</h1>
        <p style="font-size:16px;line-height:1.65;color:#36515b;">Hello ${safeName},</p>
        <p style="font-size:15px;line-height:1.65;color:#49616a;">We received a request to reset your Carepoint password. Use the button below to choose a new password.</p>
        <p style="margin:24px 0;text-align:center;"><a href="${safeUrl}" style="display:inline-block;padding:14px 24px;border-radius:9px;background:#caff54;color:#22251f;font-weight:700;text-decoration:none;">Reset password</a></p>
        <p style="font-size:14px;line-height:1.6;color:#49616a;"><strong>This link expires in ${expiresInMinutes} minutes and can be used once.</strong> If you did not request this change, ignore this email.</p>
        <p style="font-size:13px;line-height:1.6;color:#647b82;">If the button does not work, copy this address into your browser:<br><a href="${safeUrl}" style="overflow-wrap:anywhere;color:#126b75;">${safeUrl}</a></p>
        <p style="font-size:14px;line-height:1.6;color:#36515b;">Warm regards,<br><strong>CarePoint Support Team</strong></p>
      </td></tr>
    </table><p style="font-size:12px;color:#71878d;">Carepoint · Your health, in good hands.</p>
  </td></tr></table>
</body></html>`
  return Object.freeze({ subject: SUBJECT, text, html })
}

export default buildPasswordResetEmail
