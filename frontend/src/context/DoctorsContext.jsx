import { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { loadDoctorsOnce } from '../api/doctors.js'
import { mapApiDoctors } from '../data/doctorMapper.js'

// Shared, read-only public doctor directory.
//
// Fetched once per page load (see loadDoctorsOnce), mapped into the frontend
// doctor shape (see doctorMapper.js) and shared through context. `doctors` stays
// empty until the request succeeds. AppContent uses the loading, error, and
// success states directly so an empty result is not confused with a fallback.
const DoctorsContext = createContext({ doctors: [], loading: true, error: null, retry: () => {} })

export function DoctorsProvider({ children }) {
  const [state, setState] = useState({ doctors: [], loading: true, error: null })
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    let active = true

    loadDoctorsOnce({ refresh: retryCount > 0 })
      .then(apiDoctors => {
        if (active) setState({ doctors: mapApiDoctors(apiDoctors), loading: false, error: null })
      })
      .catch(error => {
        if (active) setState({ doctors: [], loading: false, error })
      })

    return () => {
      active = false
    }
  }, [retryCount])

  const retry = useCallback(() => {
    setState(current => ({ ...current, loading: true, error: null }))
    setRetryCount(count => count + 1)
  }, [])

  return <DoctorsContext.Provider value={{ ...state, retry }}>{children}</DoctorsContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useDoctors() {
  return useContext(DoctorsContext)
}
