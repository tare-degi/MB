// SMS Sender Module
// High‑level wrapper that forwards to OpenSMS transport.
// Re‑exports SmsDeliveryError for callers.

import * as transport from "./opensmsTransport.js";

/**
 * Sends an SMS message to a recipient.
 * @param {Object} param0
 * @param {string} param0.to Recipient phone in E.164 format.
 * @param {string} param0.message Message text (≤160 chars).
 * @returns {Promise<Object>} Same payload as transport returns.
 */
export async function sendSms({ to, message }) {
  // Directly delegate to transport; all validation & error handling is there.
  return await transport.sendMessage({ to, message });
}

export { SmsDeliveryError } from "./opensmsTransport.js";

