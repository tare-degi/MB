import test from 'node:test'
import assert from 'node:assert/strict'
import { isDoctorBookable } from '../src/data/doctorDirectory.js'
import { saveAppointment, loadAppointments } from '../src/data/appointments.js'

await test('isDoctorBookable allows active available API doctors and excludes unavailable/inactive/pending doctors', () => {
  assert.equal(
    isDoctorBookable({ id: '12', source: 'api', status: 'AVAILABLE', verification: null }),
    true
  )
  assert.equal(
    isDoctorBookable({ id: '12', source: 'api', status: 'ON_LEAVE', verification: null }),
    false
  )
  assert.equal(
    isDoctorBookable({ id: '12', source: 'api', status: 'AVAILABLE', accountStatus: 'INACTIVE', verification: null }),
    false
  )
  assert.equal(
    isDoctorBookable({ id: '12', source: 'demo', status: 'AVAILABLE', verification: 'PENDING' }),
    false
  )
})

await test('demo sessionStorage booking remains functional and isolated from backend', () => {
  const store = new Map()
  globalThis.window = {
    sessionStorage: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, val) => store.set(key, val),
    },
  }
  const saved = saveAppointment({
    doctor: { id: 'demo-1', name: 'Dr. Demo' },
    date: '2026-12-01',
    time: '09:00 AM',
    visitType: 'First visit',
    reason: 'Routine check',
  })
  assert.equal(saved.status, 'PENDING')
  assert.equal(loadAppointments().length, 1)
  delete globalThis.window
})
