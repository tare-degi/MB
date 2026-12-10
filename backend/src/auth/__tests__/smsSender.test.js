// Unit tests for SMS Sender wrapper using Node's built‑in test runner

import test from "node:test";
import assert from "node:assert/strict";
import { sendSms, SmsDeliveryError } from "../smsSender.js";

// Save original fetch to restore after tests
const originalFetch = global.fetch;

function mockFetch(impl) {
  // @ts-ignore
  global.fetch = impl;
}

// Ensure test environment flag for API key bypass
process.env.NODE_ENV = "test";

// Restore after all tests
test.after(() => {
  // @ts-ignore
  global.fetch = originalFetch;
});

await test("sendSms returns success payload from transport", async () => {
  const fakeResponse = {
    status: 202,
    json: async () => ({ id: "msg-999", status: "queued", queued_at: "2026-01-02T00:00:00Z" }),
  };
  // Set dummy API key (needed for transport validation, even in test env we allow missing, but set anyway)
  process.env.OPENSMS_API_KEY = "testkey";
  mockFetch(() => Promise.resolve(fakeResponse));

  const result = await sendSms({ to: "+19876543210", message: "Hello" });
  assert.deepEqual(result, { id: "msg-999", status: "queued", queued_at: "2026-01-02T00:00:00Z" });
});

await test("sendSms propagates SmsDeliveryError from transport", async () => {
  // Mock fetch to simulate network failure causing SmsDeliveryError
  process.env.OPENSMS_API_KEY = "testkey";
  mockFetch(() => Promise.reject(new Error("Network down")));

  await assert.rejects(
    () => sendSms({ to: "+19876543210", message: "Oops" }),
    (err) => err instanceof SmsDeliveryError && /Network or timeout error/.test(err.message)
  );
});
