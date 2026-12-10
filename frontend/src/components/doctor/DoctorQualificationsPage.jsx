import { useAuth } from '../../context/AuthContext.jsx'
import DoctorQualifications from './DoctorQualifications.jsx'

export default function DoctorQualificationsPage() {
  const { isDoctor } = useAuth()
  if (!isDoctor) return null
  return <DoctorQualifications />
}
