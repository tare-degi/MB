import { randomBytes } from 'node:crypto'
import {
  SLOT_DURATION_MINUTES,
  timeToMinutes,
} from './appointmentTime.js'

const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

export function normalizeBigIntId(value, label = 'ID') {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = BigInt(value)
  else throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)

  if (id < 1n || id > MAX_DATABASE_ID) {
    throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  }
  return id.toString()
}

export function generateAppointmentReference() {
  return `CP-${Date.now()}-${randomBytes(3).toString('hex').toUpperCase()}`
}

export function formatDateValue(value) {
  if (value instanceof Date) {
    const y = value.getUTCFullYear()
    const m = String(value.getUTCMonth() + 1).padStart(2, '0')
    const d = String(value.getUTCDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return typeof value === 'string' ? value.slice(0, 10) : String(value ?? '')
}

export function formatTimeValue(value) {
  return typeof value === 'string' ? value.slice(0, 5) : ''
}

/**
 * Verifies on the caller's transaction client that `scheduledTime` falls on
 * a 30-minute boundary inside at least one `doctor_date_availabilities` window.
 */
export async function isSlotWithinDateAvailabilityOnClient(
  client,
  { doctorProfileId, scheduledDate, scheduledTime }
) {
  const { rows: windowRows } = await client.query(`
    SELECT start_time, end_time
      FROM doctor_date_availabilities
     WHERE doctor_id = $1
       AND available_date = $2::date
     ORDER BY start_time ASC
     FOR SHARE
  `, [doctorProfileId, scheduledDate])

  if (windowRows.length === 0) {
    return false
  }

  const requestedMin = timeToMinutes(scheduledTime)
  return windowRows.some(win => {
    const startMin = timeToMinutes(formatTimeValue(win.start_time))
    const endMin = timeToMinutes(formatTimeValue(win.end_time))
    return (
      requestedMin >= startMin
      && requestedMin + SLOT_DURATION_MINUTES <= endMin
      && (requestedMin - startMin) % SLOT_DURATION_MINUTES === 0
    )
  })
}

/**
 * Shared transaction-aware pending appointment writer (Design B).
 *
 * Callers:
 * - Legacy Patient booking: `patientAppointmentRepository.createAppointment` (`requireDateAvailability: true`).
 * - Future Stage 4 offer booking: `appointmentOfferRepository` (`offerId`, `offerSlotId`, `requireDateAvailability: false`).
 * - Future Stage 7 Doctor rescheduling: `doctorAppointmentRepository.rescheduleAppointment` (`rescheduledFromAppointmentId`).
 *
 * Never acquires a pool connection or starts/commits/rolls back a transaction.
 */
export async function insertPendingAppointmentOnClient(
  client,
  {
    patientId,
    doctorId,
    specialtyId = null,
    scheduledDate,
    scheduledTime,
    visitType,
    consultationMode,
    reason,
    offerId = null,
    offerSlotId = null,
    rescheduledFromAppointmentId = null,
    requireDateAvailability = false,
    afterCreate = null,
  } = {}
) {
  if (!client || typeof client.query !== 'function') {
    throw new TypeError('A PostgreSQL transaction client with query() is required.')
  }

  const normalizedPatientId = normalizeBigIntId(patientId, 'Patient ID')
  const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
  const normalizedSpecialtyId = specialtyId !== null && specialtyId !== undefined
    ? normalizeBigIntId(specialtyId, 'Specialty ID')
    : null
  const normalizedOfferId = offerId !== null && offerId !== undefined
    ? normalizeBigIntId(offerId, 'Offer ID')
    : null
  const normalizedOfferSlotId = offerSlotId !== null && offerSlotId !== undefined
    ? normalizeBigIntId(offerSlotId, 'Offer Slot ID')
    : null
  const normalizedRescheduledFromId = rescheduledFromAppointmentId !== null && rescheduledFromAppointmentId !== undefined
    ? normalizeBigIntId(rescheduledFromAppointmentId, 'Original Appointment ID')
    : null

  if ((normalizedOfferId === null) !== (normalizedOfferSlotId === null)) {
    throw new TypeError('offerId and offerSlotId must both be provided or both be null.')
  }
  if (normalizedOfferId !== null && requireDateAvailability) {
    throw new TypeError('Offer-based appointments must not require doctor_date_availabilities.')
  }

  // 1. Lock participating user rows in deterministic ID order before doctor_profiles.
  const userIdsToLock = normalizedPatientId === normalizedDoctorId
    ? [normalizedPatientId]
    : [normalizedPatientId, normalizedDoctorId].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1))

  const { rows: userRows } = await client.query(`
    SELECT id::text AS id, role, status
      FROM users
     WHERE id = ANY($1::bigint[])
     ORDER BY id ASC
     FOR SHARE
  `, [userIdsToLock])

  const patientRow = userRows.find(r => r.id === normalizedPatientId)
  if (!patientRow || patientRow.role !== 'patient' || patientRow.status !== 'active') {
    return { status: 'patient_ineligible' }
  }

  const doctorUserRow = userRows.find(r => r.id === normalizedDoctorId)
  if (!doctorUserRow || doctorUserRow.role !== 'doctor' || doctorUserRow.status !== 'active') {
    return { status: 'doctor_unavailable' }
  }

  // 2. Lock and verify doctor profile eligibility.
  const { rows: doctorRows } = await client.query(`
    SELECT id::text AS doctor_profile_id
      FROM doctor_profiles
     WHERE user_id = $1
       AND approval_status = 'approved'
       AND directory_status = 'available'
     LIMIT 1
     FOR SHARE
  `, [normalizedDoctorId])

  if (doctorRows.length === 0) {
    return { status: 'doctor_unavailable' }
  }
  const doctorProfileId = doctorRows[0].doctor_profile_id

  // 3. Validate specialty for this doctor (or fall back to primary specialty).
  let resolvedSpecialtyId = null
  if (normalizedSpecialtyId !== null) {
    const { rows: specRows } = await client.query(`
      SELECT specialty_id::text AS specialty_id
        FROM doctor_specialties
       WHERE doctor_id = $1
         AND specialty_id = $2
       LIMIT 1
    `, [doctorProfileId, normalizedSpecialtyId])
    if (specRows.length === 0) {
      return { status: 'invalid_specialty' }
    }
    resolvedSpecialtyId = specRows[0].specialty_id
  } else {
    const { rows: primarySpecRows } = await client.query(`
      SELECT specialty_id::text AS specialty_id
        FROM doctor_specialties
       WHERE doctor_id = $1
       ORDER BY is_primary DESC, specialty_id ASC
       LIMIT 1
    `, [doctorProfileId])
    resolvedSpecialtyId = primarySpecRows[0]?.specialty_id ?? null
  }

  // 4. Verify published date availability when required (legacy booking & off-offer reschedule).
  if (requireDateAvailability) {
    const withinSchedule = await isSlotWithinDateAvailabilityOnClient(client, {
      doctorProfileId,
      scheduledDate,
      scheduledTime,
    })
    if (!withinSchedule) {
      return { status: 'slot_outside_schedule' }
    }
  }

  // 5. Defense-in-depth validation when creating an offer-based appointment.
  if (normalizedOfferId !== null) {
    const { rows: offerRows } = await client.query(`
      SELECT id::text AS id,
             doctor_id::text AS doctor_id,
             patient_id::text AS patient_id,
             status,
             expires_at
        FROM appointment_offers
       WHERE id = $1
       LIMIT 1
    `, [normalizedOfferId])

    const offer = offerRows[0]
    if (!offer || offer.doctor_id !== normalizedDoctorId || offer.patient_id !== normalizedPatientId) {
      return { status: 'offer_not_found' }
    }
    if (offer.status !== 'published' || (offer.expires_at !== null && new Date(offer.expires_at).getTime() <= Date.now())) {
      return { status: 'offer_unavailable' }
    }

    const { rows: slotRows } = await client.query(`
      SELECT id::text AS id,
             status,
             scheduled_date,
             scheduled_time,
             duration_minutes
        FROM appointment_offer_slots
       WHERE id = $1
         AND offer_id = $2
       LIMIT 1
    `, [normalizedOfferSlotId, normalizedOfferId])

    const slot = slotRows[0]
    if (!slot || slot.status !== 'available') {
      return { status: 'offer_slot_unavailable' }
    }
    if (
      formatDateValue(slot.scheduled_date) !== scheduledDate
      || formatTimeValue(slot.scheduled_time) !== scheduledTime
      || Number(slot.duration_minutes) !== SLOT_DURATION_MINUTES
    ) {
      return { status: 'offer_slot_mismatch' }
    }
  }

  // 6. Duplicate submission check by the same patient for the same slot.
  const { rows: dupRows } = await client.query(`
    SELECT id::text AS id
      FROM appointments
     WHERE patient_id = $1
       AND doctor_id = $2
       AND scheduled_date = $3::date
       AND scheduled_time = $4::time
       AND status IN ('pending', 'confirmed')
     LIMIT 1
  `, [normalizedPatientId, normalizedDoctorId, scheduledDate, scheduledTime])

  if (dupRows.length > 0) {
    return { status: 'duplicate_booking' }
  }

  // 7. Insert pending appointment; map DB uniqueness/exclusion conflicts cleanly.
  const reference = generateAppointmentReference()
  const includeExtendedCols = normalizedOfferId !== null || normalizedRescheduledFromId !== null

  const insertSql = includeExtendedCols
    ? `
      INSERT INTO appointments (
        patient_id,
        doctor_id,
        specialty_id,
        scheduled_date,
        scheduled_time,
        duration_minutes,
        visit_type,
        consultation_mode,
        reason,
        status,
        reference,
        offer_id,
        offer_slot_id,
        rescheduled_from_appointment_id
      )
      VALUES ($1, $2, $3, $4::date, $5::time, $6, $7, $8, $9, 'pending', $10, $11, $12, $13)
      RETURNING id::text AS id,
                patient_id::text AS patient_id,
                doctor_id::text AS doctor_id,
                specialty_id::text AS specialty_id,
                scheduled_date,
                scheduled_time,
                duration_minutes,
                visit_type,
                consultation_mode,
                reason,
                status,
                reference,
                offer_id::text AS offer_id,
                offer_slot_id::text AS offer_slot_id,
                rescheduled_from_appointment_id::text AS rescheduled_from_appointment_id,
                created_at
    `
    : `
      INSERT INTO appointments (
        patient_id,
        doctor_id,
        specialty_id,
        scheduled_date,
        scheduled_time,
        duration_minutes,
        visit_type,
        consultation_mode,
        reason,
        status,
        reference
      )
      VALUES ($1, $2, $3, $4::date, $5::time, $6, $7, $8, $9, 'pending', $10)
      RETURNING id::text AS id,
                patient_id::text AS patient_id,
                doctor_id::text AS doctor_id,
                specialty_id::text AS specialty_id,
                scheduled_date,
                scheduled_time,
                duration_minutes,
                visit_type,
                consultation_mode,
                reason,
                status,
                reference,
                created_at
    `

  const insertParams = [
    normalizedPatientId,
    normalizedDoctorId,
    resolvedSpecialtyId,
    scheduledDate,
    scheduledTime,
    SLOT_DURATION_MINUTES,
    visitType,
    consultationMode,
    reason,
    reference,
  ]
  if (includeExtendedCols) {
    insertParams.push(normalizedOfferId, normalizedOfferSlotId, normalizedRescheduledFromId)
  }

  let insertedRow
  try {
    const { rows } = await client.query(insertSql, insertParams)
    insertedRow = rows[0]
  } catch (error) {
    if (
      error?.code === '23505'
      && error?.constraint === 'appointments_one_original_per_offer_slot_idx'
    ) {
      return { status: 'slot_already_booked' }
    }
    if (
      error?.code === '23P01'
      && error?.constraint === 'appointments_no_overlap'
    ) {
      return { status: 'slot_conflict' }
    }
    throw error
  }

  const appointment = {
    id: insertedRow.id,
    patientId: insertedRow.patient_id,
    doctorId: insertedRow.doctor_id,
    specialtyId: insertedRow.specialty_id ?? null,
    scheduledDate: formatDateValue(insertedRow.scheduled_date),
    scheduledTime: formatTimeValue(insertedRow.scheduled_time),
    durationMinutes: Number(insertedRow.duration_minutes),
    visitType: insertedRow.visit_type,
    consultationMode: insertedRow.consultation_mode,
    reason: insertedRow.reason,
    status: insertedRow.status,
    reference: insertedRow.reference,
    createdAt: insertedRow.created_at,
  }
  if (includeExtendedCols) {
    appointment.offerId = insertedRow.offer_id ?? null
    appointment.offerSlotId = insertedRow.offer_slot_id ?? null
    appointment.rescheduledFromAppointmentId = insertedRow.rescheduled_from_appointment_id ?? null
  }

  if (typeof afterCreate === 'function') {
    await afterCreate(appointment, client)
  }

  return { status: 'created', appointment }
}
