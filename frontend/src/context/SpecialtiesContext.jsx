import { createContext, useContext, useEffect, useState } from 'react'
import { loadSpecialtiesOnce } from '../api/specialties.js'

// Shared, read-only specialty catalogue.
//
// The catalogue is fetched exactly once per page load (see loadSpecialtiesOnce)
// and shared through context, so the homepage, the doctor forms, and the admin
// dashboard never issue duplicate requests. `specialties` stays empty until the
// request succeeds; every consumer falls back to its bundled demo data while
// that is true, so the demo interface never renders empty.
const SpecialtiesContext = createContext({ specialties: [], loading: true, error: null })

export function SpecialtiesProvider({ children }) {
  const [state, setState] = useState({ specialties: [], loading: true, error: null })

  useEffect(() => {
    let active = true

    loadSpecialtiesOnce()
      .then(specialties => {
        if (active) setState({ specialties, loading: false, error: null })
      })
      .catch(error => {
        if (active) setState({ specialties: [], loading: false, error })
      })

    return () => {
      active = false
    }
  }, [])

  return <SpecialtiesContext.Provider value={state}>{children}</SpecialtiesContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useSpecialties() {
  return useContext(SpecialtiesContext)
}
