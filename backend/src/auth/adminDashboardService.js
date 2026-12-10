const DEFAULT_MONTHS = 6
const MIN_MONTHS = 1
const MAX_MONTHS = 24
const RECENT_LIMIT = 6
const SPECIALTY_LIMIT = 10

const STATUS_ORDER = [
  'pending',
  'confirmed',
  'rejected',
  'rescheduled',
  'cancelled',
  'completed',
  'no_show',
]

const STATUS_LABELS = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  rescheduled: 'Rescheduled',
  cancelled: 'Cancelled',
  completed: 'Completed',
  no_show: 'No-show',
}

const ROLE_LABELS = {
  patient: 'Patient',
  doctor: 'Doctor',
}

export class AdminDashboardInputError extends Error {
  constructor(message = 'Dashboard period is invalid.') {
    super(message)
    this.name = 'AdminDashboardInputError'
  }
}

function parseMonths(value) {
  if (value === undefined) return DEFAULT_MONTHS
  if (typeof value === 'number') {
    if (Number.isSafeInteger(value) && value >= MIN_MONTHS && value <= MAX_MONTHS) {
      return value
    }
    throw new AdminDashboardInputError()
  }
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new AdminDashboardInputError()
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < MIN_MONTHS || parsed > MAX_MONTHS) {
    throw new AdminDashboardInputError()
  }
  return parsed
}

function toCount(value, label) {
  const number = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(number) || number < 0) {
    throw new Error(`Admin dashboard repository returned an invalid ${label} count.`)
  }
  return number
}

function toIsoString(value, label) {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  if (!Number.isFinite(date.getTime())) {
    throw new Error(`Admin dashboard repository returned an invalid ${label} date.`)
  }
  return date.toISOString()
}

function normalizeMonthRows(rows, valueKey) {
  if (!Array.isArray(rows)) {
    throw new Error('Admin dashboard repository returned invalid monthly data.')
  }
  return rows.map(row => {
    if (!row || typeof row.month !== 'string' || !/^\d{4}-\d{2}$/.test(row.month)) {
      throw new Error('Admin dashboard repository returned an invalid month key.')
    }
    return Object.freeze({
      month: row.month,
      value: toCount(row[valueKey], `${valueKey} monthly`),
    })
  })
}

function normalizeStatusRows(rows) {
  if (!Array.isArray(rows)) {
    throw new Error('Admin dashboard repository returned invalid appointment status data.')
  }
  const counts = new Map()
  for (const row of rows) {
    if (!row || typeof row.status !== 'string') {
      throw new Error('Admin dashboard repository returned an invalid appointment status.')
    }
    const current = counts.get(row.status) ?? 0
    counts.set(row.status, current + toCount(row.count, 'appointment status'))
  }

  return Object.freeze({
    total: [...counts.values()].reduce((sum, count) => sum + count, 0),
    byStatus: Object.freeze(Object.fromEntries(counts)),
    series: Object.freeze(STATUS_ORDER.map(status => Object.freeze({
      status,
      label: STATUS_LABELS[status],
      value: counts.get(status) ?? 0,
    }))),
  })
}

function normalizeSpecialtyRows(rows) {
  if (!Array.isArray(rows)) {
    throw new Error('Admin dashboard repository returned invalid specialty data.')
  }
  return Object.freeze(rows.map(row => {
    if (!row || typeof row.name !== 'string' || row.name.trim() === '') {
      throw new Error('Admin dashboard repository returned an invalid specialty name.')
    }
    return Object.freeze({
      label: row.name,
      value: toCount(row.appointment_count, 'specialty appointment'),
    })
  }))
}

function normalizeRecentAppointments(rows) {
  if (!Array.isArray(rows)) {
    throw new Error('Admin dashboard repository returned invalid recent appointment data.')
  }
  return Object.freeze(rows.map(row => {
    if (!row
      || typeof row.id !== 'string'
      || typeof row.reference !== 'string'
      || typeof row.status !== 'string'
      || typeof row.scheduled_date !== 'string'
      || typeof row.patient_name !== 'string'
      || typeof row.doctor_name !== 'string') {
      throw new Error('Admin dashboard repository returned an invalid recent appointment.')
    }
    return Object.freeze({
      id: row.id,
      reference: row.reference,
      status: row.status,
      statusLabel: STATUS_LABELS[row.status] ?? row.status,
      scheduledDate: row.scheduled_date,
      scheduledTime: row.scheduled_time ?? null,
      patientName: row.patient_name,
      doctorName: row.doctor_name,
      specialtyName: typeof row.specialty_name === 'string' ? row.specialty_name : null,
      createdAt: toIsoString(row.created_at, 'appointment creation'),
    })
  }))
}

function normalizeRecentRegistrations(rows) {
  if (!Array.isArray(rows)) {
    throw new Error('Admin dashboard repository returned invalid recent registration data.')
  }
  return Object.freeze(rows.map(row => {
    if (!row
      || typeof row.id !== 'string'
      || typeof row.first_name !== 'string'
      || typeof row.last_name !== 'string'
      || typeof row.email !== 'string'
      || typeof row.role !== 'string'
      || typeof row.status !== 'string') {
      throw new Error('Admin dashboard repository returned an invalid recent registration.')
    }
    return Object.freeze({
      id: row.id,
      name: `${row.first_name} ${row.last_name}`.trim(),
      email: row.email,
      role: row.role,
      roleLabel: ROLE_LABELS[row.role] ?? row.role,
      status: row.status,
      createdAt: toIsoString(row.created_at, 'registration'),
    })
  }))
}

export function createAdminDashboardService({ repository, now = () => new Date() } = {}) {
  if (!repository
    || typeof repository.getSummary !== 'function'
    || typeof repository.getAppointmentStatusCounts !== 'function'
    || typeof repository.getMonthlyAppointments !== 'function'
    || typeof repository.getMonthlyRegistrations !== 'function'
    || typeof repository.getPopularSpecialties !== 'function'
    || typeof repository.getRecentAppointments !== 'function'
    || typeof repository.getRecentRegistrations !== 'function') {
    throw new TypeError('A complete Admin Dashboard repository is required.')
  }
  if (typeof now !== 'function') {
    throw new TypeError('A clock function is required.')
  }

  return Object.freeze({
    async getDashboard({ months: rawMonths } = {}) {
      const months = parseMonths(rawMonths)

      const [
        summaryRow,
        statusRows,
        appointmentMonths,
        registrationMonths,
        specialtyRows,
        recentAppointmentRows,
        recentRegistrationRows,
      ] = await Promise.all([
        repository.getSummary(),
        repository.getAppointmentStatusCounts(),
        repository.getMonthlyAppointments({ months }),
        repository.getMonthlyRegistrations({ months }),
        repository.getPopularSpecialties({ limit: SPECIALTY_LIMIT }),
        repository.getRecentAppointments({ limit: RECENT_LIMIT }),
        repository.getRecentRegistrations({ limit: RECENT_LIMIT }),
      ])

      if (!summaryRow || typeof summaryRow !== 'object') {
        throw new Error('Admin dashboard repository returned an invalid summary.')
      }

      const totalPatients = toCount(summaryRow.total_patients, 'patient')
      const totalDoctors = toCount(summaryRow.total_doctors, 'doctor')
      const activeDoctors = toCount(summaryRow.active_doctors, 'active doctor')
      const unavailableOnly = toCount(summaryRow.unavailable_only_doctors, 'unavailable doctor')
      const onLeaveDoctors = toCount(summaryRow.on_leave_doctors, 'on-leave doctor')
      const pendingDoctors = toCount(summaryRow.pending_doctors, 'pending doctor')
      const totalSpecialties = toCount(summaryRow.total_specialties, 'specialty')

      const status = normalizeStatusRows(statusRows)
      const appointmentSeries = normalizeMonthRows(appointmentMonths, 'count')
      const patientSeries = normalizeMonthRows(registrationMonths, 'new_patients')
      const doctorSeries = normalizeMonthRows(registrationMonths, 'new_doctors')

      const availableDoctors = Math.max(
        0,
        totalDoctors - unavailableOnly - onLeaveDoctors,
      )

      const generatedAt = now()
      if (!(generatedAt instanceof Date) || !Number.isFinite(generatedAt.getTime())) {
        throw new Error('Admin dashboard clock returned an invalid date.')
      }

      return Object.freeze({
        generatedAt: generatedAt.toISOString(),
        periodMonths: months,
        summary: Object.freeze({
          totalPatients,
          totalDoctors,
          activeDoctors,
          unavailableDoctors: unavailableOnly + onLeaveDoctors,
          onLeaveDoctors,
          pendingDoctors,
          totalAppointments: status.total,
          completedAppointments: status.byStatus.completed ?? 0,
          cancelledAppointments: status.byStatus.cancelled ?? 0,
          totalSpecialties,
        }),
        charts: Object.freeze({
          appointmentsOverTime: Object.freeze(appointmentSeries),
          newPatients: Object.freeze(patientSeries),
          newDoctors: Object.freeze(doctorSeries),
          appointmentStatus: status.series,
          popularSpecialties: normalizeSpecialtyRows(specialtyRows),
          doctorAvailability: Object.freeze([
            Object.freeze({ status: 'available', label: 'Available', value: availableDoctors }),
            Object.freeze({ status: 'unavailable', label: 'Unavailable', value: unavailableOnly }),
            Object.freeze({ status: 'on_leave', label: 'On leave', value: onLeaveDoctors }),
          ]),
        }),
        recentActivity: Object.freeze({
          appointments: normalizeRecentAppointments(recentAppointmentRows),
          registrations: normalizeRecentRegistrations(recentRegistrationRows),
        }),
      })
    },
  })
}

export default createAdminDashboardService
