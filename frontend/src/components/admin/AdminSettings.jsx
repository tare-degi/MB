import { useMemo, useState } from 'react'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import './AdminDashboard.css'

// Admin settings (frontend prototype). Settings are stored in sessionStorage
// for this browser tab only. No backend or database exists — changes are not
// shared across devices or sessions. This is a UI preview only.

const SETTINGS_KEY = 'carepoint-admin-settings'

const defaultSettings = {
  // General
  platformName: 'Carepoint',
  platformDescription: 'Your trusted healthcare booking platform',
  contactEmail: 'carepointsupport2@gmail.com',
  contactPhone: '+1 (555) 000-0000',

  // Appointment Settings
  defaultDuration: 30, // minutes
  appointmentTypes: ['In-person visit', 'Video consultation', 'Phone consultation'],

  // Notification Preferences (admin-facing)
  adminEmailEnabled: true,
  adminEmailNewBooking: true,
  adminEmailCancellation: true,
  adminEmailReschedule: true,
  adminEmailDailySummary: false,

  // Account (display only - no editing)
  adminName: 'Administrator',
  adminRole: 'System Administrator',
  adminEmailAccount: 'admin@carepoint.demo',
}

function loadSettings() {
  try {
    const raw = window.sessionStorage.getItem(SETTINGS_KEY)
    if (!raw) return { ...defaultSettings }
    const parsed = JSON.parse(raw)
    // Merge with defaults to handle new settings
    return { ...defaultSettings, ...parsed }
  } catch {
    return { ...defaultSettings }
  }
}

function saveSettings(settings) {
  try {
    window.sessionStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    return { success: true }
  } catch {
    return { success: false, error: 'Could not save to browser storage. Storage may be full.' }
  }
}

function SettingField({ label, children, description, error }) {
  return (
    <div className="admin-setting-field">
      <label className="admin-setting-label">
        {label}
        {description && <span className="admin-setting-description">{description}</span>}
      </label>
      {children}
      {error && <span className="admin-setting-error" role="alert">{error}</span>}
    </div>
  )
}

function SettingInput({ value, onChange, type = 'text', placeholder, required, error, disabled, readOnly }) {
  return (
    <input
      type={type}
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      required={required}
      disabled={disabled}
      readOnly={readOnly}
      className={`admin-setting-input${error ? ' has-error' : ''}`}
      aria-invalid={error ? 'true' : 'false'}
    />
  )
}

function NotificationPreference({ title, description, checked, onChange, disabled }) {
  return (
    <article className="admin-notification-preference">
      <div className="admin-notification-preference-content">
        <div className="admin-notification-preference-text">
          <h3>{title}</h3>
          <p>{description}</p>
        </div>
      </div>
      <label className="admin-notification-preference-toggle">
        <input
          type="checkbox"
          checked={checked}
          onChange={e => onChange(e.target.checked)}
          disabled={disabled}
        />
        <span className="admin-notification-toggle-track">
          <span className="admin-notification-toggle-thumb"></span>
        </span>
      </label>
    </article>
  )
}

function SectionCard({ title, description, children, gridClassName }) {
  return (
    <article className="admin-settings-card">
      <header className="admin-settings-card-header">
        <h2>{title}</h2>
        <p>{description}</p>
      </header>
      <div className={`admin-settings-grid ${gridClassName || ''}`}>{children}</div>
    </article>
  )
}

export default function AdminSettings() {
  const [settings, setSettings] = useState(() => loadSettings())
  const [draft, setDraft] = useState(() => loadSettings())
  const [notice, setNotice] = useState(null)
  const [isSaving, setIsSaving] = useState(false)

  // Validation
  const errors = useMemo(() => {
    const e = {}
    if (!draft.platformName.trim()) e.platformName = 'Platform name is required'
    if (!draft.contactEmail.trim()) e.contactEmail = 'Contact email is required'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.contactEmail)) e.contactEmail = 'Enter a valid email address'
    if (draft.contactPhone && !/^[\d\s+()-]{7,}$/.test(draft.contactPhone)) e.contactPhone = 'Enter a valid phone number'
    if (draft.defaultDuration < 5 || draft.defaultDuration > 240) e.defaultDuration = 'Duration must be between 5 and 240 minutes'
    return e
  }, [draft])

  const hasErrors = Object.keys(errors).length > 0
  const isDirty = useMemo(() => JSON.stringify(draft) !== JSON.stringify(settings), [draft, settings])

  // Persist notice on save
  const handleSave = async () => {
    if (hasErrors) {
      setNotice({ type: 'error', text: 'Please fix the validation errors before saving.' })
      return
    }
    setIsSaving(true)
    // Small delay to show loading state
    await new Promise(r => setTimeout(r, 300))
    const result = saveSettings(draft)
    setIsSaving(false)
    if (result.success) {
      setSettings(draft)
      setNotice({ type: 'success', text: 'Settings saved to this browser session.' })
    } else {
      setNotice({ type: 'error', text: result.error })
    }
  }

  const handleCancel = () => {
    setDraft(settings)
    setNotice(null)
  }

  const handleChange = (key, value) => {
    setDraft(prev => ({ ...prev, [key]: value }))
    if (notice) setNotice(null)
  }

  return (
    <div className="patient-dashboard admin-dashboard">
      <AdminHeader />
      <div className="patient-dashboard-shell">
        <AdminSidebar activeSection="settings" />
        <main className="patient-dashboard-main">
          <div className="patient-dashboard-heading">
            <div>
              <span className="patient-overline">ADMIN · SYSTEM</span>
              <h1>Settings</h1>
              <p>Configure platform-wide settings and administrator preferences. Changes apply to this browser session only.</p>
            </div>
          </div>

          <div className="doctor-demo-note">
            <span>DEMO</span>
            Settings are saved to this browser session only (sessionStorage). No backend or database is connected. Changes are not shared across devices or sessions and will be lost when this tab is closed.
          </div>

          {notice && (
            <div className={`admin-notice admin-notice--${notice.type}`} role="status">
              <AdminIcon name={notice.type === 'success' ? 'check' : 'alert'} size={16} />
              {notice.text}
              <button type="button" className="admin-notice-dismiss" onClick={() => setNotice(null)} aria-label="Dismiss">
                <AdminIcon name="close" size={14} />
              </button>
            </div>
          )}

          {/* A. General Settings */}
          <SectionCard
            title="General Settings"
            description="Basic platform identification and contact information displayed to patients and doctors."
          >
            <SettingField
              label="Platform Name"
              description="The name shown in the header and public pages."
              error={errors.platformName}
            >
              <SettingInput
                value={draft.platformName}
                onChange={v => handleChange('platformName', v)}
                required
                error={errors.platformName}
              />
            </SettingField>

            <SettingField
              label="Platform Description"
              description="A brief tagline displayed on the homepage and public pages."
            >
              <SettingInput
                value={draft.platformDescription}
                onChange={v => handleChange('platformDescription', v)}
                placeholder="Your trusted healthcare booking platform"
              />
            </SettingField>

            <SettingField
              label="Contact Email"
              description="The support email address shown to patients and doctors."
              error={errors.contactEmail}
            >
              <SettingInput
                type="email"
                value={draft.contactEmail}
                onChange={v => handleChange('contactEmail', v)}
                required
                error={errors.contactEmail}
              />
            </SettingField>

            <SettingField
              label="Contact Phone"
              description="Optional phone number for support inquiries."
              error={errors.contactPhone}
            >
              <SettingInput
                type="tel"
                value={draft.contactPhone}
                onChange={v => handleChange('contactPhone', v)}
                placeholder="+1 (555) 000-0000"
                error={errors.contactPhone}
              />
            </SettingField>
          </SectionCard>

          {/* B. Appointment Settings */}
          <SectionCard
            title="Appointment Settings"
            description="Configure default appointment behavior and available booking types."
          >
            <SettingField
              label="Default Appointment Duration"
              description="The default length (in minutes) used when creating new appointments. Can be adjusted per booking."
              error={errors.defaultDuration}
            >
              <SettingInput
                type="number"
                value={draft.defaultDuration}
                onChange={v => handleChange('defaultDuration', parseInt(v) || 0)}
                min={5}
                max={240}
                required
                error={errors.defaultDuration}
              />
            </SettingField>

            <SettingField
              label="Available Appointment Types"
              description="The visit types patients can choose when booking. At least one must be selected."
            >
              <div className="admin-checkbox-group">
                {defaultSettings.appointmentTypes.map(type => (
                  <label key={type} className="admin-checkbox-label">
                    <input
                      type="checkbox"
                      checked={draft.appointmentTypes.includes(type)}
                      onChange={e => handleChange('appointmentTypes', e.target.checked
                        ? [...draft.appointmentTypes, type]
                        : draft.appointmentTypes.filter(t => t !== type)
                      )}
                    />
                    <span>{type}</span>
                  </label>
                ))}
              </div>
            </SettingField>
          </SectionCard>

          {/* C. Notification Preferences */}
          <SectionCard
            title="Notification Preferences"
            description="Configure which administrative email notifications you receive. These are demo preferences — no email service is connected."
            gridClassName="admin-settings-stack"
          >
            <NotificationPreference
              title="Email Notifications"
              description="Master switch for all administrative email notifications. When disabled, no administrative emails will be sent."
              checked={draft.adminEmailEnabled}
              onChange={v => handleChange('adminEmailEnabled', v)}
            />

            {draft.adminEmailEnabled && (
              <>
                <NotificationPreference
                  title="New Bookings"
                  description="Notify when a new appointment is booked."
                  checked={draft.adminEmailNewBooking}
                  onChange={v => handleChange('adminEmailNewBooking', v)}
                  disabled={!draft.adminEmailEnabled}
                />

                <NotificationPreference
                  title="Cancellations"
                  description="Notify when an appointment is cancelled."
                  checked={draft.adminEmailCancellation}
                  onChange={v => handleChange('adminEmailCancellation', v)}
                  disabled={!draft.adminEmailEnabled}
                />

                <NotificationPreference
                  title="Rescheduled Appointments"
                  description="Notify when an appointment is rescheduled."
                  checked={draft.adminEmailReschedule}
                  onChange={v => handleChange('adminEmailReschedule', v)}
                  disabled={!draft.adminEmailEnabled}
                />

                <NotificationPreference
                  title="Daily Summary"
                  description="Receive a daily summary of appointments each morning."
                  checked={draft.adminEmailDailySummary}
                  onChange={v => handleChange('adminEmailDailySummary', v)}
                  disabled={!draft.adminEmailEnabled}
                />
              </>
            )}

          </SectionCard>

          {/* D. Account & Security Information */}
          <SectionCard
            title="Account & Security"
            description="Your administrator account information. This is a demo account — password changes and security features are not connected to a real authentication system."
          >
            <div className="admin-account-info">
              <div className="admin-account-avatar">
                <span className="patient-avatar admin-avatar">AD</span>
              </div>
              <div className="admin-account-details">
                <SettingField label="Name" description="Your display name in the admin panel.">
                  <SettingInput
                    value={draft.adminName}
                    onChange={v => handleChange('adminName', v)}
                    readOnly
                  />
                </SettingField>
                <SettingField label="Role" description="Your administrative role.">
                  <SettingInput
                    value={draft.adminRole}
                    onChange={v => handleChange('adminRole', v)}
                    readOnly
                  />
                </SettingField>
                <SettingField label="Email" description="The email associated with this admin account.">
                  <SettingInput
                    type="email"
                    value={draft.adminEmailAccount}
                    onChange={v => handleChange('adminEmailAccount', v)}
                    readOnly
                  />
                </SettingField>
              </div>
            </div>
            <p className="admin-security-note">
              <AdminIcon name="alert" size={14} />
              <strong>Demo Notice:</strong> This is a prototype admin account. Password changes, two-factor authentication, and session management are not implemented in this demo. A real deployment would integrate with a secure authentication provider.
            </p>
          </SectionCard>

          {/* Save/Cancel Actions */}
          <div className="admin-settings-actions">
            <button
              type="button"
              className="admin-action-cancel"
              onClick={handleCancel}
              disabled={!isDirty}
            >
              Cancel
            </button>
            <button
              type="button"
              className="admin-action-save"
              onClick={handleSave}
              disabled={hasErrors || !isDirty || isSaving}
            >
              {isSaving ? (
                <>
                  <AdminIcon name="check" size={16} style={{ animation: 'spin 1s linear infinite' }} />
                  Saving...
                </>
              ) : (
                <>
                  <AdminIcon name="check" size={16} />
                  Save Changes
                </>
              )}
            </button>
          </div>

          <div className="page-return-area">
            <a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a>
          </div>
        </main>
      </div>
    </div>
  )
}