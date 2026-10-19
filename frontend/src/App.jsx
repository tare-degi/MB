import { useEffect, useState } from 'react'
import './App.css'
import SelectDropdown from './components/common/SelectDropdown.jsx'
import { ForgotPasswordPage, LoginPage, RegisterPage } from './components/auth/AuthPages.jsx'
import PatientDashboard from './components/patient/PatientDashboard.jsx'
import PatientAppointments from './components/patient/PatientAppointments.jsx'
import PatientProfile from './components/patient/PatientProfile.jsx'
import PatientNotifications from './components/patient/PatientNotifications.jsx'
import DoctorDashboard from './components/doctor/DoctorDashboard.jsx'
import DoctorAppointments from './components/doctor/DoctorAppointments.jsx'
import DoctorSchedule from './components/doctor/DoctorSchedule.jsx'
import DoctorProfile from './components/doctor/DoctorProfile.jsx'
import DoctorQualifications from './components/doctor/DoctorQualifications.jsx'
import AdminDashboard from './components/admin/AdminDashboard.jsx'
import AdminDoctorVerification from './components/admin/AdminDoctorVerification.jsx'
import AdminPatients from './components/admin/AdminPatients.jsx'
import AdminAppointments from './components/admin/AdminAppointments.jsx'
import AdminSpecialists from './components/admin/AdminSpecialists.jsx'
import AdminUsers from './components/admin/AdminUsers.jsx'
import AdminReports from './components/admin/AdminReports.jsx'
import AdminAuditLogs from './components/admin/AdminAuditLogs.jsx'
import AdminSettings from './components/admin/AdminSettings.jsx'
import AdminPlaceholder from './components/admin/AdminPlaceholder.jsx'
import { availabilityOptions, isDoctorAccountInactive, isDoctorBookable, isPendingVerification, loadDirectoryDoctors, specialtiesOf } from './data/doctorDirectory.js'
import { formatAppointmentDateKey, saveAppointment } from './data/appointments.js'
import { AuthProvider, RequirePatient, RequireDoctor, RequireAdmin, RedirectIfAuthenticated, useAuth } from './context/AuthContext.jsx'

const ArrowRight = ({ size = 16, className = '' }) => <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
const ArrowUpRight = ({ size = 16 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10" /></svg>
const SearchIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
const PinIcon = () => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/></svg>
const CalendarIcon = () => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></svg>
const StarIcon = ({ size = 15 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{ verticalAlign: '-0.12em', flexShrink: 0 }}><path d="m12 2.8 2.83 5.74 6.34.92-4.59 4.47 1.08 6.31L12 17.26l-5.66 2.98 1.08-6.31-4.59-4.47 6.34-.92L12 2.8Z" /></svg>
const CheckIcon = ({ size = 14 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>
const HeartIcon = () => <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20.8 8.8c0 5.1-8.8 11-8.8 11s-8.8-5.9-8.8-11A4.8 4.8 0 0 1 12 6a4.8 4.8 0 0 1 8.8 2.8Z" /><path d="M3.5 12h4l2-3 3.3 6 2-3h5.7" /></svg>
const SkinIcon = () => <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 2 1.7 6.3L20 6l-2.3 6 6.3 1.7-6.3 1.7L20 21l-6.3-2.3L12 25l-1.7-6.3L4 21l2.3-6.3L0 13.7l6.3-1.7L4 6l6.3 2.3L12 2Z" transform="translate(0 -1.5) scale(.96)" /><circle cx="12" cy="12" r="2.5" /></svg>
const ChildIcon = () => <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M9 10h.01M15 10h.01M9 15c1.7 1.5 4.3 1.5 6 0" /></svg>
const BrainIcon = () => <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 5.5a3.5 3.5 0 0 0-6.7 1.4A3.5 3.5 0 0 0 4 13a3.4 3.4 0 0 0 4.5 5.2A3.5 3.5 0 0 0 12 20V5.5Zm0 0a3.5 3.5 0 0 1 6.7 1.4A3.5 3.5 0 0 1 20 13a3.4 3.4 0 0 1-4.5 5.2A3.5 3.5 0 0 1 12 20" /><path d="M8 8.5c1.5 0 2.2 1 2.2 2M7.5 14c1.2-.2 2 .3 2.5 1.3m6-6.8c-1.5 0-2.2 1-2.2 2m2.7 3.5c-1.2-.2-2 .3-2.5 1.3" /></svg>
const ToothIcon = () => <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7.2 3.5c2.2 0 3.1 1.1 4.8 1.1s2.6-1.1 4.8-1.1c2.5 0 4 2 4 4.6 0 3.2-1.5 5.3-2.6 8.4-.8 2.4-1.4 4-2.6 4-1.4 0-1.4-2.1-2.1-4.1-.4-1.2-.8-1.9-1.5-1.9s-1.1.7-1.5 1.9c-.7 2-.7 4.1-2.1 4.1-1.2 0-1.8-1.6-2.6-4C4.7 13.4 3.2 11.3 3.2 8.1c0-2.6 1.5-4.6 4-4.6Z" /></svg>
const MedicalCrossIcon = ({ size = 19 }) => <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true"><path fill="currentColor" d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" /></svg>
const HomeIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1V10Z" /></svg>
const LanguagesIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" /></svg>
const ClockIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>

const specialties = [
  { name: 'Cardiology', detail: 'Heart & circulation', symbol: HeartIcon, color: 'coral' },
  { name: 'Dermatology', detail: 'Skin, hair & nails', symbol: SkinIcon, color: 'lavender' },
  { name: 'Pediatrics', detail: 'Care for little ones', symbol: ChildIcon, color: 'yellow' },
  { name: 'Neurology', detail: 'Brain & nervous system', symbol: BrainIcon, color: 'blue' },
  { name: 'Dentistry', detail: 'Oral & dental care', symbol: ToothIcon, color: 'mint' },
  { name: 'General Medicine', detail: 'Everyday health', symbol: MedicalCrossIcon, color: 'peach' },
]

const doctors = [
  { id: '1', name: 'Dr. Olivia Bennett', specialty: 'Cardiologist', experience: '12 years experience', rating: '4.98', location: 'Wolayita Sodo, Sodo Town', image: 'https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=700&q=85', initials: 'OB', color: 'coral' },
  { id: '2', name: 'Dr. James Wilson', specialty: 'Dermatologist', experience: '9 years experience', rating: '4.96', location: 'Wolayita Sodo, Arada', image: 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?auto=format&fit=crop&w=700&q=85', initials: 'JW', color: 'blue' },
  { id: '3', name: 'Dr. Aisha Patel', specialty: 'Pediatrician', experience: '15 years experience', rating: '4.99', location: 'Wolayita Sodo, Kebele 03', image: 'https://images.unsplash.com/photo-1594824476967-48c8b964273f?auto=format&fit=crop&w=700&q=85', initials: 'AP', color: 'peach' },
]

const steps = [
  { number: '01', title: 'Find a doctor', description: 'Search trusted professionals by specialty, location, or name.' },
  { number: '02', title: 'Choose a time', description: 'Compare availability and pick a time that works for you.' },
  { number: '03', title: 'Plan your visit', description: 'Get the details you need and feel ready for your appointment.' },
]


function Brand({ page = 'home' }) {
  return <a className="wordmark" href={page === 'doctors' ? '/' : '#home'} aria-label="Carepoint home"><span className="mark">+</span>Carepoint</a>
}

function Navigation({ page = 'home' }) {
  const { isAuthenticated, user, logout } = useAuth()
  const homeHref = page === 'doctors' ? '/' : ''

  if (!isAuthenticated) {
    return <nav className="top-nav" aria-label="Main navigation">
      <Brand page={page} />
      <div className="nav-links">
        <a href={page === 'doctors' ? '/' : '#home'}>Home</a><a href="/doctors">Doctors</a><a href={`${homeHref}/#specialties`}>Specialties</a><a href={`${homeHref}/#about`}>About</a><a href={`${homeHref}/#contact`}>Contact</a>
      </div>
      <div className="nav-actions"><a className="login-link" href="/login">Login</a><a className="nav-cta" href="/register">Register <ArrowUpRight size={14} /></a></div>
    </nav>
  }

  const getDashboardHref = () => {
    if (user?.role === 'PATIENT') return '/patient/dashboard'
    if (user?.role === 'DOCTOR') return '/doctor/dashboard'
    if (user?.role === 'ADMIN') return '/admin/dashboard'
    return '/'
  }

  const getRoleLabel = () => {
    if (user?.role === 'PATIENT') return 'Patient'
    if (user?.role === 'DOCTOR') return 'Doctor'
    if (user?.role === 'ADMIN') return 'Admin'
    return 'User'
  }

  return <nav className="top-nav" aria-label="Main navigation">
    <Brand page={page} />
    <div className="nav-links">
      <a href={page === 'doctors' ? '/' : '#home'}>Home</a><a href="/doctors">Doctors</a><a href={`${homeHref}/#specialties`}>Specialties</a><a href={`${homeHref}/#about`}>About</a><a href={`${homeHref}/#contact`}>Contact</a>
    </div>
    <div className="nav-actions">
      <a className="nav-user" href={getDashboardHref()}>
        <span className="nav-user-avatar">{user?.initials || 'U'}</span>
        <span className="nav-user-info"><b>{user?.name}</b><small>{getRoleLabel()}</small></span>
      </a>
      <button className="nav-logout" onClick={logout} type="button">Logout</button>
    </div>
  </nav>
}

function SearchPanel() {
  const [specialty, setSpecialty] = useState('')
  const [name, setName] = useState('')
  const [location, setLocation] = useState('')
  const findDoctor = event => {
    event.preventDefault()
    const params = new URLSearchParams()
    if (name.trim()) params.set('name', name.trim())
    if (specialty) params.set('specialty', specialty)
    if (location.trim()) params.set('location', location.trim())
    const query = params.toString()
    window.location.href = `/doctors${query ? `?${query}` : ''}`
  }
  return <form className="doctor-search" aria-label="Find a healthcare professional" onSubmit={findDoctor}>
    <label className="search-field"><span className="field-icon"><SearchIcon /></span><span><small>DOCTOR NAME</small><input aria-label="Doctor name or keyword" placeholder="Name or keyword" value={name} onChange={event => setName(event.target.value)} /></span></label>
    <SelectDropdown className="search-field search-selector-field" label="SPECIALTY" placeholder="Choose specialty" value={specialty} options={specialties.map(item => item.name)} onChange={setSpecialty} icon={CalendarIcon} />
    <label className="search-field"><span className="field-icon"><PinIcon /></span><span><small>LOCATION</small><input aria-label="City or ZIP code" placeholder="City or ZIP code" value={location} onChange={event => setLocation(event.target.value)} /></span></label>
    <button className="search-button" type="submit"><SearchIcon /><span>Find a doctor</span></button>
  </form>
}

function Hero() {
  return <section className="hero-panel" id="home">
    <img className="hero-photo" src="https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=1600&q=90" alt="Healthcare professional in a bright clinic" />
    <div className="hero-wash" />
    <Navigation />
    <div className="hero-copy"><span className="eyebrow light">HEALTHCARE THAT STARTS WITH YOU</span><h1>Find the right<br />doctor. Feel better<br /><em>sooner.</em></h1><p>Book medical appointments easily and connect with trusted healthcare professionals who put you first.</p><a className="lime-button" href="#doctors">Explore our doctors <ArrowRight size={16} /></a><div className="hero-proof"><span className="proof-avatars"><i>J</i><i>M</i><i>A</i></span><span><b>Trusted by patients</b><small>Care from people who care</small></span></div></div>
    <div className="hero-note"><span className="note-icon"><MedicalCrossIcon size={15} /></span><span><b>Healthcare, made easier</b><small>Find care that fits your life</small></span></div>
    <div className="hero-counts"><div><b>500<span>+</span></b><small>trusted doctors</small></div><div><b>25<span>+</span></b><small>specialties</small></div></div>
  </section>
}

function DirectorySearch({ filters, specialtyOptions = [], onFiltersChange, onSubmit, onClear }) {
  const update = event => onFiltersChange({ ...filters, [event.target.name]: event.target.value })
  const updateFilter = name => value => onFiltersChange({ ...filters, [name]: value })
  return <form className="directory-search" onSubmit={onSubmit}>
    <label className="directory-field"><span className="field-icon"><SearchIcon /></span><span><small>DOCTOR NAME</small><input name="name" value={filters.name} onChange={update} placeholder="Search by name" /></span></label>
    <SelectDropdown className="directory-filter-select" label="SPECIALTY" placeholder="All specialties" value={filters.specialty} options={[{ value: '', label: 'All specialties' }, ...specialtyOptions]} onChange={updateFilter('specialty')} icon={CalendarIcon} />
    <label className="directory-field"><span className="field-icon"><PinIcon /></span><span><small>LOCATION</small><input name="location" value={filters.location} onChange={update} placeholder="City or area" /></span></label>
    <SelectDropdown className="directory-filter-select" label="AVAILABILITY" placeholder="Any status" value={filters.availability} options={[{ value: '', label: 'Any status' }, ...availabilityOptions]} onChange={updateFilter('availability')} />
    <div className="directory-search-actions"><button className="directory-search-button" type="submit"><SearchIcon /> Search doctors</button><button className="clear-filters" type="button" onClick={onClear}>Clear filters</button></div>
  </form>
}

function doctorInitials(name = '') {
  return name.replace(/^Dr\.?\s*/i, '').split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'DR'
}

function DirectoryDoctorCard({ doctor }) {
  const pending = isPendingVerification(doctor)
  const deactivated = isDoctorAccountInactive(doctor)
  const canBook = isDoctorBookable(doctor)
  const statusLabel = pending ? 'Pending verification' : doctor.availability
  const statusClass = pending ? 'pending' : doctor.availability.toLowerCase().replace(' ', '-')
  const note = pending
    ? (doctor.submittedByDoctor ? 'Submitted credentials are awaiting admin review — booking is disabled.' : 'Added by an administrator — credentials are not yet verified and booking is disabled.')
    : deactivated ? 'This doctor\u2019s account was deactivated by an administrator — booking is disabled.' : ''
  return <article className="directory-doctor-card">
    <div className={`directory-doctor-image ${doctor.color}`}>{doctor.image ? <img src={doctor.image} alt={doctor.name} /> : <span className="directory-doctor-initials" aria-hidden="true">{doctorInitials(doctor.name)}</span>}<span className={`doctor-status ${statusClass}`}><i />{statusLabel}</span>{doctor.rating ? <span className="directory-rating"><StarIcon size={13} /> {doctor.rating}</span> : <span className="directory-rating new"><StarIcon size={13} /> New</span>}</div>
    <div className="directory-doctor-body"><div className="directory-doctor-heading"><div><h2>{doctor.name}</h2><p>{doctor.specialty}</p></div>{pending ? <span className="doctor-verified pending" aria-label="Verification pending" title="Credentials not yet verified"><ClockIcon /></span> : <span className="doctor-verified" aria-label="Verified doctor"><CheckIcon size={13} /></span>}</div>
      <div className="directory-doctor-meta"><span><ClockIcon /> <b>{doctor.experience} years experience</b></span><span><PinIcon />{doctor.location}</span></div>
      {note && <p className="directory-doctor-note">{note}</p>}
      <div className="directory-doctor-actions"><a href={`/doctors/${doctor.id}`} className="profile-button">View Profile</a><button className="book-button" type="button" disabled={!canBook} onClick={() => { window.location.href = `/doctors/${doctor.id}?book=1` }}>{canBook ? 'Book Appointment' : 'Booking unavailable'}</button></div>
    </div>
  </article>
}

function DoctorsPage({ doctors = [], specialtyOptions = [], showDashboardReturn = false, initialFilters = null }) {
  const blankFilters = { name: '', specialty: '', location: '', availability: '' }
  const startingFilters = { ...blankFilters, ...(initialFilters ?? {}) }
  const [filters, setFilters] = useState(startingFilters)
  const [appliedFilters, setAppliedFilters] = useState(startingFilters)
  const syncUrl = next => {
    const params = new URLSearchParams()
    if (next.name) params.set('name', next.name)
    if (next.specialty) params.set('specialty', next.specialty)
    if (next.location) params.set('location', next.location)
    if (next.availability) params.set('availability', next.availability)
    const from = new URLSearchParams(window.location.search).get('from')
    if (from) params.set('from', from)
    const query = params.toString()
    window.history.replaceState({}, '', `/doctors${query ? `?${query}` : ''}`)
  }
  const onSubmit = event => { event.preventDefault(); setAppliedFilters(filters); syncUrl(filters) }
  const onClear = () => { setFilters(blankFilters); setAppliedFilters(blankFilters); syncUrl(blankFilters) }
  const visibleDoctors = doctors.filter(doctor => doctor.name.toLowerCase().includes(appliedFilters.name.toLowerCase()) && (!appliedFilters.specialty || doctor.specialty === appliedFilters.specialty) && doctor.location.toLowerCase().includes(appliedFilters.location.toLowerCase()) && (!appliedFilters.availability || doctor.availability === appliedFilters.availability))
  return <div className="doctors-page">
    <div className="doctors-page-top"><Navigation page="doctors" /><header className="directory-header"><div><span className="eyebrow">YOUR CARE, YOUR CHOICE</span><h1>Find a Doctor</h1><p>Connect with trusted healthcare professionals and find the right care for you.</p></div><div className="directory-header-art"><span>+</span><small>Care that<br />starts with you</small></div></header></div>
    <section className="directory-content"><DirectorySearch filters={filters} specialtyOptions={specialtyOptions} onFiltersChange={setFilters} onSubmit={onSubmit} onClear={onClear} /><div className="directory-results-heading"><div><span className="eyebrow">MEET YOUR CARE TEAM</span><h2>Trusted doctors, here for you.</h2></div><p>{visibleDoctors.length} {visibleDoctors.length === 1 ? 'doctor' : 'doctors'} found</p></div>
      {visibleDoctors.length ? <div className="directory-doctor-grid">{visibleDoctors.map(doctor => <DirectoryDoctorCard doctor={doctor} key={doctor.name} />)}</div> : <div className="directory-empty"><h2>No doctors found</h2><p>Try changing your search or clearing your filters.</p><button type="button" className="clear-filters" onClick={onClear}>Clear filters</button></div>}
    </section><div className="page-return-area"><a className="page-return-button" href="/">Back to Home</a>{showDashboardReturn && <a className="page-return-button" href="/patient/dashboard">Back to Dashboard</a>}</div><Footer page="doctors" />
  </div>
}

const doctorCredentials = {
  Cardiology: { credential: 'Board-certified Cardiologist', license: 'Medical License · ET-MD-20418', education: 'MD, Addis Ababa University · Fellowship in Cardiovascular Medicine' },
  Dermatology: { credential: 'Board-certified Dermatologist', license: 'Medical License · ET-MD-18306', education: 'MD, University of Gondar · Residency in Dermatology' },
  Pediatrics: { credential: 'Board-certified Pediatrician', license: 'Medical License · ET-MD-19872', education: 'MD, Addis Ababa University · Residency in Pediatrics' },
  Neurology: { credential: 'Consultant Neurologist', license: 'Medical License · ET-MD-17654', education: 'MD, Jimma University · Neurology Residency' },
  Dentistry: { credential: 'Licensed Dental Surgeon', license: 'Dental License · ET-DDS-09214', education: 'DDS, Addis Ababa University · Advanced Dental Practice' },
  'General Medicine': { credential: 'General Practitioner', license: 'Medical License · ET-MD-22109', education: 'MD, St. Paul’s Hospital Millennium Medical College' },
  Orthopedics: { credential: 'Consultant Orthopedic Surgeon', license: 'Medical License · ET-MD-19045', education: 'MD, Addis Ababa University · Orthopedic Surgery Residency' },
}

const sampleReviews = [
  { patient: 'Mekdes T.', rating: 5, date: 'September 18, 2026', text: 'Dr. Bennett took time to listen and explain each step. I felt comfortable and well cared for throughout my visit.' },
  { patient: 'Samuel K.', rating: 5, date: 'August 29, 2026', text: 'Very thoughtful and professional. The visit was organized, and I left with a clear plan for my care.' },
  { patient: 'Liya A.', rating: 4, date: 'August 7, 2026', text: 'Kind, patient, and thorough. The team made it easy to ask questions and understand my options.' },
]

const weeklySchedule = [
  { day: 'Monday', hours: '09:00 AM – 04:00 PM', status: 'Available' },
  { day: 'Tuesday', hours: '09:00 AM – 04:00 PM', status: 'Available' },
  { day: 'Wednesday', hours: '—', status: 'Unavailable' },
  { day: 'Thursday', hours: '09:00 AM – 04:00 PM', status: 'Available' },
  { day: 'Friday', hours: '09:00 AM – 01:00 PM', status: 'Available' },
  { day: 'Saturday', hours: '—', status: 'Unavailable' },
  { day: 'Sunday', hours: '—', status: 'Unavailable' },
]

function makeAppointmentDates() {
  const today = new Date()
  const year = today.getFullYear()
  const month = today.getMonth()
  const firstDay = today.getDate()
  const lastDay = new Date(year, month + 1, 0).getDate()
  return Array.from({ length: lastDay - firstDay + 1 }, (_, index) => new Date(year, month, firstDay + index, 12))
}

function toLocalDateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function DoctorDetailsPage({ doctor }) {
  const [dates] = useState(makeAppointmentDates)
  const [selectedDate, setSelectedDate] = useState(toLocalDateKey(dates[0]))
  const [selectedTime, setSelectedTime] = useState('09:00 AM')
  const [appointmentReason, setAppointmentReason] = useState('')
  const [consultationType, setConsultationType] = useState('first-visit')
  const [bookingError, setBookingError] = useState('')
  const [confirmedAppointment, setConfirmedAppointment] = useState(null)
  const { isAuthenticated, isPatient, setIntendedDestination } = useAuth()
  const pending = isPendingVerification(doctor)
  const deactivated = isDoctorAccountInactive(doctor)
  const canBook = isDoctorBookable(doctor)
  const credentials = doctorCredentials[doctor.specialty] ?? doctorCredentials['General Medicine']
  const statusLabel = pending ? 'Pending verification' : {
    ACTIVE: 'Active', AVAILABLE: 'Available', UNAVAILABLE: 'Unavailable', ON_LEAVE: 'On Leave', INACTIVE: 'Inactive', PENDING: 'Pending approval', REJECTED: 'Not accepting appointments',
  }[doctor.status] ?? 'Unavailable'
  const statusClass = pending ? 'pending' : doctor.status.toLowerCase().replace('_', '-')
  const scheduleStatus = pending ? 'Unavailable' : doctor.status === 'ON_LEAVE' ? 'On Leave' : doctor.status === 'UNAVAILABLE' || doctor.status === 'INACTIVE' || doctor.status === 'PENDING' || doctor.status === 'REJECTED' ? 'Unavailable' : null
  const schedule = weeklySchedule.map(item => scheduleStatus ? { ...item, hours: '—', status: scheduleStatus } : item)
  const hasRating = Boolean(doctor.rating)
  const reviewCount = doctor.reviewCount ?? (hasRating ? 74 : 0)
  const shortName = doctor.name.replace(/^Dr\.?\s*/i, '').split(/\s+/)[0] || 'this doctor'
  const educationLine = doctor.qualifications || (pending ? 'Not yet verified' : credentials.education)
  const consultationLine = doctor.consultationFee !== undefined && doctor.consultationFee !== '' ? `In-person visit · ETB ${doctor.consultationFee}` : 'In-person visit · From ETB 800'
  const datesLabel = date => ({ weekday: date.toLocaleDateString('en-US', { weekday: 'short' }), month: date.toLocaleDateString('en-US', { month: 'short' }), day: date.getDate(), value: toLocalDateKey(date) })
  const timeSlots = ['09:00 AM', '10:30 AM', '01:00 PM', '02:30 PM']

  useEffect(() => {
    // "Book Appointment" on a directory card jumps here with ?book=1 so the
    // booking panel is brought into view for the selected doctor.
    if (new URLSearchParams(window.location.search).get('book') === '1') {
      const card = document.querySelector('.appointment-card')
      if (card) card.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [])

  const visitTypeLabels = { 'first-visit': 'First visit', 'follow-up': 'Follow-up visit', 'ongoing-care': 'Ongoing care' }
  const submitBooking = () => {
    setBookingError('')
    // Authorization check: only authenticated patients can book
    if (!isAuthenticated || !isPatient) {
      setBookingError('You must be logged in as a patient to book an appointment.')
      // Save current page as intended destination for after login
      setIntendedDestination(window.location.pathname + window.location.search)
      return
    }
    // Same bookability rule used by the directory cards — never bypass it.
    if (!isDoctorBookable(doctor)) return
    const reason = appointmentReason.trim()
    if (!reason) {
      setBookingError('Please add a short reason for your visit before continuing.')
      return
    }
    if (!selectedDate || !selectedTime) {
      setBookingError('Please choose a date and time for your appointment.')
      return
    }
    try {
      const saved = saveAppointment({ doctor, date: selectedDate, time: selectedTime, visitType: visitTypeLabels[consultationType] || consultationType, reason })
      setConfirmedAppointment(saved)
    } catch (error) {
      setBookingError(error && error.message ? error.message : 'The appointment could not be saved in this browser session.')
    }
  }
  const confirmedDateLabel = confirmedAppointment ? formatAppointmentDateKey(confirmedAppointment.date, { weekday: 'long', month: 'long', day: 'numeric' }) : ''

  return <div className="doctors-page doctor-details-page">
    <div className="doctors-page-top"><Navigation page="doctors" /><div className="detail-back-row"><span>Doctors <b>/</b> {doctor.name}</span></div></div>
    <main className="doctor-detail-content">
      <section className="doctor-profile-header">
        <div className={`doctor-profile-photo ${doctor.color}`}>{doctor.image ? <img src={doctor.image} alt={doctor.name} /> : <span className="doctor-profile-initials" aria-hidden="true">{doctorInitials(doctor.name)}</span>}</div>
        <div className="doctor-profile-overview">
          <span className={`doctor-profile-status ${statusClass}`}><i />{statusLabel}</span>
          <h1>{doctor.name}</h1><p className="doctor-profile-specialty">{doctor.specialty}</p>
          <div className="doctor-profile-rating">{hasRating ? <span><StarIcon /> {doctor.rating}</span> : <span className="new">New doctor</span>}<a href="#doctor-reviews">{hasRating ? `${reviewCount} patient reviews` : 'No reviews yet'}</a></div>
          <div className="doctor-profile-stats"><span><b>{doctor.experience} years</b><small>experience</small></span><span><b><PinIcon /> {doctor.location}</b><small>practice location</small></span></div>
          {pending ? <div className="doctor-credential pending"><span className="credential-check pending"><ClockIcon /></span><span><b>Credentials awaiting verification</b><small>{doctor.submittedByDoctor ? 'Submitted for admin review — not yet verified' : 'Added by an administrator — not yet verified'}</small></span></div> : <div className="doctor-credential"><span className="credential-check"><CheckIcon /></span><span><b>{credentials.credential}</b><small>{credentials.license}</small></span></div>}
        </div>
      </section>

      <div className="doctor-detail-columns">
        <div className="doctor-detail-main-column">
          <section className="doctor-info-panel"><span className="eyebrow">GET TO KNOW YOUR DOCTOR</span><h2>About {shortName}</h2><p className="doctor-bio">{doctor.bio?.trim() ? doctor.bio : `${doctor.name} is an experienced ${doctor.specialty.toLowerCase()} specialist with ${doctor.experience} years of clinical experience. Known for a thoughtful, patient-first approach, ${shortName} works with each patient to make care clear, comfortable, and personal.`}</p>
            <div className="doctor-specialty-tags"><b>Specialties</b><span>{doctor.specialty}</span><span>Preventive care</span><span>Patient education</span></div>
            <div className="doctor-facts-grid"><article><span className="doctor-fact-icon"><MedicalCrossIcon /></span><div><b>Experience</b><p>{doctor.experience} years in clinical practice</p></div></article><article><span className="doctor-fact-icon"><HomeIcon /></span><div><b>Education</b><p>{educationLine}</p></div></article>{doctor.clinic?.trim() && <article><span className="doctor-fact-icon"><PinIcon /></span><div><b>Clinic / hospital</b><p>{doctor.clinic}</p></div></article>}<article><span className="doctor-fact-icon"><LanguagesIcon /></span><div><b>Languages</b><p>English, Amharic</p></div></article><article><span className="doctor-fact-icon"><ClockIcon /></span><div><b>Consultation</b><p>{consultationLine}</p></div></article></div>
            {pending && <p className="doctor-bio-note">{doctor.submittedByDoctor ? 'These details were submitted by the doctor and have not yet been verified by an administrator.' : 'These details were entered by an administrator. No credential has been independently verified.'}</p>}
          </section>

          <section className="doctor-info-panel doctor-schedule-panel"><div className="detail-section-heading"><div><span className="eyebrow">PLAN YOUR VISIT</span><h2>Weekly availability</h2></div><span className="schedule-key"><i /> Available hours</span></div><div className="weekly-schedule">{schedule.map(item => <div className="schedule-row" key={item.day}><b>{item.day}</b><span>{item.hours}</span><span className={`schedule-status ${item.status.toLowerCase().replace(' ', '-')}`}><i />{item.status}</span></div>)}</div></section>

          <section className="doctor-info-panel doctor-reviews-panel" id="doctor-reviews"><div className="detail-section-heading"><div><span className="eyebrow">PATIENT EXPERIENCES</span><h2>What patients are saying</h2></div>{hasRating && <div className="review-score"><b><StarIcon /> {doctor.rating}</b><small>{reviewCount} reviews</small></div>}</div>{hasRating ? <div className="patient-review-list">{sampleReviews.map(review => <article className="patient-review" key={review.patient}><div className="review-topline"><b>{review.patient}</b><span>{review.date}</span></div><div className="review-stars" aria-label={`${review.rating} out of 5 stars`}>{Array.from({ length: review.rating }, (_, index) => <StarIcon key={`filled-${index}`} size={14} />)}<span>{Array.from({ length: 5 - review.rating }, (_, index) => <StarIcon key={`empty-${index}`} size={14} />)}</span></div><p>{review.text}</p></article>)}</div> : <div className="doctor-reviews-empty"><b>No patient reviews yet</b><p>Reviews will appear here once this doctor has completed visits.</p></div>}</section>
        </div>

        <aside className="appointment-card" aria-labelledby="appointment-title"><div className="appointment-card-heading"><span className="appointment-card-icon"><CalendarIcon /></span><div><span className="eyebrow">YOUR NEXT STEP</span><h2 id="appointment-title">Book an Appointment</h2></div></div>
          {!canBook && <div className={`appointment-unavailable ${statusClass}`} role="status"><b>{statusLabel}</b><p>{pending ? (doctor.submittedByDoctor ? 'This doctor\'s qualifications are awaiting admin approval, so booking is disabled.' : 'This doctor was added by an administrator and is awaiting verification, so booking is disabled.') : deactivated ? 'This doctor\'s account was deactivated by an administrator, so booking is disabled. Existing appointments are not changed by this demo.' : doctor.status === 'ON_LEAVE' ? 'This doctor is currently on leave and is not accepting appointments.' : doctor.status === 'PENDING' || doctor.status === 'REJECTED' ? 'This doctor is not currently accepting appointments.' : 'This doctor is not accepting appointments right now.'}</p></div>}
          {(isAuthenticated && isPatient) ? (
            <>
              {!confirmedAppointment && <><fieldset className="appointment-fields" disabled={!canBook}><legend className="visually-hidden">Appointment details</legend>
                <div className="appointment-date-group"><b className="appointment-label">Select a date</b><div className="appointment-dates">{dates.map(date => { const dateInfo = datesLabel(date); return <button key={dateInfo.value} type="button" className={`appointment-date${selectedDate === dateInfo.value ? ' selected' : ''}`} aria-pressed={selectedDate === dateInfo.value} onClick={() => setSelectedDate(dateInfo.value)}><span>{dateInfo.weekday}</span><b>{dateInfo.day}</b><small>{dateInfo.month}</small></button> })}</div></div>
                <div className="appointment-time-group"><b className="appointment-label">Available times</b><div className="appointment-time-slots">{timeSlots.map(time => <button key={time} type="button" className={`appointment-time${selectedTime === time ? ' selected' : ''}`} aria-pressed={selectedTime === time} onClick={() => setSelectedTime(time)}>{time}</button>)}</div></div>
                <SelectDropdown label="Consultation type" placeholder="Select visit type" value={consultationType} options={[{ value: 'first-visit', label: 'First visit' }, { value: 'follow-up', label: 'Follow-up visit' }, { value: 'ongoing-care', label: 'Ongoing care' }]} onChange={setConsultationType} disabled={!canBook} />
                <label className="appointment-reason"><span className="appointment-label">Reason for visit</span><textarea value={appointmentReason} onChange={event => setAppointmentReason(event.target.value)} placeholder="Briefly share what you need help with" rows="3" /></label>
                <button className="appointment-submit" type="button" onClick={submitBooking} disabled={!canBook || !selectedDate || !selectedTime}>Continue to appointment <ArrowRight size={16} /></button>
              </fieldset>{bookingError && <p className="appointment-error" role="alert">{bookingError}</p>}</>}
              {confirmedAppointment && <div className="appointment-confirmed" role="status">
                <span className="appointment-confirmed-icon"><CheckIcon size={18} /></span>
                <b>Appointment requested</b>
                <p>Your visit with {doctor.name} on <b>{confirmedDateLabel}</b> at <b>{confirmedAppointment.time}</b> was saved as <b>Pending</b>. It now appears in your dashboard and on the doctor&#8217;s dashboard for this demo session.</p>
                <div className="appointment-confirmed-actions"><a href="/patient/appointments">View my appointments</a><a href="/doctors">Back to doctors</a></div>
              </div>}
            </>
          ) : (
            <div className="appointment-auth-required">
              <p><b>Patient login required</b></p>
              <p>Please log in as a patient to book an appointment with {doctor.name}.</p>
              <button className="appointment-submit" type="button" onClick={() => { setIntendedDestination(window.location.pathname + window.location.search); window.location.href = '/login'; }}>Log in to book <ArrowRight size={16} /></button>
              <p className="appointment-disclaimer">Demo mode: any email and password will sign you in as a patient.</p>
            </div>
          )}
          <p className="appointment-disclaimer">This demo appointment is stored in your browser session only — no real booking is sent to a server.</p>
        </aside>
      </div>
    </main>
    <div className="page-return-area"><a className="page-return-button" href="/doctors">Back to Doctors</a></div>
    <Footer page="doctors" />
  </div>
}

function DoctorDetailsNotFound() {
  return <div className="doctors-page doctor-details-page"><div className="doctors-page-top"><Navigation page="doctors" /></div><main className="doctor-detail-content"><div className="doctor-not-found"><span className="eyebrow">DOCTOR PROFILE</span><h1>We couldn’t find this doctor</h1><p>The profile may have moved or the link may be incorrect.</p><a className="profile-button" href="/doctors">Back to Doctors</a></div></main><Footer page="doctors" /></div>
}

function SectionHeading({ eyebrow, title, text, align = '' }) {
  return <div className={`section-heading ${align}`}><span className="eyebrow">{eyebrow}</span><h2>{title}</h2>{text && <p>{text}</p>}</div>
}

function SpecialtySection() {
  return <section className="specialties section-pad" id="specialties">
    <SectionHeading eyebrow="CARE FOR EVERY PART OF YOU" title={<>Find care for<br />what matters.</>} text="Explore a range of specialties and find the right care for your needs." align="centered" />
    <div className="specialty-grid">{specialties.map((item, index) => <a className="specialty-card" href={`/doctors?specialty=${encodeURIComponent(item.name)}`} key={item.name}><span className={`specialty-icon ${item.color}`}><item.symbol /></span><span className="specialty-info"><b>{item.name}</b><small>{item.detail}</small></span><span className="card-index">0{index + 1}</span><span className="specialty-arrow"><ArrowUpRight size={15} /></span></a>)}</div>
  </section>
}

function DoctorCard({ doctor }) {
  return <article className="doctor-card"><div className={`doctor-image ${doctor.color}`}><img src={doctor.image} alt={doctor.name} /><a className="doctor-image-link" href={`/doctors/${doctor.id}`} aria-label={`View ${doctor.name}'s profile`} /><span className="availability"><i /> Available this week</span><span className="rating"><StarIcon size={13} /> {doctor.rating}</span></div><div className="doctor-details"><div><h3>{doctor.name}</h3><p>{doctor.specialty}</p></div><span className="doctor-arrow"><ArrowUpRight size={16} /></span><div className="doctor-meta"><span><span className="meta-check"><CheckIcon size={12} /></span> Verified professional</span><span>{doctor.experience}</span></div></div></article>
}

function DoctorsSection() {
  return <section className="doctors-section section-pad" id="doctors"><div className="doctors-heading"><SectionHeading eyebrow="MEET YOUR CARE TEAM" title={<>People you can<br /><em>trust with your health.</em></>} text="Get to know experienced professionals ready to support your wellbeing." /><a className="text-link" href="/doctors">Browse all doctors <ArrowRight size={15} /></a></div><div className="doctor-grid">{doctors.map(doctor => <DoctorCard doctor={doctor} key={doctor.name} />)}</div></section>
}

function HowItWorks() {
  return <section className="how-section section-pad" id="about"><SectionHeading eyebrow="A CLEARER PATH TO CARE" title={<>Your next visit,<br /><em>made simple.</em></>} text="Finding the care you need can feel easy. Here’s how to get started." /><div className="steps-grid">{steps.map(step => <article className="step-card" key={step.number}><span className="step-number">{step.number}</span><span className="step-symbol">{step.number === '01' ? <SearchIcon /> : step.number === '02' ? <CalendarIcon /> : <PinIcon />}</span><h3>{step.title}</h3><p>{step.description}</p><span className="step-line" /></article>)}</div></section>
}

function WhyChooseUs() {
  return <section className="why-section section-pad"><div className="why-copy"><SectionHeading eyebrow="CARE WITH YOU IN MIND" title={<>Good care starts<br />with <em>feeling cared for.</em></>} text="We bring trusted professionals and thoughtful tools together to make your healthcare experience feel more personal." /><a className="text-link" href="#contact">Get to know Carepoint <ArrowRight size={15} /></a></div><div className="why-list"><article><span>01</span><div><b>Trusted professionals</b><p>Explore verified doctors with experience across a wide range of specialties.</p></div></article><article><span>02</span><div><b>Care that fits your day</b><p>See options and find a visit time that works with your schedule.</p></div></article><article><span>03</span><div><b>Your needs come first</b><p>Make informed choices with clear, patient-friendly information.</p></div></article></div><div className="care-mark" aria-hidden="true">+</div></section>
}

function PatientCTA() {
  return <section className="patient-cta" id="contact"><div className="cta-orbit" /><div className="cta-copy"><span className="eyebrow light">YOUR HEALTH, YOUR NEXT STEP</span><h2>Feel good about<br />finding your <em>care.</em></h2><p>Take the next step toward the support you deserve. The right doctor is closer than you think.</p><a className="dark-button" href="/doctors">Find a doctor <ArrowRight size={16} /></a></div><div className="cta-art"><img src="https://images.unsplash.com/photo-1576091160399-112ba8d25d1d?auto=format&fit=crop&w=800&q=85" alt="Doctor speaking with a patient" /><div className="cta-badge"><span><MedicalCrossIcon size={15} /></span><b>Here for your<br />health journey</b></div></div></section>
}

function Footer({ page = 'home' }) {
  const homeHref = page === 'doctors' ? '/' : ''
  return <footer className="footer"><div className="footer-main"><div className="footer-brand"><Brand page={page} /><p>Healthcare that works for you.<br />Care you can count on.</p></div><div className="footer-column"><b>Explore</b><a href="/doctors">Find a doctor</a><a href={`${homeHref}/#specialties`}>Specialties</a><a href={`${homeHref}/#about`}>How it works</a></div><div className="footer-column"><b>Carepoint</b><a href={`${homeHref}/#about`}>About us</a><a href={`${homeHref}/#contact`}>Contact</a><a href={`${homeHref}/#contact`}>Help center</a></div><div className="footer-contact"><span className="eyebrow light">HERE WHEN YOU NEED US</span><b>Care starts with a conversation.</b><a href="mailto:contact@carepoint.example">contact@carepoint.example</a></div></div><div className="footer-bottom"><span>© {new Date().getFullYear()} Carepoint</span><span>Made with care, for your health <span className="footer-heart"><MedicalCrossIcon size={12} /></span></span><div><a href="#privacy">Privacy</a><a href="#terms">Terms</a></div></div></footer>
}

// Inner app content with protected routing
function AppContent() {
  const { isAuthenticated, setIntendedDestination } = useAuth()

  const pathname = window.location.pathname.replace(/\/+$/, '') || '/'
  const searchParams = new URLSearchParams(window.location.search)
  // Shared doctor source: base directory sample data plus any doctors an admin
  // has added this browser session (see src/data/doctorDirectory.js).
  const directoryDoctors = loadDirectoryDoctors()
  const directorySpecialties = specialtiesOf(directoryDoctors)
  const showDashboardReturn = pathname === '/doctors' && searchParams.get('from') === 'patient-dashboard'
  const doctorDetailsMatch = pathname.match(/^\/doctors\/([^/]+)$/)
  const doctorId = doctorDetailsMatch ? decodeURIComponent(doctorDetailsMatch[1]) : ''
  const selectedDoctor = directoryDoctors.find(doctor => doctor.id === doctorId)
  const isDoctorsPage = pathname === '/doctors'
  const requestedSpecialty = isDoctorsPage ? (searchParams.get('specialty') ?? '') : ''
  const requestedAvailability = isDoctorsPage ? (searchParams.get('availability') ?? '') : ''
  const initialFilters = isDoctorsPage ? {
    name: searchParams.get('name') ?? '',
    specialty: directorySpecialties.includes(requestedSpecialty) ? requestedSpecialty : '',
    location: searchParams.get('location') ?? '',
    availability: availabilityOptions.includes(requestedAvailability) ? requestedAvailability : '',
  } : null
  const isLoginPage = pathname === '/login'
  const isRegisterPage = pathname === '/register'
  const isForgotPasswordPage = pathname === '/forgot-password'
  const isAuthRoute = isLoginPage || isRegisterPage || isForgotPasswordPage
  const isPatientDashboard = pathname === '/patient/dashboard'
  const isPatientAppointments = pathname === '/patient/appointments'
  const isPatientProfile = pathname === '/patient/profile'
  const isPatientNotifications = pathname === '/patient/notifications'
  const isDoctorDashboard = pathname === '/doctor/dashboard'
  const isDoctorAppointments = pathname === '/doctor/appointments'
  const isDoctorSchedule = pathname === '/doctor/schedule'
  const isDoctorProfile = pathname === '/doctor/profile'
  const isDoctorQualifications = pathname === '/doctor/qualifications'
  const isAdminRoute = pathname === '/admin' || pathname.startsWith('/admin/')
  const adminSection = isAdminRoute ? (pathname.replace(/^\/admin\/?/, '') || 'dashboard') : ''
  const isAdminDashboard = adminSection === 'dashboard'
  // The admin doctor-creation form was removed; any old bookmark or link to
  // /admin/doctors/new now falls through to doctor management so it still lands
  // on a working review page rather than a dead form.
  const isAdminDoctors = adminSection === 'doctors' || adminSection === 'doctors/new'
  const isAdminPatients = adminSection === 'patients'
  const isAdminAppointments = adminSection === 'appointments'
  const isAdminSpecialists = adminSection === 'specialists'
  const isAdminUsers = adminSection === 'users'
  const isAdminReports = adminSection === 'reports'
  const isAdminAuditLogs = adminSection === 'audit-logs'
  const isAdminSettings = adminSection === 'settings'

  // Determine which route group we're in for styling
  const isPatientRoute = pathname.startsWith('/patient/')
  const isDoctorRoute = pathname.startsWith('/doctor/')

  // Save intended destination for protected routes when not authenticated
  if (!isAuthenticated && (isPatientRoute || isDoctorRoute || isAdminRoute)) {
    setIntendedDestination(pathname + window.location.search)
  }

  // Public routes - accessible to everyone
  const publicRoutes = (
    <>
      {isLoginPage ? <LoginPage /> : isRegisterPage ? <RegisterPage /> : isForgotPasswordPage ? <ForgotPasswordPage /> :
        doctorDetailsMatch ? (selectedDoctor ? <DoctorDetailsPage doctor={selectedDoctor} /> : <DoctorDetailsNotFound />) :
        isDoctorsPage ? <DoctorsPage doctors={directoryDoctors} specialtyOptions={directorySpecialties} showDashboardReturn={showDashboardReturn} initialFilters={initialFilters} /> :
        <><Hero /><SearchPanel /><SpecialtySection /><DoctorsSection /><HowItWorks /><WhyChooseUs /><PatientCTA /><Footer /></>}
    </>
  )

  // Patient routes - only authenticated patients
  const patientRoutes = (
    <RequirePatient
      fallback={<div className="auth-redirect"><p>Redirecting to login...</p></div>}
    >
      <main className={`site-shell${isAuthRoute ? ' site-shell--auth' : ''}`}>
        <div className="desktop-page">
          {isPatientDashboard ? <PatientDashboard doctors={directoryDoctors} /> :
           isPatientAppointments ? <PatientAppointments doctors={directoryDoctors} /> :
           isPatientProfile ? <PatientProfile /> :
           isPatientNotifications ? <PatientNotifications /> :
           <PatientDashboard doctors={directoryDoctors} />}
        </div>
      </main>
    </RequirePatient>
  )

  // Doctor routes - only authenticated doctors
  const doctorRoutes = (
    <RequireDoctor
      fallback={<div className="auth-redirect"><p>Redirecting to login...</p></div>}
    >
      <main className={`site-shell${isAuthRoute ? ' site-shell--auth' : ''}`}>
        <div className="desktop-page">
          {isDoctorDashboard ? <DoctorDashboard /> :
           isDoctorAppointments ? <DoctorAppointments /> :
           isDoctorSchedule ? <DoctorSchedule /> :
           isDoctorProfile ? <DoctorProfile /> :
           isDoctorQualifications ? <DoctorQualifications /> :
           <DoctorDashboard />}
        </div>
      </main>
    </RequireDoctor>
  )

  // Admin routes - only authenticated admins
  const adminRoutes = (
    <RequireAdmin
      fallback={<div className="auth-redirect"><p>Redirecting to login...</p></div>}
    >
      <main className={`site-shell${isAuthRoute ? ' site-shell--auth' : ''}`}>
        <div className="desktop-page">
          {isAdminDashboard ? <AdminDashboard doctors={directoryDoctors} /> :
           isAdminDoctors ? <AdminDoctorVerification doctors={directoryDoctors} /> :
           isAdminPatients ? <AdminPatients /> :
           isAdminAppointments ? <AdminAppointments /> :
           isAdminSpecialists ? <AdminSpecialists /> :
           isAdminUsers ? <AdminUsers /> :
           isAdminReports ? <AdminReports /> :
           isAdminAuditLogs ? <AdminAuditLogs /> :
           isAdminSettings ? <AdminSettings /> :
           <AdminPlaceholder section={adminSection} />}
        </div>
      </main>
    </RequireAdmin>
  )

  return (
    <div className="desktop-page">
      {isAuthRoute ? (
        // Auth pages - redirect if already authenticated
        <RedirectIfAuthenticated>
          <main className="site-shell site-shell--auth">{publicRoutes}</main>
        </RedirectIfAuthenticated>
      ) : isPatientRoute ? (
        patientRoutes
      ) : isDoctorRoute ? (
        doctorRoutes
      ) : isAdminRoute ? (
        adminRoutes
      ) : (
        // Public routes
        <main className="site-shell">{publicRoutes}</main>
      )}
    </div>
  )
}

// Main App component with AuthProvider
function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  )
}

export default App

