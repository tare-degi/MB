import { apiGet, apiPatch, apiPost } from './client.js'

const APPOINTMENTS_PATH = '/api/doctor/appointments'

function normalizeAppointment(value) {
  if (!value || typeof value !== 'object') return null
  return {
    appointmentId: value.appointmentId ?? value.appointment_id,
    patientId: value.patientId ?? value.patient_id,
    patientName: value.patientName ?? value.patient_name,
    patientEmail: value.patientEmail ?? value.patient_email,
    specialtyId: value.specialtyId ?? value.specialty_id ?? null,
    specialtyName: value.specialtyName ?? value.specialty_name ?? null,
    scheduledDate: value.scheduledDate ?? value.scheduled_date,
    scheduledTime: value.scheduledTime ?? value.scheduled_time,
    durationMinutes: value.durationMinutes ?? value.duration_minutes,
    visitType: value.visitType ?? value.visit_type,
    consultationMode: value.consultationMode ?? value.consultation_mode,
    reason: value.reason,
    status: value.status,
    reference: value.reference,
    cancelledAt: value.cancelledAt ?? value.cancelled_at ?? null,
    cancellationReason: value.cancellationReason ?? value.cancellation_reason ?? null,
    createdAt: value.createdAt ?? value.created_at,
    updatedAt: value.updatedAt ?? value.updated_at,
  }
}

export function fetchDoctorAppointments({ status = null, from = null, to = null, search = null } = {}) {
  let url = APPOINTMENTS_PATH
  const params = []
  if (status) params.push(`status=${encodeURIComponent(status)}`)
  if (from) params.push(`from=${encodeURIComponent(from)}`)
  if (to) params.push(`to=${encodeURIComponent(to)}`)
  if (search) params.push(`search=${encodeURIComponent(search)}`)
  if (params.length) url += `?${params.join('&')}`
  return apiGet(url).then(payload => {
    if (!payload || !Array.isArray(payload.appointments)) {
      throw new Error('The appointments endpoint did not return a list.')
    }
    return payload.appointments.map(normalizeAppointment)
  })
}

export function fetchDoctorAppointment(appointmentId) {
  return apiGet(`${APPOINTMENTS_PATH}/${encodeURIComponent(appointmentId)}`).then(payload => {
    if (!payload || !payload.appointment) {
      throw new Error('The appointment endpoint did not return an appointment.')
    }
    return normalizeAppointment(payload.appointment)
  })
}

export function updateDoctorAppointmentStatus(appointmentId, status, { reason = null } = {}) {
  return apiPatch(`${APPOINTMENTS_PATH}/${encodeURIComponent(appointmentId)}/status`, {
    status,
    reason: reason ?? undefined,
  }).then(payload => {
    if (!payload || typeof payload.status !== 'string') {
      throw new Error('The appointment status endpoint did not return a status.')
    }
    return payload
  })
}

export function rescheduleDoctorAppointment(appointmentId, { scheduledDate, scheduledTime, reason = null } = {}) {
  if (!appointmentId || (typeof appointmentId !== 'string' && typeof appointmentId !== 'number')) {
    return Promise.reject(new Error('An appointment ID is required.'))
  }
  const dateStr = typeof scheduledDate === 'string' ? scheduledDate.trim() : ''
  const timeStr = typeof scheduledTime === 'string' ? scheduledTime.trim() : ''
  if (!dateStr || !timeStr) {
    return Promise.reject(new Error('Scheduled date and time are required.'))
  }

  const body = {
    scheduledDate: dateStr,
    scheduledTime: timeStr,
  }
  if (typeof reason === 'string' && reason.trim()) {
    body.reason = reason.trim()
  }

  return apiPost(`${APPOINTMENTS_PATH}/${encodeURIComponent(String(appointmentId))}/reschedule`, body).then(payload => {
    if (!payload
      || typeof payload.originalAppointmentId !== 'string'
      || !payload.appointment
      || typeof payload.appointment !== 'object'
      || typeof payload.appointment.id !== 'string') {
      throw new Error('The reschedule endpoint did not return a valid appointment.')
    }
    return payload
  })
}
