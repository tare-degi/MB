import { useCallback, useEffect, useReducer, useState } from 'react'
import { getDoctorProfile } from '../../api/doctorProfile.js'
import { ApiRequestError } from '../../api/client.js'
import { doctorProfileReducer, initialDoctorProfileState } from './doctorWorkspaceModel.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import { LogoutButton } from '../common/LogoutButton.jsx'
import DoctorProfile from './DoctorProfile.jsx'
import DoctorSchedulePage from './DoctorSchedulePage.jsx'
import DoctorAppointmentsPage from './DoctorAppointmentsPage.jsx'
import DoctorOffersPage from './DoctorOffersPage.jsx'
import DoctorDashboardPage from './DoctorDashboardPage.jsx'
import DoctorNotificationsPage from './DoctorNotificationsPage.jsx'
import DoctorReviewsPage from './DoctorReviewsPage.jsx'
import DoctorQualificationsPage from './DoctorQualificationsPage.jsx'
import DoctorAccountPage from './DoctorAccountPage.jsx'
import './DoctorWorkspace.css'

function initials(name = '') {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map(part => part[0].toUpperCase()).join('') || 'DR'
}

function DoctorWorkspaceSidebar({ activePage }) {
  const isActive = page => activePage === page
  return <aside className="patient-sidebar doctor-sidebar doctor-workspace-sidebar" aria-label="Doctor navigation">
    <span className="patient-sidebar-label">DOCTOR MENU</span>
    <nav>
      <h2 className="doctor-nav-group">Workspace</h2>
      <a className={isActive('dashboard') ? 'active' : undefined}
        href="/doctor/dashboard"
        aria-current={isActive('dashboard') ? 'page' : undefined}>
        <Icon name="dashboard" />Dashboard
      </a>
      <a className={isActive('appointments') ? 'active' : undefined}
        href="/doctor/appointments"
        aria-current={isActive('appointments') ? 'page' : undefined}>
        <Icon name="calendar" />Appointments
      </a>
      <a className={isActive('offers') ? 'active' : undefined}
        href="/doctor/offers"
        aria-current={isActive('offers') ? 'page' : undefined}>
        <Icon name="plus" />Offers
      </a>
      <a className={isActive('schedule') ? 'active' : undefined}
        href="/doctor/schedule"
        aria-current={isActive('schedule') ? 'page' : undefined}>
        <Icon name="clock" />Schedule
      </a>
      <h2 className="doctor-nav-group">Professional</h2>
      <a className={isActive('profile') ? 'active' : undefined}
        href="/doctor/profile"
        aria-current={isActive('profile') ? 'page' : undefined}>
        <Icon name="person" />Profile
      </a>
      <a className={isActive('qualifications') ? 'active' : undefined}
        href="/doctor/qualifications"
        aria-current={isActive('qualifications') ? 'page' : undefined}>
        <Icon name="check" />Qualifications
      </a>
      <h2 className="doctor-nav-group">Communication</h2>
      <a className={isActive('notifications') ? 'active' : undefined}
        href="/doctor/notifications"
        aria-current={isActive('notifications') ? 'page' : undefined}>
        <Icon name="bell" />Notifications
      </a>
      <a className={isActive('reviews') ? 'active' : undefined}
        href="/doctor/reviews"
        aria-current={isActive('reviews') ? 'page' : undefined}>
        <Icon name="star" />Reviews
      </a>
      <h2 className="doctor-nav-group">Settings</h2>
      <a className={isActive('account') ? 'active' : undefined}
        href="/doctor/account"
        aria-current={isActive('account') ? 'page' : undefined}>
        <Icon name="shield" />Account &amp; Security
      </a>
    </nav>
    <div className="patient-sidebar-help">
      <span className="patient-help-icon"><Icon name="plus" size={17} /></span>
      <b>Care for your community</b>
      <p>Your professional workspace and approval status are available here.</p>
    </div>
  </aside>
}

function DoctorWorkspaceHeader({ user, photoUrl }) {
  const name = user?.name || 'Doctor'
  const [brokenPhoto, setBrokenPhoto] = useState(false)
  const [loadedUrl, setLoadedUrl] = useState(photoUrl)
  if (loadedUrl !== photoUrl) {
    setLoadedUrl(photoUrl)
    setBrokenPhoto(false)
  }
  const showPhoto = photoUrl && !brokenPhoto
  return <header className="patient-dashboard-topbar doctor-dashboard-topbar">
    <a href="/" className="patient-brand" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <div className="patient-topbar-actions">
      <div className="patient-avatar-link" aria-label={`${name}, Doctor account`}>
        <span className="patient-avatar doctor-avatar">
          {showPhoto
            ? <img src={photoUrl} alt="" onError={() => setBrokenPhoto(true)} />
            : initials(name)}
        </span>
        <span className="patient-avatar-name"><b>{name}</b><small>Doctor account</small></span>
      </div>
      <LogoutButton />
    </div>
  </header>
}

export default function DoctorWorkspace({ activePage = 'dashboard' }) {
  const { user: sessionUser } = useAuth()
  const [profileState, dispatch] = useReducer(doctorProfileReducer, initialDoctorProfileState)

  const loadProfile = useCallback(async () => {
    dispatch({ type: 'loading' })
    try {
      dispatch({ type: 'loaded', profile: await getDoctorProfile() })
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 404) {
        dispatch({ type: 'missing' })
      } else {
        dispatch({ type: 'failed' })
      }
    }
  }, [])

  useEffect(() => {
    if (activePage === 'schedule') return
    loadProfile()
  }, [activePage, loadProfile])

  const headerUser = profileState.profile?.user ?? sessionUser
  const headerPhotoUrl = profileState.profile?.profile?.photoUrl ?? null

  return <div className="patient-dashboard doctor-dashboard doctor-workspace">
    <DoctorWorkspaceHeader user={headerUser} photoUrl={headerPhotoUrl} />
    <div className="patient-dashboard-shell">
      <DoctorWorkspaceSidebar activePage={activePage} />
      <main className="patient-dashboard-main doctor-dashboard-main" aria-live="polite">
        {activePage === 'schedule' ? <DoctorSchedulePage />
          : activePage === 'appointments' ? <DoctorAppointmentsPage />
          : activePage === 'offers' ? <DoctorOffersPage />
          : activePage === 'notifications' ? <DoctorNotificationsPage />
          : activePage === 'reviews' ? <DoctorReviewsPage />
          : activePage === 'qualifications' ? <DoctorQualificationsPage />
  : activePage === 'account' ? <DoctorAccountPage />
  : activePage === 'dashboard' ? <DoctorDashboardPage data={profileState.profile} />
  : profileState.status === 'loading' ? <div className="doctor-profile-state" role="status">
            <span className="doctor-profile-state-icon"><Icon name="person" size={20} /></span>
            <div>
              <h1>Loading your Doctor profile</h1>
              <p>Fetching your professional details from Carepoint…</p>
            </div>
            <span className="doctor-profile-state-spinner" aria-hidden="true" />
          </div>
          : profileState.status === 'error' ? <div className="doctor-profile-state error" role="alert">
            <span className="doctor-profile-state-icon"><Icon name="close" size={20} /></span>
            <div>
              <h1>Profile unavailable</h1>
              <p>Your Doctor profile could not be loaded. Please try again.</p>
              <button type="button" className="doctor-workspace-retry" onClick={loadProfile}>Try again</button>
            </div>
          </div>
            : profileState.status === 'missing' ? <div className="doctor-profile-state">
              <span className="doctor-profile-state-icon"><Icon name="person" size={20} /></span>
              <div>
                <h1>Doctor profile not found</h1>
                <p>Your account does not have a professional profile yet. Please contact Carepoint support.</p>
              </div>
            </div>
              : <DoctorProfile data={profileState.profile} onSave={loadProfile} />}
      </main>
    </div>
  </div>
}
