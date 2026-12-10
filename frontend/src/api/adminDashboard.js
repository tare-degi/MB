import { apiGet } from './client.js'

const DASHBOARD_PATH = '/api/admin/dashboard'
const DEFAULT_MONTHS = 6

function toCount(value, label) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`The dashboard returned an invalid ${label} count.`)
  }
  return value
}

function toMonthSeries(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`The dashboard returned invalid ${label} data.`)
  }
  return value.map(item => {
    if (!item
      || typeof item.month !== 'string'
      || !/^\d{4}-\d{2}$/.test(item.month)) {
      throw new Error(`The dashboard returned an invalid ${label} month.`)
    }
    return Object.freeze({
      month: item.month,
      value: toCount(item.value, label),
    })
  })
}

function toLabelSeries(value, label) {
  if (!Array.isArray(value)) {
    throw new Error(`The dashboard returned invalid ${label} data.`)
  }
  return value.map(item => {
    if (!item || typeof item.label !== 'string' || item.label.trim() === '') {
      throw new Error(`The dashboard returned an invalid ${label} label.`)
    }
    return Object.freeze({
      label: item.label,
      value: toCount(item.value, label),
    })
  })
}

function toRecentAppointments(value) {
  if (!Array.isArray(value)) {
    throw new Error('The dashboard returned invalid recent appointment data.')
  }
  return value.map(item => {
    if (!item
      || typeof item.id !== 'string'
      || typeof item.reference !== 'string'
      || typeof item.status !== 'string'
      || typeof item.statusLabel !== 'string'
      || typeof item.scheduledDate !== 'string'
      || typeof item.patientName !== 'string'
      || typeof item.doctorName !== 'string') {
      throw new Error('The dashboard returned an invalid recent appointment.')
    }
    return Object.freeze({
      id: item.id,
      reference: item.reference,
      status: item.status,
      statusLabel: item.statusLabel,
      scheduledDate: item.scheduledDate,
      scheduledTime: typeof item.scheduledTime === 'string' ? item.scheduledTime : null,
      patientName: item.patientName,
      doctorName: item.doctorName,
      specialtyName: typeof item.specialtyName === 'string' ? item.specialtyName : null,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : null,
    })
  })
}

function toRecentRegistrations(value) {
  if (!Array.isArray(value)) {
    throw new Error('The dashboard returned invalid recent registration data.')
  }
  return value.map(item => {
    if (!item
      || typeof item.id !== 'string'
      || typeof item.name !== 'string'
      || typeof item.email !== 'string'
      || typeof item.role !== 'string'
      || typeof item.roleLabel !== 'string'
      || typeof item.status !== 'string') {
      throw new Error('The dashboard returned an invalid recent registration.')
    }
    return Object.freeze({
      id: item.id,
      name: item.name,
      email: item.email,
      role: item.role,
      roleLabel: item.roleLabel,
      status: item.status,
      createdAt: typeof item.createdAt === 'string' ? item.createdAt : null,
    })
  })
}

function normalizeDashboard(payload) {
  const dashboard = payload?.dashboard
  if (!dashboard || typeof dashboard !== 'object') {
    throw new Error('The dashboard endpoint did not return dashboard data.')
  }
  if (typeof dashboard.generatedAt !== 'string'
    || Number.isNaN(Date.parse(dashboard.generatedAt))) {
    throw new Error('The dashboard returned an invalid generation time.')
  }
  if (typeof dashboard.periodMonths !== 'number'
    || !Number.isSafeInteger(dashboard.periodMonths)
    || dashboard.periodMonths < 1
    || dashboard.periodMonths > 24) {
    throw new Error('The dashboard returned an invalid reporting period.')
  }

  const summary = dashboard.summary
  if (!summary || typeof summary !== 'object') {
    throw new Error('The dashboard returned an invalid summary.')
  }
  const charts = dashboard.charts
  if (!charts || typeof charts !== 'object') {
    throw new Error('The dashboard returned invalid chart data.')
  }
  const recentActivity = dashboard.recentActivity
  if (!recentActivity || typeof recentActivity !== 'object') {
    throw new Error('The dashboard returned invalid recent activity data.')
  }

  return Object.freeze({
    generatedAt: dashboard.generatedAt,
    periodMonths: dashboard.periodMonths,
    summary: Object.freeze({
      totalPatients: toCount(summary.totalPatients, 'patient'),
      totalDoctors: toCount(summary.totalDoctors, 'doctor'),
      activeDoctors: toCount(summary.activeDoctors, 'active doctor'),
      unavailableDoctors: toCount(summary.unavailableDoctors, 'unavailable doctor'),
      onLeaveDoctors: toCount(summary.onLeaveDoctors, 'on-leave doctor'),
      pendingDoctors: toCount(summary.pendingDoctors, 'pending doctor'),
      totalAppointments: toCount(summary.totalAppointments, 'appointment'),
      completedAppointments: toCount(summary.completedAppointments, 'completed appointment'),
      cancelledAppointments: toCount(summary.cancelledAppointments, 'cancelled appointment'),
      totalSpecialties: toCount(summary.totalSpecialties, 'specialty'),
    }),
    charts: Object.freeze({
      appointmentsOverTime: Object.freeze(toMonthSeries(
        charts.appointmentsOverTime,
        'appointments over time',
      )),
      newPatients: Object.freeze(toMonthSeries(charts.newPatients, 'new patients')),
      newDoctors: Object.freeze(toMonthSeries(charts.newDoctors, 'new doctors')),
      appointmentStatus: Object.freeze(toLabelSeries(
        charts.appointmentStatus,
        'appointment status',
      )),
      popularSpecialties: Object.freeze(toLabelSeries(
        charts.popularSpecialties,
        'popular specialties',
      )),
      doctorAvailability: Object.freeze(toLabelSeries(
        charts.doctorAvailability,
        'doctor availability',
      )),
    }),
    recentActivity: Object.freeze({
      appointments: Object.freeze(toRecentAppointments(recentActivity.appointments)),
      registrations: Object.freeze(toRecentRegistrations(recentActivity.registrations)),
    }),
  })
}

export async function fetchAdminDashboard({ months = DEFAULT_MONTHS } = {}) {
  if (!Number.isSafeInteger(months) || months < 1 || months > 24) {
    throw new TypeError('Dashboard months must be an integer from 1 to 24.')
  }
  const query = new URLSearchParams({ months: String(months) })
  const payload = await apiGet(`${DASHBOARD_PATH}?${query}`)
  return normalizeDashboard(payload)
}
