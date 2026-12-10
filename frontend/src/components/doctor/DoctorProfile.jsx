import { useCallback, useEffect, useRef, useState } from 'react'
import { removeDoctorProfilePhoto, updateDoctorOrdinaryProfile, uploadDoctorProfilePhoto } from '../../api/doctorProfile.js'
import { ApiRequestError } from '../../api/client.js'
import { Icon } from '../patient/PatientDashboard.jsx'
import { approvalStatusPresentation, directoryStatusLabel } from './doctorWorkspaceModel.js'
import { optimizeProfilePhoto } from '../../utils/imageOptimization.js'
import './DoctorProfilePage.css'

const PHOTO_MAX_BYTES = 5 * 1024 * 1024
const PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function initials(name = '') {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map(part => part[0].toUpperCase()).join('') || 'DR'
}

function isFilled(value) {
  return !(value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0))
}

function hasText(value) {
  return typeof value === 'string' ? value.trim() !== '' : isFilled(value)
}

function ProfileField({ label, value, wide = false }) {
  if (!isFilled(value)) return null
  return <div className={`doctor-profile-page-field${wide ? ' doctor-profile-page-field-wide' : ''}`}>
    <dt>{label}</dt>
    <dd>{Array.isArray(value) ? value.join(', ') : value}</dd>
  </div>
}

// Only ordinary presentation fields are editable here. Qualifications-owned
// fields (title, years of experience, qualifications, education, specialties)
// are managed through the separate Qualifications workflow.
function draftFromData(data) {
  return {
    bio: data.profile.bio ?? '',
    consultationFee: data.profile.consultationFee ?? '',
    practiceLocation: data.profile.practiceLocation ?? '',
    clinicName: data.profile.clinicName ?? '',
    languagesText: Array.isArray(data.profile.languages) ? data.profile.languages.join(', ') : '',
  }
}

function validateDraft(draft) {
  const errors = {}
  if (!draft.bio || !draft.bio.trim()) errors.bio = 'Enter a professional biography.'
  else if (draft.bio.trim().length > 4000) errors.bio = 'Biography is too long.'
  if (draft.consultationFee !== '' && !/^\d{1,7}(?:\.\d{1,2})?$/.test(draft.consultationFee)) {
    errors.consultationFee = 'Enter a valid consultation fee.'
  }
  if (!draft.practiceLocation || !draft.practiceLocation.trim()) errors.practiceLocation = 'Enter a practice location.'
  else if (draft.practiceLocation.trim().length > 200) errors.practiceLocation = 'Practice location is too long.'
  if (draft.clinicName !== '' && draft.clinicName.trim().length > 200) errors.clinicName = 'Clinic name is too long.'

  const languages = draft.languagesText
    .split(',')
    .map(language => language.trim())
    .filter(Boolean)
  const seenLanguages = new Set()
  const uniqueLanguages = []
  for (const language of languages) {
    const key = language.toLowerCase()
    if (seenLanguages.has(key)) continue
    seenLanguages.add(key)
    uniqueLanguages.push(language)
  }
  if (uniqueLanguages.length > 20) errors.languagesText = 'Provide no more than 20 languages.'
  return { errors, languages: uniqueLanguages }
}

function describeSaveError(error) {
  if (error instanceof ApiRequestError) {
    if (error.status === 409) {
      return 'Your profile has been approved by an administrator and can no longer be edited here.'
    }
    if (error.status === 400 && typeof error.message === 'string' && error.message) {
      return error.message
    }
    if (error.status === 429) {
      return 'Too many save attempts. Please wait a moment and try again.'
    }
    if (error.status === 401 || error.status === 403) {
      return 'Your session could not be authorized. Please sign in again and retry.'
    }
  }
  return 'Carepoint could not save your profile. Please try again.'
}

function directoryDescription(approvalStatus, directoryStatus) {
  if (approvalStatus !== 'approved') {
    return approvalStatus === 'rejected'
      ? 'Your profile stays hidden from patients until you correct the feedback and it is approved.'
      : 'Your profile stays hidden from patients until an administrator approves it.'
  }
  if (directoryStatus === 'available') {
    return 'Your profile appears in the Carepoint directory and patients can request appointments.'
  }
  if (directoryStatus === 'on_leave') {
    return 'Your profile stays visible, but patients cannot request appointments while you are on leave.'
  }
  return 'Your profile stays visible, but patients cannot currently request appointments.'
}

function ApprovalFeedback({ text }) {
  // Render Administrator feedback as escaped text and keep the line breaks the
  // reviewer typed. React escapes each line, so the note can never inject HTML.
  return text.split(/\r\n|\r|\n/).map((line, index) => (
    <span key={index}>
      {index > 0 && <br />}
      {line}
    </span>
  ))
}

export default function DoctorProfile({ data, onSave }) {
  const status = approvalStatusPresentation(data.profile.approvalStatus)
  const primarySpecialty = data.specialties.find(specialty => specialty.isPrimary)
  const approvalNotes = typeof data.profile.approvalNotes === 'string' ? data.profile.approvalNotes : ''
  const hasApprovalFeedback = approvalNotes.trim() !== ''
  const languages = Array.isArray(data.profile.languages) ? data.profile.languages.filter(Boolean) : []
  const yearsOfExperience = data.profile.yearsOfExperience
  const directoryTone = {
    available: 'is-available',
    unavailable: 'is-unavailable',
    on_leave: 'is-on-leave',
  }[data.profile.directoryStatus] ?? ''

  const [isEditing, setIsEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [submitError, setSubmitError] = useState(null)
  const [saveNotice, setSaveNotice] = useState(null)
  const [fieldErrors, setFieldErrors] = useState({})
  const [photoUrl, setPhotoUrl] = useState(data.profile.photoUrl ?? null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState(null)
  const [photoError, setPhotoError] = useState(null)
  const [photoNotice, setPhotoNotice] = useState(null)
  const [photoUploading, setPhotoUploading] = useState(false)
  const [photoRemoving, setPhotoRemoving] = useState(false)
  const [photoBroken, setPhotoBroken] = useState(false)
  const [confirmRemovePhoto, setConfirmRemovePhoto] = useState(false)
  const photoInputRef = useRef(null)
  const photoPreviewRef = useRef(null)

  const [draft, setDraft] = useState(() => draftFromData(data))
  const [syncedData, setSyncedData] = useState(data)
  if (syncedData !== data) {
    setSyncedData(data)
    setDraft(draftFromData(data))
    setFieldErrors({})
    setSubmitError(null)
    setPhotoUrl(data.profile.photoUrl ?? null)
    setPhotoBroken(false)
  }

  useEffect(() => () => {
    if (photoPreviewRef.current) URL.revokeObjectURL(photoPreviewRef.current)
  }, [])

  function resetFromBackend() {
    setDraft(draftFromData(data))
    setFieldErrors({})
    setSubmitError(null)
    setSaveNotice(null)
  }

  function startEditing() {
    resetFromBackend()
    setIsEditing(true)
  }

  function handleCancel() {
    resetFromBackend()
    setIsEditing(false)
  }

  function updateField(field, value) {
    setDraft(current => ({ ...current, [field]: value }))
    setFieldErrors(current => {
      const next = { ...current }
      delete next[field]
      return next
    })
    setSubmitError(null)
    setSaveNotice(null)
  }

  function describePhotoError(error) {
    if (error instanceof ApiRequestError) {
      if (error.status === 413) return 'The selected image is too large. The maximum upload size is 5 MB.'
      if (error.status === 429) return 'Too many photo changes. Please wait a moment and try again.'
      if (error.status === 401 || error.status === 403) return 'Your session could not be authorized. Please sign in again and retry.'
      if (typeof error.message === 'string' && error.message) return error.message
    }
    return 'Carepoint could not update your profile photo. Please try again.'
  }

  function clearPhotoPreview() {
    if (photoPreviewRef.current) {
      URL.revokeObjectURL(photoPreviewRef.current)
      photoPreviewRef.current = null
    }
    setPhotoPreviewUrl(null)
  }

  function pickPhoto() {
    photoInputRef.current?.click()
  }

  async function handlePhotoSelection(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!PHOTO_TYPES.has(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
      setPhotoError('Choose a JPG, JPEG, PNG, or WebP image.')
      setPhotoNotice(null)
      return
    }
    if (file.size > PHOTO_MAX_BYTES) {
      setPhotoError('The selected image is too large. The maximum upload size is 5 MB.')
      setPhotoNotice(null)
      return
    }

    setPhotoError(null)
    setPhotoNotice(null)
    setConfirmRemovePhoto(false)
    setPhotoUploading(true)
    clearPhotoPreview()
    const preview = URL.createObjectURL(file)
    photoPreviewRef.current = preview
    setPhotoPreviewUrl(preview)
    setPhotoBroken(false)

    try {
      const uploadFile = await optimizeProfilePhoto(file)
      const result = await uploadDoctorProfilePhoto(uploadFile)
      setPhotoUrl(result?.photoUrl ?? null)
      setPhotoNotice('Your profile photo has been updated.')
      if (onSave) onSave()
    } catch (error) {
      setPhotoError(describePhotoError(error))
    } finally {
      clearPhotoPreview()
      setPhotoUploading(false)
    }
  }

  async function handleRemovePhoto() {
    if (photoRemoving || photoUploading) return
    if (!confirmRemovePhoto) {
      setConfirmRemovePhoto(true)
      setPhotoError(null)
      setPhotoNotice(null)
      return
    }
    setConfirmRemovePhoto(false)
    setPhotoRemoving(true)
    setPhotoError(null)
    setPhotoNotice(null)
    try {
      await removeDoctorProfilePhoto()
      setPhotoUrl(null)
      setPhotoBroken(false)
      setPhotoNotice('Your profile photo has been removed.')
      if (onSave) onSave()
    } catch (error) {
      setPhotoError(describePhotoError(error))
    } finally {
      setPhotoRemoving(false)
    }
  }

  const displayedPhotoUrl = photoPreviewUrl || (!photoBroken ? photoUrl : null)
  const hasSavedPhoto = Boolean(photoUrl)

  const handleSave = useCallback(async (event) => {
    event.preventDefault()
    if (saving) return
    const validation = validateDraft(draft)
    setFieldErrors(validation.errors)
    setSubmitError(null)
    setSaveNotice(null)
    if (Object.keys(validation.errors).length) return

    const payload = {
      bio: draft.bio.trim(),
      consultationFee: draft.consultationFee.trim() || null,
      practiceLocation: draft.practiceLocation.trim(),
      clinicName: draft.clinicName.trim() || null,
      languages: validation.languages,
    }

    setSaving(true)
    try {
      await updateDoctorOrdinaryProfile(payload)
      setSaveNotice('Your profile has been saved.')
      setFieldErrors({})
      setIsEditing(false)
      if (onSave) onSave()
    } catch (error) {
      setSubmitError(describeSaveError(error))
    } finally {
      setSaving(false)
    }
  }, [draft, saving, onSave])

  const readOnlyDetails = <>
    <section className="doctor-profile-page-card" aria-labelledby="doctor-qualifications-heading">
      <header className="doctor-profile-page-card-head">
        <span className="doctor-profile-page-card-icon"><Icon name="check" size={18} /></span>
        <div>
          <span className="patient-overline">QUALIFICATIONS</span>
          <h2 id="doctor-qualifications-heading">Professional qualifications</h2>
          <p>Professional title, experience, qualifications, education, and specialties are managed through the Qualifications workflow.</p>
        </div>
      </header>
      <dl className="doctor-profile-page-fields">
        <ProfileField label="Professional title" value={data.profile.title} />
        <ProfileField label="Years of experience" value={yearsOfExperience} />
        <ProfileField label="Qualifications" value={data.profile.qualifications} wide />
        <ProfileField label="Education history" value={data.profile.educationHistory} wide />
      </dl>
      <div className="doctor-profile-page-specialties-display" style={{ marginTop: 'var(--space-sm, 0.75rem)' }}>
        {data.specialties.length
          ? <ul className="doctor-profile-page-specialty-list">
            {data.specialties.map(specialty => <li key={specialty.id} className={specialty.isPrimary ? 'is-primary' : undefined}>
              {specialty.name}
              {specialty.isPrimary && <span className="doctor-profile-page-primary-badge">Primary</span>}
            </li>)}
          </ul>
          : <p className="doctor-profile-page-empty">No specialties are currently assigned to your profile.</p>}
      </div>
      <p style={{ marginTop: 'var(--space-sm, 0.75rem)' }}>
        <a className="patient-primary-action doctor-profile-page-edit" href="/doctor/qualifications">Manage Qualifications</a>
      </p>
    </section>

    <section className="doctor-profile-page-card" aria-labelledby="doctor-practice-heading">
      <header className="doctor-profile-page-card-head">
        <span className="doctor-profile-page-card-icon"><Icon name="pin" size={18} /></span>
        <div>
          <span className="patient-overline">PRACTICE</span>
          <h2 id="doctor-practice-heading">Practice information</h2>
          <p>Where you see patients and how your practice is listed.</p>
        </div>
      </header>
      <dl className="doctor-profile-page-fields">
        <ProfileField label="Biography" value={data.profile.bio} wide />
        <ProfileField label="Consultation fee" value={data.profile.consultationFee} />
        <ProfileField label="Clinic" value={data.profile.clinicName} />
        <ProfileField label="Practice location" value={data.profile.practiceLocation} wide />
      </dl>
    </section>

    <section className="doctor-profile-page-card" aria-labelledby="doctor-languages-heading">
      <header className="doctor-profile-page-card-head">
        <span className="doctor-profile-page-card-icon"><Icon name="heart" size={18} /></span>
        <div>
          <span className="patient-overline">COMMUNICATION</span>
          <h2 id="doctor-languages-heading">Languages</h2>
          <p>The languages you use when caring for patients.</p>
        </div>
      </header>
      {languages.length
        ? <ul className="doctor-profile-page-chips">
          {languages.map((language, index) => <li key={`${language}-${index}`}>{language}</li>)}
        </ul>
        : <p className="doctor-profile-page-empty">No languages have been added to your profile yet.</p>}
    </section>
  </>

  const editForm = <form className="doctor-profile-page-form" onSubmit={handleSave} noValidate>
    {submitError && <div className="doctor-profile-page-alert error" role="alert">
      <span className="doctor-profile-page-alert-icon"><Icon name="close" size={16} /></span>
      <p>{submitError}</p>
    </div>}
    {saveNotice && <div className="doctor-profile-page-alert success" role="status">
      <span className="doctor-profile-page-alert-icon"><Icon name="check" size={16} /></span>
      <p>{saveNotice}</p>
    </div>}

    <section className="doctor-profile-page-card" aria-labelledby="doctor-edit-ordinary-heading">
      <header className="doctor-profile-page-card-head">
        <span className="doctor-profile-page-card-icon"><Icon name="person" size={18} /></span>
        <div>
          <span className="patient-overline">PROFILE</span>
          <h2 id="doctor-edit-ordinary-heading">Ordinary profile information</h2>
          <p>Update your biography, practice details, and languages. Professional title, experience, qualifications, education, and specialties are managed in Qualifications.</p>
        </div>
      </header>
      <div className="doctor-profile-page-fields">
        <div className="doctor-profile-page-field doctor-profile-page-field-wide">
          <label htmlFor="doctor-bio">Biography <span className="doctor-profile-page-required" aria-hidden="true">*</span></label>
          <textarea
            id="doctor-bio"
            className="doctor-profile-page-textarea"
            name="bio"
            rows="5"
            required
            placeholder="Share your approach to care, areas of focus and what patients can expect."
            value={draft.bio}
            aria-invalid={fieldErrors.bio ? 'true' : undefined}
            aria-describedby={fieldErrors.bio ? 'doctor-bio-error' : 'doctor-bio-hint'}
            onChange={event => updateField('bio', event.target.value)}
          />
          <p id="doctor-bio-hint" className="doctor-profile-page-hint">This introduction appears on your public Carepoint profile.</p>
          {fieldErrors.bio && <p id="doctor-bio-error" className="doctor-profile-page-error" role="alert">{fieldErrors.bio}</p>}
        </div>
        <div className="doctor-profile-page-field">
          <label htmlFor="doctor-consultation-fee">Consultation fee</label>
          <input
            id="doctor-consultation-fee"
            className="doctor-profile-page-input"
            name="consultationFee"
            type="text"
            maxLength="10"
            placeholder="e.g. 250"
            value={draft.consultationFee}
            aria-invalid={fieldErrors.consultationFee ? 'true' : undefined}
            aria-describedby={fieldErrors.consultationFee ? 'doctor-consultation-fee-error' : undefined}
            onChange={event => updateField('consultationFee', event.target.value)}
          />
          <p className="doctor-profile-page-hint">Optional. Leave blank if you prefer not to show a fee.</p>
          {fieldErrors.consultationFee && <p id="doctor-consultation-fee-error" className="doctor-profile-page-error" role="alert">{fieldErrors.consultationFee}</p>}
        </div>
        <div className="doctor-profile-page-field">
          <label htmlFor="doctor-clinic-name">Clinic name</label>
          <input
            id="doctor-clinic-name"
            className="doctor-profile-page-input"
            name="clinicName"
            type="text"
            maxLength="200"
            placeholder="e.g. Riverside Medical Centre"
            value={draft.clinicName}
            aria-invalid={fieldErrors.clinicName ? 'true' : undefined}
            aria-describedby={fieldErrors.clinicName ? 'doctor-clinic-name-error' : undefined}
            onChange={event => updateField('clinicName', event.target.value)}
          />
          {fieldErrors.clinicName && <p id="doctor-clinic-name-error" className="doctor-profile-page-error" role="alert">{fieldErrors.clinicName}</p>}
        </div>
        <div className="doctor-profile-page-field doctor-profile-page-field-wide">
          <label htmlFor="doctor-practice-location">Practice location <span className="doctor-profile-page-required" aria-hidden="true">*</span></label>
          <input
            id="doctor-practice-location"
            className="doctor-profile-page-input"
            name="practiceLocation"
            type="text"
            maxLength="200"
            required
            placeholder="e.g. Bole, Addis Ababa"
            value={draft.practiceLocation}
            aria-invalid={fieldErrors.practiceLocation ? 'true' : undefined}
            aria-describedby={fieldErrors.practiceLocation ? 'doctor-practice-location-error' : undefined}
            onChange={event => updateField('practiceLocation', event.target.value)}
          />
          {fieldErrors.practiceLocation && <p id="doctor-practice-location-error" className="doctor-profile-page-error" role="alert">{fieldErrors.practiceLocation}</p>}
        </div>
        <div className="doctor-profile-page-field doctor-profile-page-field-wide">
          <label htmlFor="doctor-languages">Spoken languages</label>
          <input
            id="doctor-languages"
            className="doctor-profile-page-input"
            name="languagesText"
            type="text"
            placeholder="English, Amharic, French"
            value={draft.languagesText}
            aria-invalid={fieldErrors.languagesText ? 'true' : undefined}
            aria-describedby={fieldErrors.languagesText ? 'doctor-languages-error' : 'doctor-languages-hint'}
            onChange={event => updateField('languagesText', event.target.value)}
          />
          <p id="doctor-languages-hint" className="doctor-profile-page-hint">Comma-separated list (for example: English, Amharic, French).</p>
          {fieldErrors.languagesText && <p id="doctor-languages-error" className="doctor-profile-page-error" role="alert">{fieldErrors.languagesText}</p>}
        </div>
      </div>
    </section>

    <p style={{ margin: '0 0 var(--space-md, 1rem)' }}>
      <a href="/doctor/qualifications">Manage professional qualifications, education, and specialties</a>
    </p>

    <div className="doctor-profile-page-actions">
      <p className="doctor-profile-page-actions-note">Only ordinary profile details are saved here. Approval status and qualifications are unchanged.</p>
      <div className="doctor-profile-page-actions-buttons">
        <button type="button" className="doctor-profile-page-cancel" onClick={handleCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="doctor-profile-page-save" disabled={saving}>
          {saving ? <><span className="doctor-profile-page-button-spinner" aria-hidden="true" />Saving…</> : 'Save Changes'}
        </button>
      </div>
    </div>
  </form>

  const checklist = [
    { label: 'Biography', complete: hasText(isEditing ? draft.bio : data.profile.bio) },
    { label: 'Practice details', complete: hasText(isEditing ? draft.practiceLocation : data.profile.practiceLocation) },
    {
      label: 'Languages',
      complete: (isEditing ? draft.languagesText.split(',').map(l => l.trim()).filter(Boolean) : languages).length > 0,
    },
    { label: 'Qualifications managed separately', complete: hasText(data.profile.qualifications) && hasText(data.profile.educationHistory) },
  ]

  return <div className="doctor-profile-page">
    <header className="doctor-profile-page-hero">
      <div className="doctor-profile-page-photo">
        <span className="doctor-profile-page-avatar" aria-hidden="true">
          {displayedPhotoUrl
            ? <img src={displayedPhotoUrl} alt={`${data.user.name} profile photo`} onError={() => { if (!photoPreviewUrl) setPhotoBroken(true) }} />
            : initials(data.user.name)}
        </span>
        <div className="doctor-profile-page-photo-actions">
          <input
            ref={photoInputRef}
            className="doctor-profile-page-photo-input"
            type="file"
            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
            onChange={handlePhotoSelection}
            disabled={photoUploading || photoRemoving}
            aria-label="Select profile photo"
          />
          <button type="button" className="doctor-profile-page-photo-button" onClick={pickPhoto} disabled={photoUploading || photoRemoving}>
            {photoUploading ? <><span className="doctor-profile-page-button-spinner" aria-hidden="true" />Uploading…</> : (hasSavedPhoto ? 'Replace Photo' : 'Upload Photo')}
          </button>
          {hasSavedPhoto && <button type="button" className="doctor-profile-page-photo-remove" onClick={handleRemovePhoto} disabled={photoUploading || photoRemoving}>
            {photoRemoving ? 'Removing…' : confirmRemovePhoto ? 'Confirm Remove' : 'Remove Photo'}
          </button>}
          {confirmRemovePhoto && <button type="button" className="doctor-profile-page-photo-cancel" onClick={() => setConfirmRemovePhoto(false)} disabled={photoUploading || photoRemoving}>Cancel</button>}
        </div>
        <p className="doctor-profile-page-photo-hint">JPG, JPEG, PNG, or WebP. Maximum 5 MB. The image is optimized for display before upload when supported.</p>
        {photoError && <p className="doctor-profile-page-error" role="alert">{photoError}</p>}
        {photoNotice && <p className="doctor-profile-page-photo-success" role="status">{photoNotice}</p>}
      </div>
      <div className="doctor-profile-page-hero-copy">
        <span className="patient-overline">DOCTOR PROFILE</span>
        <h1>Welcome, {data.user.name}</h1>
        <p className="doctor-profile-page-hero-description">Manage your ordinary profile information. Professional qualifications, education, and specialties are managed separately.</p>
        {(primarySpecialty || isFilled(yearsOfExperience)) && <div className="doctor-profile-page-hero-meta">
          {primarySpecialty && <span><Icon name="doctors" size={14} />{primarySpecialty.name}</span>}
          {isFilled(yearsOfExperience) && <span><Icon name="clock" size={14} />{yearsOfExperience} {Number(yearsOfExperience) === 1 ? 'year' : 'years'} of experience</span>}
        </div>}
      </div>
      <div className="doctor-profile-page-hero-actions">
        <span className={`doctor-workspace-status doctor-profile-page-status ${status.className}`} role="status">{status.label}</span>
        {!isEditing ? <button type="button" className="patient-primary-action doctor-profile-page-edit" onClick={startEditing}>Edit Profile</button> : null}
      </div>
    </header>

    {data.profile.approvalStatus === 'pending' && (
      <div className="doctor-profile-page-notice pending" role="status">
        <span className="doctor-profile-page-notice-icon"><Icon name="clock" size={17} /></span>
        <p>Your professional profile is awaiting administrative approval. Ordinary profile changes do not change your approval status.</p>
      </div>
    )}
    {data.profile.approvalStatus === 'rejected' && (
      <div className="doctor-profile-page-notice rejected">
        <span className="doctor-profile-page-notice-icon"><Icon name="close" size={17} /></span>
        <div>
          {hasApprovalFeedback ? (
            <>
              <p>Your professional profile was rejected by an administrator. Manage professional qualifications in the Qualifications workflow.</p>
              <p><strong>Administrator feedback:</strong>{' '}<ApprovalFeedback text={approvalNotes} /></p>
            </>
          ) : (
            <p>Your professional profile is marked as rejected. Manage professional qualifications in the Qualifications workflow.</p>
          )}
        </div>
      </div>
    )}

    <div className="doctor-profile-page-layout">
      <div className="doctor-profile-page-main">
        {isEditing ? editForm : readOnlyDetails}
      </div>

      <aside className="doctor-profile-page-aside">
        <section className="doctor-profile-page-card doctor-profile-page-account" aria-labelledby="doctor-account-heading">
          <header className="doctor-profile-page-card-head">
            <span className="doctor-profile-page-card-icon"><Icon name="person" size={18} /></span>
            <div>
              <span className="patient-overline">ACCOUNT</span>
              <h2 id="doctor-account-heading">Account details</h2>
            </div>
          </header>
          <dl className="doctor-profile-page-account-list">
            <ProfileField label="Full name" value={data.user.name} />
            <ProfileField label="Email address" value={data.user.email} />
            <div className="doctor-profile-page-field">
              <dt>Email verification</dt>
              <dd>
                <span className={`doctor-profile-page-verified${data.user.emailVerified ? 'is-verified' : ''}`}>
                  <Icon name={data.user.emailVerified ? 'check' : 'close'} size={12} />
                  {data.user.emailVerified ? 'Verified' : 'Not verified'}
                </span>
              </dd>
            </div>
          </dl>
        </section>

        <section className="doctor-profile-page-card doctor-profile-page-directory" aria-labelledby="doctor-directory-heading">
          <header className="doctor-profile-page-card-head">
            <span className="doctor-profile-page-card-icon"><Icon name="pin" size={18} /></span>
            <div>
              <span className="patient-overline">DIRECTORY</span>
              <h2 id="doctor-directory-heading">Directory visibility</h2>
            </div>
          </header>
          <p className={`doctor-profile-page-directory-value ${directoryTone}`}>
            <i aria-hidden="true" />
            {directoryStatusLabel(data.profile.directoryStatus)}
          </p>
          <p className="doctor-profile-page-directory-copy">{directoryDescription(data.profile.approvalStatus, data.profile.directoryStatus)}</p>
        </section>

        <section className="doctor-profile-page-card doctor-profile-page-checklist-card" aria-labelledby="doctor-checklist-heading">
          <header className="doctor-profile-page-card-head">
            <span className="doctor-profile-page-card-icon"><Icon name="check" size={18} /></span>
            <div>
              <span className="patient-overline">PROGRESS</span>
              <h2 id="doctor-checklist-heading">Profile checklist</h2>
            </div>
          </header>
          <ul className="doctor-profile-page-checklist">
            {checklist.map(item => <li key={item.label} className={item.complete ? 'is-complete' : undefined}>
              <span className="doctor-profile-page-checklist-icon" aria-hidden="true">
                <Icon name={item.complete ? 'check' : 'plus'} size={11} />
              </span>
              <span>{item.label}</span>
              <span className="doctor-profile-page-checklist-state">{item.complete ? 'Complete' : 'To add'}</span>
            </li>)}
          </ul>
          <p style={{ marginTop: 'var(--space-sm, 0.75rem)' }}><a href="/doctor/qualifications">Open Qualifications</a></p>
        </section>
      </aside>
    </div>
  </div>
}
