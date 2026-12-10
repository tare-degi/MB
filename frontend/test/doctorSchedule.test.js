import test from 'node:test'
import assert from 'node:assert/strict'
import { getDoctorSchedule, ISO_WEEKDAYS, saveDoctorSchedule } from '../src/api/doctorSchedule.js'
import { ApiRequestError } from '../src/api/client.js'
import {
  isScheduleDirty,
  runScheduleSaveExclusive,
  toDoctorSchedulePayload,
  updateScheduleDay,
  validateScheduleDraft,
} from '../src/components/doctor/doctorScheduleModel.js'

function savedSchedule() {
  return [
    { dayOfWeek: 1, isAvailable: true, startTime: '09:00', endTime: '17:00' },
    { dayOfWeek: 2, isAvailable: true, startTime: '09:30', endTime: '16:30' },
    { dayOfWeek: 3, isAvailable: false, startTime: null, endTime: null },
    { dayOfWeek: 4, isAvailable: true, startTime: '10:00', endTime: '18:00' },
    { dayOfWeek: 5, isAvailable: false, startTime: null, endTime: null },
    { dayOfWeek: 6, isAvailable: false, startTime: null, endTime: null },
    { dayOfWeek: 7, isAvailable: false, startTime: null, endTime: null },
  ]
}

test('Doctor schedule GET loads and normalizes all seven ISO weekdays from the API', async t => {
  let request
  const schedule = [...savedSchedule()].reverse()
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ schedule }), { status: 200 })
  })
  const result = await getDoctorSchedule()
  assert.equal(request.url, '/api/doctor/schedule')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(result.map(day => day.dayOfWeek), [1, 2, 3, 4, 5, 6, 7])
  assert.equal(result[2].isAvailable, false)
  assert.equal(result[2].startTime, null)
  assert.equal(result[2].endTime, null)
})

test('weekday labels map Monday through Sunday to ISO values one through seven', () => {
  assert.deepEqual(ISO_WEEKDAYS.map(day => [day.name, day.dayOfWeek]), [
    ['Monday', 1], ['Tuesday', 2], ['Wednesday', 3], ['Thursday', 4],
    ['Friday', 5], ['Saturday', 6], ['Sunday', 7],
  ])
})

test('schedule response validation rejects missing, duplicate, malformed, or invalid-time days', async t => {
  const invalidPayloads = [
    { schedule: savedSchedule().slice(1) },
    { schedule: [savedSchedule()[0], ...savedSchedule().slice(1, 6), savedSchedule()[0]] },
    { schedule: savedSchedule().map((day, index) => index === 0 ? { ...day, startTime: '9:00' } : day) },
    { schedule: savedSchedule().map((day, index) => index === 2 ? { ...day, startTime: '' } : day) },
  ]
  let payloadIndex = 0
  t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify(invalidPayloads[payloadIndex++]),
    { status: 200 },
  ))
  for (const _ of invalidPayloads) {
    await assert.rejects(getDoctorSchedule(), /invalid weekly schedule/)
  }
})

test('availability toggle and time edits update only the selected ISO weekday', () => {
  const schedule = savedSchedule()
  const enabled = updateScheduleDay(schedule, 3, { isAvailable: true })
  assert.equal(enabled[2].dayOfWeek, 3)
  assert.equal(enabled[2].isAvailable, true)
  assert.equal(enabled[1].isAvailable, true)
  const changedTime = updateScheduleDay(enabled, 3, { startTime: '08:30', endTime: '12:00' })
  assert.equal(changedTime[2].startTime, '08:30')
  assert.equal(schedule[2].startTime, null)
  const disabled = updateScheduleDay(changedTime, 3, { isAvailable: false })
  assert.equal(toDoctorSchedulePayload(disabled)[2].startTime, null)
  assert.equal(toDoctorSchedulePayload(disabled)[2].endTime, null)
})

test('schedule validation reports missing and invalid times and requires a later end time', () => {
  const schedule = savedSchedule()
  const enabledWithMissingTimes = updateScheduleDay(schedule, 3, { isAvailable: true })
  assert.match(validateScheduleDraft(enabledWithMissingTimes)[3], /enter a valid start and end time/)

  const invalidFormat = updateScheduleDay(schedule, 1, { startTime: '9:00' })
  assert.match(validateScheduleDraft(invalidFormat)[1], /HH:mm format/)

  const invalidOrder = updateScheduleDay(schedule, 2, { startTime: '16:30', endTime: '09:30' })
  assert.match(validateScheduleDraft(invalidOrder)[2], /end time must be later/)

  const valid = updateScheduleDay(schedule, 2, { startTime: '08:30', endTime: '09:30' })
  assert.deepEqual(validateScheduleDraft(valid), {})
})

test('schedule PUT sends exactly seven camelCase entries and accepts the saved response', async t => {
  let request
  const draft = updateScheduleDay(savedSchedule(), 3, {
    isAvailable: true,
    startTime: '08:00',
    endTime: '11:00',
  })
  const expected = toDoctorSchedulePayload(draft)
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ schedule: expected }), { status: 200 })
  })
  const result = await saveDoctorSchedule(expected)
  assert.equal(request.url, '/api/doctor/schedule')
  assert.equal(request.options.method, 'PUT')
  const body = JSON.parse(request.options.body)
  assert.deepEqual(Object.keys(body), ['schedule'])
  assert.equal(body.schedule.length, 7)
  assert.deepEqual(Object.keys(body.schedule[0]), ['dayOfWeek', 'isAvailable', 'startTime', 'endTime'])
  assert.deepEqual(body.schedule, expected)
  assert.deepEqual(result, expected)
  assert.equal(result[2].isAvailable, true)
})

test('unavailable days are sent with null times and saved state clears unsaved changes', () => {
  const saved = savedSchedule()
  const localDisabled = updateScheduleDay(saved, 1, { isAvailable: false })
  const payload = toDoctorSchedulePayload(localDisabled)
  assert.deepEqual(payload[0], { dayOfWeek: 1, isAvailable: false, startTime: null, endTime: null })
  assert.equal(isScheduleDirty(localDisabled, saved), true)
  assert.equal(isScheduleDirty(payload, payload), false)
})

test('failed save preserves the draft and is not reported as saved by API helper', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ error: 'Internal Server Error' }),
    { status: 500 },
  ))
  await assert.rejects(saveDoctorSchedule(toDoctorSchedulePayload(savedSchedule())), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 500)
    return true
  })
  assert.equal(isScheduleDirty(updateScheduleDay(savedSchedule(), 1, { startTime: '10:00' }), savedSchedule()), true)
})

test('schedule save lock prevents duplicate concurrent submissions and releases after failure', async () => {
  const lock = { current: false }
  let calls = 0
  let release
  const pending = new Promise(resolve => { release = resolve })
  const first = runScheduleSaveExclusive(lock, async () => {
    calls += 1
    await pending
  })
  const second = await runScheduleSaveExclusive(lock, async () => { calls += 1 })
  assert.equal(second, false)
  assert.equal(calls, 1)
  release()
  assert.equal(await first, true)
  assert.equal(lock.current, false)
  await assert.rejects(runScheduleSaveExclusive(lock, async () => { throw new Error('failed') }), /failed/)
  assert.equal(lock.current, false)
})

test('pending Doctor schedule is managed privately without approval state in the request', async t => {
  let requestBody
  const schedule = toDoctorSchedulePayload(savedSchedule())
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requestBody = JSON.parse(options.body)
    return new Response(JSON.stringify({ schedule }), { status: 200 })
  })
  await saveDoctorSchedule(schedule)
  assert.deepEqual(Object.keys(requestBody), ['schedule'])
  assert.equal(JSON.stringify(requestBody).includes('approval'), false)
  assert.equal(JSON.stringify(requestBody).includes('directoryStatus'), false)
})
