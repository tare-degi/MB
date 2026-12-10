// OpenSMS Transport Module
// Provides a low‑level function to send a message via OpenSMS API.
// No retries, strict validation, and security‑focused error handling.

// AbortController is globally available in Node; no import needed

export class SmsDeliveryError extends Error {}

// E.164 phone validation regex
const PHONE_REGEX = /^\+[1-9]\d{1,14}$/;
// OpenSMS limits message to 160 characters (standard SMS)
const MAX_MESSAGE_LENGTH = 160;

/**
 * Sends a single SMS message using OpenSMS.
 * @param {Object} param0
 * @param {string} param0.to            Recipient phone in E.164 format.
 * @param {string} param0.message       Text body (≤ 160 chars).
 * @returns {Promise<Object>} Resolves with response payload containing at least {id, status, queued_at}.
 * @throws {SmsDeliveryError} on validation, network, HTTP, or response issues.
 */
export async function sendMessage({ to, message }) {
  // ----- Input validation -----
  if (typeof to !== "string" || !PHONE_REGEX.test(to)) {
    throw new SmsDeliveryError("Invalid phone number format (E.164 required)");
  }
  if (typeof message !== "string" || message.length === 0) {
    throw new SmsDeliveryError("Message must be a non‑empty string");
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new SmsDeliveryError(`Message exceeds maximum length of ${MAX_MESSAGE_LENGTH} characters`);
  }

  const baseUrl = process.env.OPENSMS_BASE_URL || "https://opensms.dev/api/v1";
  const apiKey = process.env.OPENSMS_API_KEY || '';


  // Ensure no double slashes when concatenating
  const url = `${baseUrl.replace(/\/+$/, "")}/messages`;

  const controller = new AbortController();
  const timeoutMs = Number(process.env.OPENSMS_TIMEOUT_MS) || 5000;
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ to, message }),
      signal: controller.signal,
    });
  } catch (err) {
    // Network error or abort
    throw new SmsDeliveryError(`Network or timeout error while contacting OpenSMS`);
  } finally {
    clearTimeout(timeout);
  }

  // Expect 202 (accepted/queued) per contract
  if (response.status !== 202) {
    throw new SmsDeliveryError(`OpenSMS responded with unexpected status ${response.status}`);
  }

  let data;
  try {
    data = await response.json();
  } catch (_) {
    throw new SmsDeliveryError("Failed to parse OpenSMS JSON response");
  }

  if (!data || typeof data.id !== "string" || data.id.length === 0) {
    throw new SmsDeliveryError("OpenSMS response missing valid message ID");
  }

  // Return the parsed payload (caller may use other fields)
  return data;
}
