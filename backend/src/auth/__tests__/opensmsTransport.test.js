// Unit tests for OpenSMS Transport using Node's built‑in test runner

import test from "node:test";
import assert from "node:assert/strict";
import { sendMessage, SmsDeliveryError } from "../opensmsTransport.js";

// Save original fetch
const originalFetch = global.fetch;

// Helper to set mock fetch
function mockFetch(impl) {
  // @ts-ignore
  global.fetch = impl;
}

// Restore after all tests
test.after(() => {
  // @ts-ignore
  global.fetch = originalFetch;
});

// Successful queued response
await test("sendMessage success returns payload", async () => {
  const fakeResponse = {
    status: 202,
    json: async () => ({ id: "msg-123", status: "queued", queued_at: "2026-01-01T00:00:00Z" }),
  };
  mockFetch(() => Promise.resolve(fakeResponse));

  const result = await sendMessage({ to: "+12345678901", message: "Hello" });
  assert.deepEqual(result, { id: "msg-123", status: "queued", queued_at: "2026-01-01T00:00:00Z" });
});

// Missing ID in response
await test("sendMessage missing id throws SmsDeliveryError", async () => {
  const fakeResponse = {
    status: 202,
    json: async () => ({ status: "queued" }),
  };
  mockFetch(() => Promise.resolve(fakeResponse));

  await assert.rejects(
    () => sendMessage({ to: "+12345678901", message: "Hi" }),
    (err) => err instanceof SmsDeliveryError && /missing valid message ID/.test(err.message)
  );
});

// Non‑202 HTTP status
await test("sendMessage non‑202 status throws SmsDeliveryError", async () => {
  const fakeResponse = { status: 400, json: async () => ({}) };
  mockFetch(() => Promise.resolve(fakeResponse));

  await assert.rejects(
    () => sendMessage({ to: "+12345678901", message: "Test" }),
    (err) => err instanceof SmsDeliveryError && /unexpected status 400/.test(err.message)
  );
});

// Invalid JSON response
await test("sendMessage malformed JSON throws SmsDeliveryError", async () => {
  const fakeResponse = {
    status: 202,
    json: async () => { throw new Error("Bad JSON"); },
  };
  mockFetch(() => Promise.resolve(fakeResponse));

  await assert.rejects(
    () => sendMessage({ to: "+12345678901", message: "Test" }),
    (err) => err instanceof SmsDeliveryError && /parse OpenSMS JSON/.test(err.message)
  );
});

// Network failure (fetch rejects)
await test("sendMessage network error throws SmsDeliveryError", async () => {
  mockFetch(() => Promise.reject(new Error("Network down")));

  await assert.rejects(
    () => sendMessage({ to: "+12345678901", message: "Test" }),
    (err) => err instanceof SmsDeliveryError && /Network or timeout error/.test(err.message)
  );
});

// Input validation – invalid phone
await test("sendMessage invalid phone throws SmsDeliveryError", async () => {
  // fetch should not be called; still mock to be safe
  mockFetch(() => Promise.resolve({ status: 202, json: async () => ({ id: "x" }) }));

  await assert.rejects(
    () => sendMessage({ to: "12345", message: "Hi" }),
    (err) => err instanceof SmsDeliveryError && /Invalid phone number/.test(err.message)
  );
});

// Input validation – message too long
await test("sendMessage long message throws SmsDeliveryError", async () => {
  const longMsg = "a".repeat(161);
  mockFetch(() => Promise.resolve({ status: 202, json: async () => ({ id: "x" }) }));

  await assert.rejects(
    () => sendMessage({ to: "+12345678901", message: longMsg }),
    (err) => err instanceof SmsDeliveryError && /Message exceeds maximum length/.test(err.message)
  );
});

// Timeout abort test
await test("sendMessage aborts after timeout", async () => {
  const originalTimeout = process.env.OPENSMS_TIMEOUT_MS;
  process.env.OPENSMS_TIMEOUT_MS = "10"; // 10 ms

  let abortDetected = false;
  mockFetch((_, opts) => {
    return new Promise((_, reject) => {
      opts.signal.addEventListener("abort", () => {
        abortDetected = true;
        reject(new Error("aborted"));
      });
      // never resolve
    });
  });

  await assert.rejects(
    () => sendMessage({ to: "+12345678901", message: "Hello" }),
    (err) => err instanceof SmsDeliveryError && /Network or timeout error/.test(err.message)
  );

  assert.ok(abortDetected, "AbortSignal should have been triggered");

  // Restore env var
  if (originalTimeout === undefined) {
    delete process.env.OPENSMS_TIMEOUT_MS;
  } else {
    process.env.OPENSMS_TIMEOUT_MS = originalTimeout;
  }
});
