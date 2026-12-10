import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDoctorDateAvailabilityService,
  DoctorDateAvailabilityError,
} from '../doctorDateAvailabilityService.js'
import { clinicDateTimeToUtcMs } from '../appointmentTime.js'

const FIXED_NOW_MS = clinicDateTimeToUtcMs('2026-12-01', '08:30')

function createFakeRepo({
  listResult = [],
  publishResult = null,
  updateResult = null,
  deleteResult = null,
} = {}) {
  return {
    async listOwnAvailabilities() {
      return listResult
    },
    async publishOwnAvailabilities(_userId, entries) {
      if (publishResult) return publishResult
      const out = []
      let id = 1
      for (const entry of entries) {
        for (const w of entry.windows) {
          out.push({ id: String(id++), availableDate: entry.availableDate, ...w })
        }
      }
      return { status: 'published', availabilities: out }
    },
    async updateOwnAvailability(_userId, id, { startTime, endTime }) {
      if (updateResult) return updateResult
      return { status: 'updated', availability: { id, availableDate: '2026-12-11', startTime, endTime } }
    },
    async deleteOwnAvailability(_userId, id) {
      if (deleteResult) return deleteResult
      return { status: 'deleted', id }
    },
  }
}

await test('publishOwnAvailabilities accepts single and multiple non-overlapping windows on specific dates', async () => {
  const service = createDoctorDateAvailabilityService({
    repository: createFakeRepo(),
    now: () => FIXED_NOW_MS,
  })

  const published = await service.publishOwnAvailabilities('55', [
    {
      availableDate: '2026-12-11',
      windows: [
        { startTime: '09:00', endTime: '12:00' },
        { startTime: '14:00', endTime: '17:00' },
      ],
    },
    {
      availableDate: '2026-12-22',
      windows: [{ startTime: '10:00', endTime: '13:00' }],
    },
  ])

  assert.equal(published.length, 3)
  assert.equal(published[0].availableDate, '2026-12-11')
  assert.equal(published[2].availableDate, '2026-12-22')
})

await test('publishOwnAvailabilities rejects overlapping windows on the same date and DB overlap conflicts', async () => {
  const service = createDoctorDateAvailabilityService({
    repository: createFakeRepo(),
    now: () => FIXED_NOW_MS,
  })

  await assert.rejects(
    () => service.publishOwnAvailabilities('55', [
      {
        availableDate: '2026-12-11',
        windows: [
          { startTime: '09:00', endTime: '12:00' },
          { startTime: '11:30', endTime: '14:00' },
        ],
      },
    ]),
    err => err instanceof DoctorDateAvailabilityError && err.status === 400 && err.code === 'overlapping_windows'
  )

  const conflictService = createDoctorDateAvailabilityService({
    repository: createFakeRepo({
      publishResult: { status: 'overlap_conflict', availableDate: '2026-12-11', startTime: '09:00', endTime: '12:00' },
    }),
    now: () => FIXED_NOW_MS,
  })

  await assert.rejects(
    () => conflictService.publishOwnAvailabilities('55', [
      { availableDate: '2026-12-11', windows: [{ startTime: '09:00', endTime: '12:00' }] },
    ]),
    err => err instanceof DoctorDateAvailabilityError && err.status === 409 && err.code === 'overlap_conflict'
  )
})

await test('publishOwnAvailabilities enforces 60-day horizon and rejects past dates', async () => {
  const service = createDoctorDateAvailabilityService({
    repository: createFakeRepo(),
    now: () => FIXED_NOW_MS,
  })

  await assert.rejects(
    () => service.publishOwnAvailabilities('55', [
      { availableDate: '2026-11-30', windows: [{ startTime: '09:00', endTime: '12:00' }] },
    ]),
    err => err instanceof DoctorDateAvailabilityError && err.status === 400 && err.code === 'date_out_of_horizon'
  )

  await assert.rejects(
    () => service.publishOwnAvailabilities('55', [
      { availableDate: '2027-02-01', windows: [{ startTime: '09:00', endTime: '12:00' }] },
    ]),
    err => err instanceof DoctorDateAvailabilityError && err.status === 400 && err.code === 'date_out_of_horizon'
  )
})

await test('updateOwnAvailability and deleteOwnAvailability reject changes that invalidate active appointments', async () => {
  const service = createDoctorDateAvailabilityService({
    repository: createFakeRepo({
      updateResult: { status: 'has_active_appointments', availableDate: '2026-12-11' },
      deleteResult: { status: 'has_active_appointments', availableDate: '2026-12-11' },
    }),
    now: () => FIXED_NOW_MS,
  })

  await assert.rejects(
    () => service.updateOwnAvailability('55', '10', { startTime: '10:00', endTime: '12:00' }),
    err => err instanceof DoctorDateAvailabilityError && err.status === 409 && err.code === 'has_active_appointments'
  )

  await assert.rejects(
    () => service.deleteOwnAvailability('55', '10'),
    err => err instanceof DoctorDateAvailabilityError && err.status === 409 && err.code === 'has_active_appointments'
  )
})
