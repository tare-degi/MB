import { Router } from 'express'
import { pool } from '../db/pool.js'

export function createSpecialtiesRouter({ pool: dbPool = pool } = {}) {
  const router = Router()

  // GET /api/specialties — the public specialty catalogue.
  //
  // Read-only: it never creates or seeds rows. The table is populated separately,
  // so an empty database returns an empty array rather than invented sample data.
  // Results are ordered case-insensitively so the alphabetical order matches what
  // a person expects and agrees with the `specialties_name_lower_key` index.
  router.get('/', async (req, res) => {
    const { rows } = await dbPool.query(`
      SELECT id, name, slug, description
        FROM specialties
       ORDER BY lower(name) ASC, name ASC, id ASC
    `)

    res.status(200).json(rows)
  })

  return router
}

export default createSpecialtiesRouter()
