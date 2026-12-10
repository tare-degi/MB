import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPublishPayload,
  selectDatesByWeekdays,
  validateTimeWindows,
} from '../src/components/doctor/doctorDateAvailabilityModel.js'

await test('selectDatesByWeekdays selects only explicit dates in range without creating recurring rules', () => {
  const pool = ['2026-12-11', '2026-12-12', '2026-12-18', '2026-12-25', '2027-02-05']
  // Friday = 5
  const fridays = selectDatesByWeekdays(pool, [5], {
    minDate: '2026-12-01',
    maxDate: '2027-01-30',
  })
  assert.deepEqual(fridays, ['2026-12-11', '2026-12-18', '2026-12-25'])
})

await test('validateTimeWindows supports multiple non-overlapping windows and rejects overlaps', () => {
  assert.equal(
    validateTimeWindows([
      { startTime: '09:00', endTime: '12:00' },
      { startTime: '14:00', endTime: '17:00' },
    ]),
    ''
  )

  assert.match(
    validateTimeWindows([
      { startTime: '09:00', endTime: '12:00' },
      { startTime: '11:30', endTime: '14:00' },
    ]),
    /overlap/i
  )
})

await test('buildPublishPayload includes only explicitly selected dates', () => {
  const payload = buildPublishPayload(
    ['2026-12-11', '2026-12-15'],
    [{ startTime: '09:00', endTime: '12:00' }]
  )
  assert.equal(payload.length, 2)
  assert.equal(payload[0].availableDate, '2026-12-11')
  assert.equal(payload[1].availableDate, '2026-12-15')
})
