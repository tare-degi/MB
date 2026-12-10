const SUBJECT = 'Verify your email address | Carepoint'
const OTP_PATTERN = /^\d{6,10}$/

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

export function buildVerificationEmail({ firstName, code, expiresInMinutes = 15 } = {}) {
  if (typeof code !== 'string' || !OTP_PATTERN.test(code)) {
    throw new TypeError('Verification code must contain six digits.')
  }
  if (!Number.isSafeInteger(expiresInMinutes) || expiresInMinutes < 1) {
    throw new TypeError('Verification-code expiry must be a positive number of minutes.')
  }
  const safeFirstName = typeof firstName === 'string' && firstName.trim()
    ? firstName.trim()
    : 'there'
  const text = [
    `Hello ${safeFirstName},`,
    '',
    'You are creating a Carepoint patient account. Enter this verification code on the Carepoint email verification page:',
    '',
    code,
    '',
    `This code expires in ${expiresInMinutes} minutes.`,
    '',
    'If you did not request a Carepoint account, you can ignore this email.',
    '',
    'Warm regards,',
    'CarePoint Support Team',
  ].join('\n')
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="x-apple-disable-message-reformatting"><title>Verify your email | Carepoint</title></head>
<body style="margin:0;padding:0;background:#f3f8fa;color:#18313b;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#f3f8fa;padding:32px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #dce9ec;border-radius:16px;overflow:hidden;">
        <tr><td style="padding:26px 32px;background:#e9f5f6;border-bottom:1px solid #dce9ec;">
          <div style="font-size:23px;line-height:1.2;font-weight:700;color:#145b66;letter-spacing:-.3px;">Carepoint</div>
          <div style="margin-top:7px;font-size:12px;line-height:1.4;letter-spacing:1.1px;text-transform:uppercase;color:#477b82;">Care that starts with you</div>
        </td></tr>
        <tr><td style="padding:32px;">
          <h1 style="margin:0 0 16px;font-size:24px;line-height:1.3;font-weight:700;color:#18313b;">Verify your email address</h1>
          <p style="margin:0 0 14px;font-size:16px;line-height:1.65;color:#36515b;">Hello ${escapeHtml(safeFirstName)},</p>
          <p style="margin:0 0 22px;font-size:15px;line-height:1.65;color:#49616a;">You are creating a Carepoint patient account. Enter the code below on the Carepoint email verification page.</p>
          <div style="padding:21px 12px;border:1px solid #cfe4e6;border-radius:12px;background:#f5fbfb;text-align:center;">
            <div style="font-size:12px;line-height:1.4;letter-spacing:1px;text-transform:uppercase;color:#52757b;">Your verification code</div>
            <div style="margin-top:10px;font-size:34px;line-height:1.3;font-weight:700;letter-spacing:9px;color:#126b75;">${code}</div>
          </div>
          <p style="margin:18px 0 0;font-size:14px;line-height:1.6;color:#49616a;"><strong style="color:#18313b;">This code expires in ${expiresInMinutes} minutes.</strong> For your security, do not share it with anyone.</p>
          <p style="margin:22px 0 0;padding-top:18px;border-top:1px solid #e5edef;font-size:13px;line-height:1.6;color:#647b82;">If you did not request a Carepoint account, you can ignore this email.</p>
          <p style="margin:21px 0 0;font-size:14px;line-height:1.6;color:#36515b;">Warm regards,<br><strong>CarePoint Support Team</strong></p>
        </td></tr>
      </table>
      <p style="max-width:560px;margin:16px auto 0;font-size:12px;line-height:1.5;text-align:center;color:#71878d;">Carepoint · Your health, in good hands.</p>
    </td></tr>
  </table>
</body>
</html>`

  return Object.freeze({ subject: SUBJECT, text, html })
}

export default buildVerificationEmail
