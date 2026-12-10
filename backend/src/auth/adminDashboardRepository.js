const DEFAULT_RECENT_LIMIT = 6
const DEFAULT_SPECIALTY_LIMIT = 10

/**
 * Read-only PostgreSQL queries for the Admin Dashboard overview.
 *
 * Metric definitions are intentionally kept close to the query that produces
 * them so the dashboard does not have to guess what a number means:
 *   - Patients/doctors: registered accounts excluding soft-deleted users.
 *   - Active doctors: the public directory's bookable definition
 *     (active account + approved profile + available directory status).
 *   - Unavailable doctors: doctor_profiles.directory_status, not users.status.
 *   - Pending doctors: doctor_profiles.approval_status = 'pending'.
 *
 * No password hashes, tokens, or other authentication material is selected.
 */
export function createAdminDashboardRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL pool is required.')
  }

  return Object.freeze({
    async getSummary() {
      const { rows } = await pool.query(`
        SELECT
          (
            SELECT COUNT(*)::int
              FROM users u
             WHERE u.role = 'patient'
               AND u.status <> 'deleted'
          ) AS total_patients,
          (
            SELECT COUNT(*)::int
              FROM doctor_profiles dp
              JOIN users u ON u.id = dp.user_id
             WHERE u.role = 'doctor'
               AND u.status <> 'deleted'
          ) AS total_doctors,
          (
            SELECT COUNT(*)::int
              FROM doctor_profiles dp
              JOIN users u ON u.id = dp.user_id
             WHERE u.role = 'doctor'
               AND u.status = 'active'
               AND dp.approval_status = 'approved'
               AND dp.directory_status = 'available'
          ) AS active_doctors,
          (
            SELECT COUNT(*)::int
              FROM doctor_profiles dp
              JOIN users u ON u.id = dp.user_id
             WHERE u.role = 'doctor'
               AND u.status <> 'deleted'
               AND dp.directory_status = 'unavailable'
          ) AS unavailable_only_doctors,
          (
            SELECT COUNT(*)::int
              FROM doctor_profiles dp
              JOIN users u ON u.id = dp.user_id
             WHERE u.role = 'doctor'
               AND u.status <> 'deleted'
               AND dp.directory_status = 'on_leave'
          ) AS on_leave_doctors,
          (
            SELECT COUNT(*)::int
              FROM doctor_profiles dp
              JOIN users u ON u.id = dp.user_id
             WHERE u.role = 'doctor'
               AND u.status <> 'deleted'
               AND dp.approval_status = 'pending'
          ) AS pending_doctors,
          (
            SELECT COUNT(*)::int
              FROM specialties
          ) AS total_specialties
      `)
      return rows[0] ?? {}
    },

    async getAppointmentStatusCounts() {
      const { rows } = await pool.query(`
        SELECT status, COUNT(*)::int AS count
          FROM appointments
         GROUP BY status
         ORDER BY status ASC
      `)
      return rows
    },

    async getMonthlyAppointments({ months }) {
      const { rows } = await pool.query(`
        WITH bounds AS (
          SELECT date_trunc('month', CURRENT_DATE) AS current_month
        ),
        months AS (
          SELECT generate_series(
            b.current_month - ($1::int - 1) * interval '1 month',
            b.current_month,
            interval '1 month'
          ) AS month_start
            FROM bounds b
        )
        SELECT to_char(m.month_start, 'YYYY-MM') AS month,
               COUNT(a.id)::int AS count
          FROM months m
          LEFT JOIN appointments a
            ON a.scheduled_date >= m.month_start::date
           AND a.scheduled_date < (m.month_start + interval '1 month')::date
         GROUP BY m.month_start
         ORDER BY m.month_start ASC
      `, [months])
      return rows
    },

    async getMonthlyRegistrations({ months }) {
      const { rows } = await pool.query(`
        WITH bounds AS (
          SELECT date_trunc('month', CURRENT_DATE) AS current_month
        ),
        months AS (
          SELECT generate_series(
            b.current_month - ($1::int - 1) * interval '1 month',
            b.current_month,
            interval '1 month'
          ) AS month_start
            FROM bounds b
        )
        SELECT to_char(m.month_start, 'YYYY-MM') AS month,
               (COUNT(u.id) FILTER (
                 WHERE u.role = 'patient' AND u.status <> 'deleted'
               ))::int AS new_patients,
               (COUNT(u.id) FILTER (
                 WHERE u.role = 'doctor' AND u.status <> 'deleted'
               ))::int AS new_doctors
          FROM months m
          LEFT JOIN users u
            ON u.created_at >= m.month_start
           AND u.created_at < m.month_start + interval '1 month'
         GROUP BY m.month_start
         ORDER BY m.month_start ASC
      `, [months])
      return rows
    },

    async getPopularSpecialties({ limit = DEFAULT_SPECIALTY_LIMIT } = {}) {
      const { rows } = await pool.query(`
        SELECT COALESCE(s.name, 'Unspecified') AS name,
               COUNT(*)::int AS appointment_count
          FROM appointments a
          LEFT JOIN specialties s ON s.id = a.specialty_id
         GROUP BY s.name
         ORDER BY appointment_count DESC, name ASC
         LIMIT $1
      `, [limit])
      return rows
    },

    async getRecentAppointments({ limit = DEFAULT_RECENT_LIMIT } = {}) {
      const { rows } = await pool.query(`
        SELECT a.id::text AS id,
               a.reference,
               a.status,
               a.scheduled_date,
               a.scheduled_time::text AS scheduled_time,
               a.created_at,
               trim(p.first_name || ' ' || p.last_name) AS patient_name,
               trim(d.first_name || ' ' || d.last_name) AS doctor_name,
               s.name AS specialty_name
          FROM appointments a
          JOIN users p ON p.id = a.patient_id
          JOIN users d ON d.id = a.doctor_id
          LEFT JOIN specialties s ON s.id = a.specialty_id
         ORDER BY a.created_at DESC, a.id DESC
         LIMIT $1
      `, [limit])
      return rows
    },

    async getRecentRegistrations({ limit = DEFAULT_RECENT_LIMIT } = {}) {
      const { rows } = await pool.query(`
        SELECT id::text AS id,
               first_name,
               last_name,
               email,
               role,
               status,
               created_at
          FROM users
         WHERE role IN ('patient', 'doctor')
           AND status <> 'deleted'
         ORDER BY created_at DESC, id DESC
         LIMIT $1
      `, [limit])
      return rows
    },
  })
}

export default createAdminDashboardRepository
