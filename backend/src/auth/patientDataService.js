/** Exposes only the authenticated patient's own profile and appointment rows. */
export function createPatientDataService({ repository } = {}) {
  if (!repository || typeof repository.findPatientProfile !== 'function'
    || typeof repository.listPatientAppointments !== 'function') {
    throw new TypeError('A patient data repository is required.')
  }

  return Object.freeze({
    async getProfile(userId) {
      const row = await repository.findPatientProfile(userId)
      if (!row) return null
      return Object.freeze({
        id: String(row.id),
        fullName: `${row.first_name} ${row.last_name}`.trim(),
        email: row.email,
        phone: row.phone ?? null,
        status: row.status,
        emailVerifiedAt: row.email_verified_at,
        accountCreatedAt: row.account_created_at,
        dateOfBirth: row.date_of_birth,
        gender: row.gender,
        address: row.address,
      })
    },

    async listAppointments(userId) {
      const rows = await repository.listPatientAppointments(userId)
      return rows.map(row => Object.freeze({
        id: String(row.id),
        scheduledDate: row.scheduled_date,
        scheduledTime: row.scheduled_time,
        durationMinutes: row.duration_minutes,
        visitType: row.visit_type,
        consultationMode: row.consultation_mode,
        reason: row.reason,
        status: row.status,
        reference: row.reference,
        createdAt: row.created_at,
        reviewed: row.reviewed === true,
        doctor: Object.freeze({
          id: String(row.doctor_id),
          name: [row.doctor_title, row.doctor_first_name, row.doctor_last_name]
            .filter(value => typeof value === 'string' && value.trim())
            .join(' '),
          specialty: row.specialty ?? null,
          practiceLocation: row.doctor_practice_location ?? null,
        }),
      }))
    },
  })
}

export default createPatientDataService
