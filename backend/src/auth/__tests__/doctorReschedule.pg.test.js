import test from 'node:test'
import assert from 'node:assert/strict'
import { pool, closePool } from '../../db/pool.js'
import { addCalendarDays, getClinicNow } from '../appointmentTime.js'
import { createAuthRepository } from '../authRepository.js'
import { createAuditService } from '../auditService.js'
import { createPatientNotificationRepository } from '../patientNotificationRepository.js'
import { createPatientNotificationService } from '../patientNotificationService.js'
import { createOfferRepository } from '../offerRepository.js'
import { createOfferService } from '../offerService.js'
import { createOfferBookingRepository } from '../offerBookingRepository.js'
import { createOfferBookingService } from '../offerBookingService.js'
import { createDoctorAppointmentRepository } from '../doctorAppointmentRepository.js'
import {
  createDoctorAppointmentService,
  DoctorAppointmentError,
} from '../doctorAppointmentService.js'

await test('PostgreSQL integration (carepoint_migration_test): Stage 6 doctor rescheduling, offer provenance, concurrency, and rollback', async () => {
  const dbCheck = await pool.query('SELECT current_database() AS db')
  assert.equal(dbCheck.rows[0].db, 'carepoint_migration_test')

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const createdUserIds = []

  try {
    const insertUser = async (email, role) => {
      const { rows } = await pool.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, role, status)
        VALUES ($1, repeat('x', 60), 'Stage6', 'Tester', $2, 'active')
        RETURNING id::text AS id
      `, [email, role])
      createdUserIds.push(rows[0].id)
      return rows[0].id
    }

    const doctorId = await insertUser(`s6_doc_${suffix}@test.local`, 'doctor')
    const { rows: [dpRow] } = await pool.query(`
      INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
      VALUES ($1, 'approved', now(), 'available')
      RETURNING id::text AS id
    `, [doctorId])
    const otherDoctorId = await insertUser(`s6_doc2_${suffix}@test.local`, 'doctor')
    await pool.query(`
      INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
      VALUES ($1, 'approved', now(), 'available')
    `, [otherDoctorId])

    const patientId = await insertUser(`s6_pat_${suffix}@test.local`, 'patient')
    const patient2Id = await insertUser(`s6_pat2_${suffix}@test.local`, 'patient')

    const clinicToday = getClinicNow(Date.now()).date
    const d1 = addCalendarDays(clinicToday, 3)
    const d2 = addCalendarDays(clinicToday, 4)
    const d3 = addCalendarDays(clinicToday, 5)
    const dUnavail = addCalendarDays(clinicToday, 6)

    // Publish doctor_date_availabilities for d1, d2, d3 (NOT dUnavail)
    await pool.query(`
      INSERT INTO doctor_date_availabilities (doctor_id, available_date, start_time, end_time)
      VALUES ($1, $2::date, '09:00', '12:00'),
             ($1, $3::date, '09:00', '12:00'),
             ($1, $4::date, '09:00', '12:00')
    `, [dpRow.id, d1, d2, d3])

    const authRepo = createAuthRepository({ pool })
    const auditService = createAuditService({ repository: authRepo })
    const notifService = createPatientNotificationService({
      repository: createPatientNotificationRepository({ pool }),
    })
    const offerService = createOfferService({
      repository: createOfferRepository({ pool }),
      patientNotificationService: notifService,
      auditService,
    })
    const offerBookingService = createOfferBookingService({
      repository: createOfferBookingRepository({ pool }),
      patientNotificationService: notifService,
      auditService,
    })
    const docApptRepo = createDoctorAppointmentRepository({ pool })
    const docApptService = createDoctorAppointmentService({
      repository: docApptRepo,
      patientNotificationService: notifService,
      auditService,
    })

    // 1. Create & publish offer on d1 09:00, then book it as Patient
    const draft = await offerService.createOffer({
      doctorId,
      patientId,
      slots: [{ scheduledDate: d1, scheduledTime: '09:00' }],
    })
    const published = await offerService.publishOffer({ doctorId, offerId: draft.id })
    const offerAppt = await offerBookingService.bookOfferSlot({
      patientId,
      offerId: published.id,
      slotId: published.slots[0].id,
    })

    // Confirm offerAppt so we test rescheduling a 'confirmed' offer-booked appointment
    await pool.query("UPDATE appointments SET status = 'confirmed' WHERE id = $1", [offerAppt.id])

    // 2. Non-owning doctor receives 404
    await assert.rejects(
      docApptService.rescheduleAppointment({
        doctorId: otherDoctorId,
        appointmentId: offerAppt.id,
        scheduledDate: d2,
        scheduledTime: '10:00',
      }),
      err => err instanceof DoctorAppointmentError && err.status === 404
    )

    // 3. Outside doctor_date_availabilities rejected cleanly
    await assert.rejects(
      docApptService.rescheduleAppointment({
        doctorId,
        appointmentId: offerAppt.id,
        scheduledDate: dUnavail,
        scheduledTime: '10:00',
      }),
      err => err instanceof DoctorAppointmentError && err.status === 409 && err.code === 'slot_outside_schedule'
    )

    // 4. Reschedule offer-booked appointment to d2 10:00 (not an offer slot)
    const res1 = await docApptService.rescheduleAppointment({
      doctorId,
      appointmentId: offerAppt.id,
      scheduledDate: d2,
      scheduledTime: '10:00',
      reason: 'Moved to Tuesday morning',
    })
    assert.equal(res1.originalAppointmentId, offerAppt.id)
    assert.equal(res1.appointment.rescheduledFromAppointmentId, offerAppt.id)
    assert.equal(res1.appointment.offerId, null)
    assert.equal(res1.appointment.offerSlotId, null)
    assert.equal(res1.appointment.scheduledDate, d2)
    assert.equal(res1.appointment.scheduledTime, '10:00')
    assert.equal(res1.appointment.status, 'pending')

    const { rows: [origAfter] } = await pool.query(
      'SELECT status FROM appointments WHERE id = $1',
      [offerAppt.id]
    )
    assert.equal(origAfter.status, 'rescheduled')

    const { rows: reschedNotifs } = await pool.query(
      "SELECT type, appointment_id::text AS appointment_id FROM patient_notifications WHERE idempotency_key = $1",
      [`appointment_rescheduled:${offerAppt.id}`]
    )
    assert.equal(reschedNotifs.length, 1)
    assert.equal(reschedNotifs[0].type, 'appointment_rescheduled')
    assert.equal(reschedNotifs[0].appointment_id, res1.appointment.id)

    // 5. Duplicate reschedule on already-rescheduled original is rejected
    await assert.rejects(
      docApptService.rescheduleAppointment({
        doctorId,
        appointmentId: offerAppt.id,
        scheduledDate: d3,
        scheduledTime: '11:00',
      }),
      err => err instanceof DoctorAppointmentError && err.status === 409
    )

    // 6. Overlap conflict (23P01 handled via savepoint) leaves pending replacement untouched
    //    Insert an appointment for patient2 at d3 09:00, then try to reschedule res1.appointment to d3 09:00
    const { rows: [blockingAppt] } = await pool.query(`
      INSERT INTO appointments (
        patient_id, doctor_id, scheduled_date, scheduled_time, duration_minutes,
        visit_type, consultation_mode, reason, status, reference
      )
      VALUES ($1, $2, $3::date, '09:00'::time, 30, 'first_visit', 'in_person', 'Block', 'confirmed', $4)
      RETURNING id::text AS id
    `, [patient2Id, doctorId, d3, `CP-BLK-${suffix}`])

    await assert.rejects(
      docApptService.rescheduleAppointment({
        doctorId,
        appointmentId: res1.appointment.id,
        scheduledDate: d3,
        scheduledTime: '09:00',
      }),
      err => err instanceof DoctorAppointmentError && err.status === 409 && err.code === 'slot_conflict'
    )
    const { rows: [stillPending] } = await pool.query(
      'SELECT status FROM appointments WHERE id = $1',
      [res1.appointment.id]
    )
    assert.equal(stillPending.status, 'pending')

    // 7. Notification failure rolls back replacement AND keeps original pending
    const failingService = createDoctorAppointmentService({
      repository: docApptRepo,
      patientNotificationService: {
        async createNotificationOnClient() {
          throw new Error('Simulated notification failure')
        },
      },
    })
    await assert.rejects(
      failingService.rescheduleAppointment({
        doctorId,
        appointmentId: res1.appointment.id,
        scheduledDate: d3,
        scheduledTime: '10:00',
      }),
      /Simulated notification failure/
    )
    const { rows: [afterFailOrig] } = await pool.query(
      'SELECT status FROM appointments WHERE id = $1',
      [res1.appointment.id]
    )
    assert.equal(afterFailOrig.status, 'pending')
    const { rows: orphanRepl } = await pool.query(
      'SELECT id FROM appointments WHERE rescheduled_from_appointment_id = $1',
      [res1.appointment.id]
    )
    assert.equal(orphanRepl.length, 0)

    // 8. Concurrent rescheduling attempts on res1.appointment.id -> exactly 1 wins
    const conc = await Promise.allSettled([
      docApptService.rescheduleAppointment({
        doctorId,
        appointmentId: res1.appointment.id,
        scheduledDate: d3,
        scheduledTime: '10:00',
      }),
      docApptService.rescheduleAppointment({
        doctorId,
        appointmentId: res1.appointment.id,
        scheduledDate: d3,
        scheduledTime: '11:00',
      }),
    ])
    assert.equal(conc.filter(r => r.status === 'fulfilled').length, 1)
    assert.equal(conc.filter(r => r.status === 'rejected').length, 1)

    // 9. Cancelled appointment cannot be rescheduled
    await pool.query("UPDATE appointments SET status = 'cancelled', cancelled_at = now() WHERE id = $1", [blockingAppt.id])
    await assert.rejects(
      docApptService.rescheduleAppointment({
        doctorId,
        appointmentId: blockingAppt.id,
        scheduledDate: d3,
        scheduledTime: '11:30',
      }),
      err => err instanceof DoctorAppointmentError && err.status === 409 && err.code === 'invalid_status'
    )
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM auth_audit_log WHERE user_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM patient_notifications WHERE patient_id = ANY($1::bigint[])', [createdUserIds])
      // Delete replacement appointments before originals due to ON DELETE RESTRICT
      await pool.query(
        'DELETE FROM appointments WHERE (patient_id = ANY($1::bigint[]) OR doctor_id = ANY($1::bigint[])) AND rescheduled_from_appointment_id IS NOT NULL',
        [createdUserIds]
      )
      await pool.query(
        'DELETE FROM appointments WHERE patient_id = ANY($1::bigint[]) OR doctor_id = ANY($1::bigint[])',
        [createdUserIds]
      )
      await pool.query(`
        DELETE FROM appointment_offer_slots
         WHERE offer_id IN (SELECT id FROM appointment_offers WHERE doctor_id = ANY($1::bigint[]))
      `, [createdUserIds])
      await pool.query('DELETE FROM appointment_offers WHERE doctor_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM doctor_date_availabilities WHERE doctor_id IN (SELECT id FROM doctor_profiles WHERE user_id = ANY($1::bigint[]))', [createdUserIds])
      await pool.query('DELETE FROM doctor_profiles WHERE user_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [createdUserIds])
    }
    await closePool()
  }
})
