import { useCallback, useEffect, useRef, useState } from 'react'
import { AdminHeader, AdminSidebar } from './AdminLayout.jsx'
import {
  createDoctorInvitation,
  listDoctorInvitations,
  parseCreatedDoctorInvitation,
  parseDoctorInvitationList,
  resendDoctorInvitation,
  revokeDoctorInvitation,
} from '../../api/doctorInvitations.js'
import { ApiRequestError } from '../../api/client.js'
import './AdminDoctorInvitations.css'

const INVITATION_STATUS_LABELS = {
  pending: 'Pending',
  accepted: 'Accepted',
  expired: 'Expired',
  revoked: 'Revoked',
}

function formatDateTime(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Not available'
}

function requestErrorMessage(error, fallback) {
  if (error instanceof ApiRequestError && error.status === 429) {
    return 'Too many requests. Please wait a little while and try again.'
  }
  if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500) {
    return error.message || fallback
  }
  return fallback
}

function managementRequestError(error, fallback) {
  if (error instanceof ApiRequestError && error.status === 401) {
    return 'Your session has expired. Sign in again to manage Doctor invitations.'
  }
  if (error instanceof ApiRequestError && error.status === 403) {
    return 'You do not have permission to manage Doctor invitations.'
  }
  return requestErrorMessage(error, fallback)
}

function formatExpiry(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Not available'
}

function validateDoctorInvitationFields({ firstName, lastName, email, phone } = {}) {
  if (typeof firstName !== 'string' || !firstName.trim()) {
    return "Enter the doctor's first name."
  }
  if (firstName.trim().length > 200) {
    return 'First name is too long.'
  }
  if (typeof lastName !== 'string' || !lastName.trim()) {
    return "Enter the doctor's last name."
  }
  if (lastName.trim().length > 200) {
    return 'Last name is too long.'
  }
  const normalizedEmail = typeof email === 'string'
    ? email.replace(/^ +| +$/g, '').toLowerCase()
    : ''
  if (typeof email !== 'string'
    || email.length > 254
    || /[\r\n\0]/.test(email)
    || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalizedEmail)) {
    return 'Enter a valid email address.'
  }
  if (phone !== undefined && phone !== null && phone !== '') {
    if (typeof phone !== 'string' || phone.length > 40 || /[\r\n\0]/.test(phone)) {
      return 'Enter a valid phone number.'
    }
  }
  return ''
}

export function AdminDoctorInvitationsPage() {
  const [firstName, setFirstName] = useState('')
  const [lastName, setLastName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [feedback, setFeedback] = useState(null)
  const [createdInvitation, setCreatedInvitation] = useState(null)
  const [sending, setSending] = useState(false)
  const [invitations, setInvitations] = useState([])
  const [invitationsLoading, setInvitationsLoading] = useState(true)
  const [invitationsError, setInvitationsError] = useState('')
  const [managementFeedback, setManagementFeedback] = useState(null)
  const [busyInvitationId, setBusyInvitationId] = useState('')
  const [busyResendEmail, setBusyResendEmail] = useState('')
  const submitting = useRef(false)
  const managing = useRef(false)
  const requestSequence = useRef(0)

  const loadInvitations = useCallback(async () => {
    const requestId = ++requestSequence.current
    try {
      const result = await listDoctorInvitations()
      const parsed = parseDoctorInvitationList(result)
      if (!parsed) {
        throw new Error('Carepoint returned an unexpected invitation list.')
      }
      if (requestId === requestSequence.current) {
        setInvitationsError('')
        setInvitations(parsed)
      }
      return true
    } catch (error) {
      if (requestId === requestSequence.current) {
        setInvitationsError(managementRequestError(error, 'Doctor invitations could not be loaded. Please try again.'))
      }
      return false
    } finally {
      if (requestId === requestSequence.current) setInvitationsLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => {
      if (active) loadInvitations()
    })
    return () => {
      active = false
      requestSequence.current += 1
    }
  }, [loadInvitations])

  async function revokePendingInvitation(invitation) {
    if (managing.current || busyInvitationId || busyResendEmail) return
    if (!window.confirm(`Revoke the pending invitation for ${invitation.email}? This invitation link can no longer be used.`)) return

    managing.current = true
    setBusyInvitationId(invitation.id)
    setManagementFeedback(null)
    try {
      const result = await revokeDoctorInvitation(invitation.id)
      if (result?.message !== 'Doctor invitation revoked.') {
        throw new Error('Carepoint returned an unexpected revocation response.')
      }
      setManagementFeedback({ type: 'success', text: 'Doctor invitation revoked. A new invitation can now be sent to this email.' })
    } catch (error) {
      setManagementFeedback({
        type: 'error',
        text: managementRequestError(error, 'Carepoint could not revoke the invitation. Please try again.'),
      })
    } finally {
      managing.current = false
      setBusyInvitationId('')
      await loadInvitations()
    }
  }

  async function resendPendingInvitation(invitation) {
    if (managing.current || busyInvitationId || busyResendEmail) return
    if (!window.confirm(`Resend the invitation to ${invitation.email}? The previous pending invitation will be revoked and a new email will be sent.`)) return

    managing.current = true
    setBusyResendEmail(invitation.email)
    setManagementFeedback(null)
    try {
      const result = await resendDoctorInvitation({ email: invitation.email })
      if (!parseCreatedDoctorInvitation(result)) {
        throw new Error('Carepoint returned an unexpected invitation response.')
      }
      setManagementFeedback({ type: 'success', text: 'A new Doctor invitation email was sent with a fresh invitation link.' })
    } catch (error) {
      setManagementFeedback({
        type: 'error',
        text: managementRequestError(error, 'Carepoint could not resend the invitation. Please try again.'),
      })
    } finally {
      managing.current = false
      setBusyResendEmail('')
      await loadInvitations()
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    const validationError = validateDoctorInvitationFields({ firstName, lastName, email, phone })
    setFieldError(validationError)
    setFeedback(null)
    if (validationError) return

    submitting.current = true
    setSending(true)
    setCreatedInvitation(null)
    try {
      const result = await createDoctorInvitation({
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        phone: phone.trim() || undefined,
      })
      // The HTTP success response carries `expiresAt` as an ISO string, so
      // validate it with the shared contract parser instead of `instanceof
      // Date` (which can never hold for parsed JSON and mislabeled every
      // successful invitation as an unexpected response).
      const created = parseCreatedDoctorInvitation(result)
      if (!created) {
        setFeedback({ type: 'error', text: 'Carepoint returned an unexpected invitation response.' })
        return
      }
      // The form fields (including the email) are cleared on success, so the
      // recipient is captured here for the confirmation box.
      setCreatedInvitation({ ...created, email: email.trim() })
      setFeedback({ type: 'success', text: result.message })
      setFirstName('')
      setLastName('')
      setEmail('')
      setPhone('')
    } catch (error) {
      setFeedback({
        type: 'error',
        text: requestErrorMessage(error, 'Carepoint could not send the doctor invitation. Please try again.'),
      })
    } finally {
      submitting.current = false
      setSending(false)
    }
  }

  function renderForm() {
    return (
      <div className="patient-dashboard admin-dashboard admin-doctor-invitations-page">
        <AdminHeader />
        <div className="patient-dashboard-shell">
          <AdminSidebar activeSection="doctor-invitations" />
          <main className="patient-dashboard-main">
            <div className="patient-dashboard-heading">
              <div>
                <span className="patient-overline">ADMIN · INVITE</span>
                <h1>Invite a Doctor</h1>
                <p>Send a secure, expiring invitation to a doctor by email. The invited doctor will create their account through the invitation link and their professional profile will remain pending until you approve it.</p>
              </div>
            </div>

            {fieldError && <p className="admin-invitation-field-error" role="alert">{fieldError}</p>}

            {feedback && (
              <div className={`admin-invitation-result admin-invitation-result--${feedback.type}`} role="status" aria-live="polite">
                <div className="admin-invitation-result-copy">
                  <h2>{feedback.type === 'success' ? 'Invitation sent' : 'Invitation could not be sent'}</h2>
                  <p>{feedback.text}</p>
                </div>
              </div>
            )}

            {createdInvitation && (
              <div className="admin-invitation-result admin-invitation-result--success" role="status" aria-live="polite">
                <div className="admin-invitation-result-copy">
                  <h2>Invitation sent</h2>
                  <p>Invitation ID <strong>{createdInvitation.id}</strong> sent to <strong>{createdInvitation.email}</strong>. Expires <strong>{formatExpiry(createdInvitation.expiresAt)}</strong>.</p>
                  <p>The doctor must use the invitation link in their email to complete registration. Their professional profile will remain pending until an administrator approves it.</p>
                </div>
              </div>
            )}

            <form className="admin-invitation-form" onSubmit={submit} noValidate>
              <div className="admin-invitation-field">
                <label htmlFor="doctor-invite-first-name">First name</label>
                <input
                  id="doctor-invite-first-name"
                  name="firstName"
                  type="text"
                  autoComplete="given-name"
                  value={firstName}
                  onChange={event => setFirstName(event.target.value)}
                  placeholder="First name"
                  required
                  aria-invalid={Boolean(fieldError)}
                />
              </div>
              <div className="admin-invitation-field">
                <label htmlFor="doctor-invite-last-name">Last name</label>
                <input
                  id="doctor-invite-last-name"
                  name="lastName"
                  type="text"
                  autoComplete="family-name"
                  value={lastName}
                  onChange={event => setLastName(event.target.value)}
                  placeholder="Last name"
                  required
                  aria-invalid={Boolean(fieldError)}
                />
              </div>
              <div className="admin-invitation-field">
                <label htmlFor="doctor-invite-email">Email address</label>
                <input
                  id="doctor-invite-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  placeholder="doctor@clinic.example"
                  required
                  aria-invalid={Boolean(fieldError)}
                />
              </div>
              <div className="admin-invitation-field">
                <label htmlFor="doctor-invite-phone">Phone number (optional)</label>
                <input
                  id="doctor-invite-phone"
                  name="phone"
                  type="tel"
                  autoComplete="tel"
                  value={phone}
                  onChange={event => setPhone(event.target.value)}
                  placeholder="+1 555 0100"
                  aria-invalid={Boolean(fieldError)}
                />
              </div>
              <button
                type="submit"
                className="admin-invitation-button"
                disabled={sending}
                aria-busy={sending}
              >
                {sending ? <><span className="auth-spinner" />Sending…</> : 'Send Doctor Invitation'}
              </button>
            </form>

            <div className="admin-invitation-management">
              <h2>Doctor Invitation Management</h2>
              <p className="admin-invitation-list-note">
                Recent Doctor invitations are listed below. A pending invitation blocks another invitation to the same email address until it is revoked or expires. Revoke a pending invitation to release the email address, or resend to revoke it and email a fresh invitation link.
              </p>

              {invitationsLoading && <p className="admin-invitation-list-loading" role="status" aria-live="polite">Loading invitations…</p>}

              {invitationsError && <p className="admin-invitation-field-error" role="alert">{invitationsError}</p>}

              {managementFeedback && (
                <div className={`admin-invitation-result admin-invitation-result--${managementFeedback.type}`} role="status" aria-live="polite">
                  <div className="admin-invitation-result-copy">
                    <h2>{managementFeedback.type === 'success' ? 'Invitation updated' : 'Invitation action failed'}</h2>
                    <p>{managementFeedback.text}</p>
                  </div>
                </div>
              )}

              {!invitationsLoading && !invitationsError && (
                invitations.length === 0
                  ? <p className="admin-invitation-list-note">No Doctor invitations yet. Invitations you send above will appear here.</p>
                  : (
                    <table className="admin-invitation-table">
                      <thead>
                        <tr>
                          <th scope="col">Doctor email</th>
                          <th scope="col">Status</th>
                          <th scope="col">Created</th>
                          <th scope="col">Expires</th>
                          <th scope="col">Invited by</th>
                          <th scope="col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invitations.map(item => (
                          <tr key={item.id}>
                            <td>
                              <span className="admin-invitation-doctor-name">{item.firstName} {item.lastName}</span>
                              <span className="admin-invitation-doctor-email">{item.email}</span>
                            </td>
                            <td>
                              <span className={`admin-invitation-status admin-invitation-status--${item.status}`}>
                                {INVITATION_STATUS_LABELS[item.status]}
                              </span>
                            </td>
                            <td>{formatDateTime(item.createdAt)}</td>
                            <td>{formatDateTime(item.expiresAt)}</td>
                            <td>
                              <span className="admin-invitation-inviter-email">{item.invitedByEmail}</span>
                              {item.invitedByUserId && <span className="admin-invitation-inviter-id">ID {item.invitedByUserId}</span>}
                            </td>
                            <td>
                              {item.status === 'pending' ? (
                                <div className="admin-invitation-actions">
                                  <button
                                    type="button"
                                    className="admin-invitation-revoke"
                                    onClick={() => revokePendingInvitation(item)}
                                    disabled={Boolean(busyInvitationId) || Boolean(busyResendEmail)}
                                    aria-busy={busyInvitationId === item.id}
                                  >
                                    {busyInvitationId === item.id ? 'Revoking…' : 'Revoke'}
                                  </button>
                                  <button
                                    type="button"
                                    className="admin-invitation-resend"
                                    onClick={() => resendPendingInvitation(item)}
                                    disabled={Boolean(busyInvitationId) || Boolean(busyResendEmail)}
                                    aria-busy={busyResendEmail === item.email}
                                  >
                                    {busyResendEmail === item.email ? 'Resending…' : 'Resend'}
                                  </button>
                                </div>
                              ) : <span className="admin-invitation-actions-none" aria-label="No actions available">—</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )
              )}
            </div>

            <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
          </main>
        </div>
      </div>
    )
  }

  return <>{renderForm()}</>
}

export default AdminDoctorInvitationsPage