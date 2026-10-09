import { useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import { DoctorHeader, DoctorSidebar } from './DoctorDashboard.jsx'
import {
  acceptedDocumentLabel,
  blankSubmission,
  demoDoctor,
  documentSlots,
  formatSubmissionDate,
  isAcceptedDocument,
  loadSubmissionForDoctor,
  maxDocumentBytes,
  saveDoctorSubmission,
  submissionIsEditable,
  submissionStatusMeta,
  submissionStatusOrder,
} from '../../data/doctorSubmissions.js'
import './DoctorQualifications.css'

// Doctor qualification & document submission (blueprint sections 12, 24, 32, 52).
//
// Frontend-only preview: submissions are saved in sessionStorage for this
// browser session and "documents" are stored as data URLs in that same browser
// storage. Nothing is uploaded to a secure server and no credential is verified
// here. Only an administrator can approve, reject or request changes; this page
// cannot change its own verification status (see src/data/doctorSubmissions.js).

const specialties = ['Cardiology', 'Dermatology', 'Pediatrics', 'Neurology', 'Dentistry', 'General Medicine', 'Orthopedics', 'Psychiatry', 'Gynecology', 'Ophthalmology', 'ENT']

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`
  return `${Math.round(bytes / 1024)} KB`
}

function todayKey() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function isValidDateInput(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T12:00:00`)
  return !Number.isNaN(date.getTime())
}

function isValidYear(value) {
  if (!/^\d{4}$/.test(value)) return false
  const year = Number(value)
  return year >= 1950 && year <= new Date().getFullYear()
}

function validateForm(form) {
  const errors = {}
  if (!form.specialty) errors.specialty = 'Choose your primary specialty.'
  if (!form.qualifications.trim()) errors.qualifications = 'List your professional qualifications.'
  if (!form.degreeName.trim()) errors.degreeName = 'Enter your medical degree.'
  if (!form.degreeInstitution.trim()) errors.degreeInstitution = 'Enter the awarding institution.'
  if (!form.graduationYear.trim()) errors.graduationYear = 'Enter your graduation year.'
  else if (!isValidYear(form.graduationYear)) errors.graduationYear = 'Enter a four-digit year between 1950 and this year.'

  if (form.hasPostgraduate) {
    if (!form.postgraduateDegree.trim()) errors.postgraduateDegree = 'Enter your postgraduate degree, or untick the postgraduate section.'
    if (!form.postgraduateInstitution.trim()) errors.postgraduateInstitution = 'Enter the postgraduate institution.'
    if (!form.postgraduateYear.trim()) errors.postgraduateYear = 'Enter the postgraduate year.'
    else if (!isValidYear(form.postgraduateYear)) errors.postgraduateYear = 'Enter a four-digit year between 1950 and this year.'
  }

  if (!form.licenseNumber.trim()) errors.licenseNumber = 'Enter your medical licence or registration number.'
  if (!form.licenseAuthority.trim()) errors.licenseAuthority = 'Enter the issuing authority.'
  if (!form.licenseExpiry) errors.licenseExpiry = 'Enter the licence expiry date.'
  else if (!isValidDateInput(form.licenseExpiry)) errors.licenseExpiry = 'Enter a valid date.'
  else if (form.licenseExpiry < todayKey()) errors.licenseExpiry = 'The expiry date must be in the future.'
  if (!form.practiceLocation.trim()) errors.practiceLocation = 'Enter your primary practice location.'
  if (!form.yearsOfExperience.trim()) errors.yearsOfExperience = 'Enter your years of experience.'
  else if (Number(form.yearsOfExperience) < 0 || Number(form.yearsOfExperience) > 70 || Number.isNaN(Number(form.yearsOfExperience))) errors.yearsOfExperience = 'Enter a number between 0 and 70.'

  const workErrors = {}
  form.workExperience.forEach(item => {
    const itemErrors = {}
    if (!item.organization.trim()) itemErrors.organization = 'Enter the hospital or clinic.'
    if (!item.role.trim()) itemErrors.role = 'Enter your role.'
    if (!item.startDate) itemErrors.startDate = 'Enter a start date.'
    else if (!isValidDateInput(item.startDate)) itemErrors.startDate = 'Enter a valid date.'
    else if (item.startDate > todayKey()) itemErrors.startDate = 'The start date cannot be in the future.'
    if (!item.current) {
      if (!item.endDate) itemErrors.endDate = 'Enter an end date, or mark this as your current role.'
      else if (!isValidDateInput(item.endDate)) itemErrors.endDate = 'Enter a valid date.'
      else if (!itemErrors.startDate && item.endDate < item.startDate) itemErrors.endDate = 'The end date must be after the start date.'
    }
    if (Object.keys(itemErrors).length) workErrors[item.id] = itemErrors
  })
  if (Object.keys(workErrors).length) errors.workExperience = workErrors

  const docErrors = {}
  documentSlots.filter(slot => slot.required).forEach(slot => {
    if (!form.documents?.[slot.key]) docErrors[slot.key] = 'Attach this document before submitting for review.'
  })
  if (Object.keys(docErrors).length) errors.documents = docErrors

  return errors
}

function Field({ id, label, value, onChange, error, type = 'text', required = false, placeholder = '', multiline = false, min, max, disabled = false }) {
  return <div className="doctor-profile-field">
    <label htmlFor={id}>{label}{required && <span className="doctor-required-mark" aria-hidden="true"> *</span>}</label>
    {multiline
      ? <textarea id={id} value={value} onChange={onChange} placeholder={placeholder} rows={4} disabled={disabled} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />
      : <input id={id} type={type} value={value} onChange={onChange} placeholder={placeholder} min={min} max={max} disabled={disabled} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />}
    {error && <span className="doctor-profile-error" id={`${id}-error`}>{error}</span>}
  </div>
}

function DocumentField({ slot, file, error, onSelect, onRemove }) {
  const inputId = `doctor-document-${slot.key}`
  return <div className="doctor-document-slot">
    <div className="doctor-document-heading">
      <span className="doctor-profile-label">{slot.label}{slot.required && <span className="doctor-required-mark" aria-hidden="true"> *</span>}</span>
      <small className={slot.required ? 'required' : ''}>{slot.required ? 'Required' : 'Optional'}</small>
    </div>
    <p className="doctor-document-hint">{slot.hint}</p>
    {file ? <div className="doctor-document-file">
      {file.type.startsWith('image/') ? <img src={file.dataUrl} alt="" className="doctor-document-thumb" /> : <span className="doctor-document-type">{file.type === 'application/pdf' ? 'PDF' : 'FILE'}</span>}
      <span className="doctor-document-meta"><b>{file.name}</b><small>{formatBytes(file.size)}</small></span>
      <button type="button" className="doctor-document-remove" onClick={onRemove}>Remove</button>
    </div> : <>
      <label className="doctor-document-choose" htmlFor={inputId}>Choose file</label>
      <input id={inputId} type="file" className="visually-hidden" accept=".pdf,image/jpeg,image/png,image/webp" onChange={onSelect} />
    </>}
    <p className="doctor-document-caption">{acceptedDocumentLabel} · up to {formatBytes(maxDocumentBytes)}</p>
    {error && <span className="doctor-profile-error" role="alert">{error}</span>}
  </div>
}

function SummaryRow({ label, value }) {
  return <div className="doctor-profile-field"><span className="doctor-profile-label">{label}</span><p className="doctor-profile-value">{value || 'Not provided'}</p></div>
}

export default function DoctorQualifications() {
  const [saved, setSaved] = useState(() => loadSubmissionForDoctor(demoDoctor.id))
  const [form, setForm] = useState(() => {
    const existing = loadSubmissionForDoctor(demoDoctor.id)
    return existing ? { ...blankSubmission(), ...existing } : blankSubmission()
  })
  const [errors, setErrors] = useState({})
  const [saving, setSaving] = useState('')
  const [notice, setNotice] = useState(null)

  const activeStatus = saved?.status ?? 'DRAFT'
  const editing = submissionIsEditable(activeStatus)
  const statusClass = activeStatus.toLowerCase().replace('_', '-')

  const updateField = (name, value) => {
    setForm(current => ({ ...current, [name]: value }))
    setErrors(current => (current[name] ? { ...current, [name]: undefined } : current))
  }
  const updateExperience = (id, name, value) => {
    setForm(current => ({ ...current, workExperience: current.workExperience.map(item => (item.id === id ? { ...item, [name]: value } : item)) }))
  }
  const addExperience = () => setForm(current => ({ ...current, workExperience: [...current.workExperience, { id: `exp-${Date.now()}`, organization: '', role: '', startDate: '', endDate: '', current: false }] }))
  const removeExperience = id => setForm(current => (current.workExperience.length > 1 ? { ...current, workExperience: current.workExperience.filter(item => item.id !== id) } : current))

  const selectDocument = key => event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!isAcceptedDocument(file)) {
      setErrors(current => ({ ...current, documents: { ...current.documents, [key]: `Upload a ${acceptedDocumentLabel} file.` } }))
      return
    }
    if (file.size > maxDocumentBytes) {
      setErrors(current => ({ ...current, documents: { ...current.documents, [key]: `Choose a file smaller than ${formatBytes(maxDocumentBytes)}.` } }))
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      setForm(current => ({ ...current, documents: { ...current.documents, [key]: { name: file.name, type: file.type, size: file.size, dataUrl: String(reader.result) } } }))
      setErrors(current => ({ ...current, documents: { ...current.documents, [key]: undefined } }))
    }
    reader.onerror = () => setErrors(current => ({ ...current, documents: { ...current.documents, [key]: 'This file could not be read. Try another file.' } }))
    reader.readAsDataURL(file)
  }
  const removeDocument = key => setForm(current => {
    const documents = { ...current.documents }
    delete documents[key]
    return { ...current, documents }
  })

  const handleAction = submit => {
    setNotice(null)
    if (submit) {
      const validation = validateForm(form)
      setErrors(validation)
      if (Object.keys(validation).length) {
        setNotice({ type: 'error', text: 'Please fix the highlighted fields before submitting for review.' })
        return
      }
    } else {
      setErrors({})
    }
    setSaving(submit ? 'submit' : 'draft')
    window.setTimeout(() => {
      try {
        const stored = saveDoctorSubmission(form, { submit })
        setSaved(stored)
        setForm({ ...blankSubmission(), ...stored })
        setNotice({ type: 'success', text: submit ? 'Your qualification documents were submitted for administrator review.' : 'Your draft was saved in this browser session.' })
      } catch {
        setNotice({ type: 'error', text: 'This submission could not be saved. Browser storage may be full — remove a document and try again.' })
      } finally {
        setSaving('')
      }
    }, 350)
  }

  const submitLabel = saved && ['CHANGES_REQUESTED', 'REJECTED'].includes(saved.status) ? 'Resubmit for review' : 'Submit for review'

  return <div className="patient-dashboard doctor-dashboard doctor-qualifications-page">
    <DoctorHeader unreadCount={0} />
    <div className="patient-dashboard-shell">
      <DoctorSidebar activePage="qualifications" />
      <main className="patient-dashboard-main doctor-dashboard-main doctor-profile-main">
        <a href="/doctor/dashboard" className="doctor-profile-back"><Icon name="arrow" size={15} />Back to Dashboard</a>

        <section className={`doctor-qualifications-banner ${statusClass}`}>
          <span className="doctor-qualifications-badge">{submissionStatusMeta[activeStatus].label}</span>
          <div className="doctor-qualifications-banner-copy">
            <span className="patient-overline">QUALIFICATION SUBMISSION</span>
            <h1>Professional credentials</h1>
            <p>{submissionStatusMeta[activeStatus].note}</p>
            {saved?.updatedAt && <small>Last updated {formatSubmissionDate(saved.updatedAt)}{saved.submittedAt ? ` · Submitted ${formatSubmissionDate(saved.submittedAt)}` : ''}</small>}
          </div>
        </section>

        <div className="doctor-status-track" aria-label="Submission workflow states">
          {submissionStatusOrder.map(status => <span key={status} className={`doctor-status-chip${status === activeStatus ? ' current' : ''}`}>{submissionStatusMeta[status].label}</span>)}
        </div>

        <p className="doctor-profile-demo-note">Demonstration only. Your submission is stored in this browser session and is not uploaded to a secure server; no credential is verified by this page.</p>

        {notice && <p className={`doctor-qualifications-notice ${notice.type}`} role={notice.type === 'error' ? 'alert' : 'status'}>{notice.text}</p>}

        {saved?.adminNote && ['CHANGES_REQUESTED', 'REJECTED', 'APPROVED'].includes(saved.status) && <div className={`doctor-qualifications-note ${statusClass}`}>
          <b>Administrator note</b>
          <p>{saved.adminNote || 'No note was provided.'}</p>
        </div>}

        {activeStatus === 'APPROVED' && <div className="doctor-qualifications-eligible">
          <Icon name="check" size={16} />
          <span>Your documents are approved. You appear as a verified doctor and can be booked while your availability is set to Available.</span>
        </div>}

        {editing ? <form onSubmit={event => { event.preventDefault(); handleAction(true) }} noValidate>
          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">YOUR PRACTICE</span><h2>Specialty &amp; qualifications</h2><p>Tell the admin team what you practise and what you have achieved.</p></div></div>
            <div className="doctor-profile-fields">
              <div className="doctor-profile-field">
                <SelectDropdown label="Primary specialty" value={form.specialty} options={specialties} onChange={value => updateField('specialty', value)} error={errors.specialty} required searchable />
              </div>
              <Field id="qualification-summary" label="Professional qualifications" value={form.qualifications} onChange={event => updateField('qualifications', event.target.value)} error={errors.qualifications} required placeholder="e.g. MD, Board certification" />
            </div>
            <div className="doctor-profile-fields doctor-qualifications-single">
              <Field id="qualification-bio" label="Professional summary" value={form.summary} onChange={event => updateField('summary', event.target.value)} multiline placeholder="A short summary of your experience and approach to care." />
            </div>
          </section>

          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">EDUCATION</span><h2>Degrees &amp; training</h2><p>Your primary medical degree is required. Postgraduate study is optional.</p></div></div>
            <div className="doctor-profile-fields">
              <Field id="degree-name" label="Medical degree" value={form.degreeName} onChange={event => updateField('degreeName', event.target.value)} error={errors.degreeName} required placeholder="e.g. Doctor of Medicine (MD)" />
              <Field id="degree-institution" label="Institution" value={form.degreeInstitution} onChange={event => updateField('degreeInstitution', event.target.value)} error={errors.degreeInstitution} required placeholder="e.g. Addis Ababa University" />
              <Field id="graduation-year" label="Graduation year" type="number" min="1950" max={new Date().getFullYear()} value={form.graduationYear} onChange={event => updateField('graduationYear', event.target.value)} error={errors.graduationYear} required placeholder="e.g. 2016" />
            </div>
            <label className="doctor-postgraduate-toggle">
              <input type="checkbox" checked={form.hasPostgraduate} onChange={event => updateField('hasPostgraduate', event.target.checked)} />
              <span>I have completed postgraduate study or a PhD</span>
            </label>
            {form.hasPostgraduate && <div className="doctor-profile-fields doctor-postgraduate-fields">
              <Field id="postgraduate-degree" label="Postgraduate degree" value={form.postgraduateDegree} onChange={event => updateField('postgraduateDegree', event.target.value)} error={errors.postgraduateDegree} required placeholder="e.g. MSc, PhD, Fellowship" />
              <Field id="postgraduate-institution" label="Institution" value={form.postgraduateInstitution} onChange={event => updateField('postgraduateInstitution', event.target.value)} error={errors.postgraduateInstitution} required placeholder="Awarding institution" />
              <Field id="postgraduate-year" label="Completion year" type="number" min="1950" max={new Date().getFullYear()} value={form.postgraduateYear} onChange={event => updateField('postgraduateYear', event.target.value)} error={errors.postgraduateYear} required placeholder="e.g. 2020" />
            </div>}
          </section>

          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">LICENCE</span><h2>Registration details</h2><p>Your medical licence or registration, where applicable.</p></div></div>
            <div className="doctor-profile-fields">
              <Field id="license-number" label="Licence / registration number" value={form.licenseNumber} onChange={event => updateField('licenseNumber', event.target.value)} error={errors.licenseNumber} required placeholder="e.g. ET-MD-20418" />
              <Field id="license-authority" label="Issuing authority" value={form.licenseAuthority} onChange={event => updateField('licenseAuthority', event.target.value)} error={errors.licenseAuthority} required placeholder="e.g. Ethiopian Medical Board" />
              <Field id="license-expiry" label="Licence expiry date" type="date" value={form.licenseExpiry} onChange={event => updateField('licenseExpiry', event.target.value)} error={errors.licenseExpiry} required />
              <Field id="practice-location" label="Primary practice location" value={form.practiceLocation} onChange={event => updateField('practiceLocation', event.target.value)} error={errors.practiceLocation} required placeholder="e.g. Wolayita Sodo, Sodo Town" />
              <Field id="years-experience" label="Years of experience" type="number" min="0" max="70" value={form.yearsOfExperience} onChange={event => updateField('yearsOfExperience', event.target.value)} error={errors.yearsOfExperience} required placeholder="e.g. 8" />
            </div>
          </section>

          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">CAREER</span><h2>Work experience</h2><p>Add each hospital or clinic where you have worked.</p></div><button type="button" className="doctor-add-experience" onClick={addExperience}><Icon name="plus" size={15} />Add experience</button></div>
            <div className="doctor-experience-list">
              {form.workExperience.map((item, index) => {
                const itemErrors = errors.workExperience?.[item.id] ?? {}
                return <div className="doctor-experience-row" key={item.id}>
                  <div className="doctor-experience-row-heading"><b>Experience {index + 1}</b>{form.workExperience.length > 1 && <button type="button" className="doctor-document-remove" onClick={() => removeExperience(item.id)}>Remove</button>}</div>
                  <div className="doctor-profile-fields">
                    <Field id={`experience-organization-${item.id}`} label="Hospital / clinic" value={item.organization} onChange={event => updateExperience(item.id, 'organization', event.target.value)} error={itemErrors.organization} required placeholder="e.g. Sodo General Hospital" />
                    <Field id={`experience-role-${item.id}`} label="Role" value={item.role} onChange={event => updateExperience(item.id, 'role', event.target.value)} error={itemErrors.role} required placeholder="e.g. Consultant Cardiologist" />
                    <Field id={`experience-start-${item.id}`} label="Start date" type="date" value={item.startDate} onChange={event => updateExperience(item.id, 'startDate', event.target.value)} error={itemErrors.startDate} required />
                    <Field id={`experience-end-${item.id}`} label="End date" type="date" value={item.current ? '' : item.endDate} onChange={event => updateExperience(item.id, 'endDate', event.target.value)} error={itemErrors.endDate} required disabled={item.current} />
                  </div>
                  <label className="doctor-experience-current"><input type="checkbox" checked={item.current} onChange={event => { updateExperience(item.id, 'current', event.target.checked); if (event.target.checked) updateExperience(item.id, 'endDate', '') }} />I currently work here</label>
                </div>
              })}
            </div>
          </section>

          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">SUPPORTING DOCUMENTS</span><h2>Upload evidence</h2><p>Attach clear scans or photos. Required documents must be present before you submit.</p></div></div>
            <div className="doctor-document-grid">
              {documentSlots.map(slot => <DocumentField key={slot.key} slot={slot} file={form.documents?.[slot.key]} error={errors.documents?.[slot.key]} onSelect={selectDocument(slot.key)} onRemove={() => removeDocument(slot.key)} />)}
            </div>
          </section>

          <div className="doctor-profile-actions">
            <button type="button" className="patient-profile-cancel" onClick={() => handleAction(false)} disabled={Boolean(saving)}>{saving === 'draft' ? 'Saving…' : 'Save draft'}</button>
            <button type="submit" className="patient-primary-action" disabled={Boolean(saving)}>{saving === 'submit' ? 'Submitting…' : submitLabel}</button>
          </div>
        </form> : <div className="doctor-qualifications-summary">
          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">YOUR PRACTICE</span><h2>Specialty &amp; qualifications</h2></div></div>
            <div className="doctor-profile-fields">
              <SummaryRow label="Primary specialty" value={form.specialty} />
              <SummaryRow label="Professional qualifications" value={form.qualifications} />
            </div>
            {form.summary && <div className="doctor-profile-fields doctor-qualifications-single"><SummaryRow label="Professional summary" value={form.summary} /></div>}
          </section>
          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">EDUCATION</span><h2>Degrees &amp; training</h2></div></div>
            <div className="doctor-profile-fields">
              <SummaryRow label="Medical degree" value={form.degreeName} />
              <SummaryRow label="Institution" value={form.degreeInstitution} />
              <SummaryRow label="Graduation year" value={form.graduationYear} />
              {form.hasPostgraduate && <SummaryRow label="Postgraduate degree" value={form.postgraduateDegree} />}
              {form.hasPostgraduate && <SummaryRow label="Postgraduate institution" value={form.postgraduateInstitution} />}
              {form.hasPostgraduate && <SummaryRow label="Postgraduate year" value={form.postgraduateYear} />}
            </div>
          </section>
          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">LICENCE</span><h2>Registration details</h2></div></div>
            <div className="doctor-profile-fields">
              <SummaryRow label="Licence / registration number" value={form.licenseNumber} />
              <SummaryRow label="Issuing authority" value={form.licenseAuthority} />
              <SummaryRow label="Licence expiry date" value={form.licenseExpiry} />
              <SummaryRow label="Primary practice location" value={form.practiceLocation} />
              <SummaryRow label="Years of experience" value={form.yearsOfExperience} />
            </div>
          </section>
          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">CAREER</span><h2>Work experience</h2></div></div>
            <div className="doctor-experience-list">
              {form.workExperience.map(item => <div className="doctor-experience-row" key={item.id}>
                <div className="doctor-experience-row-heading"><b>{item.organization || 'Hospital / clinic'}</b></div>
                <div className="doctor-profile-fields">
                  <SummaryRow label="Role" value={item.role} />
                  <SummaryRow label="Employment dates" value={`${item.startDate || '—'} to ${item.current ? 'Present' : item.endDate || '—'}`} />
                </div>
              </div>)}
            </div>
          </section>
          <section className="doctor-profile-panel">
            <div className="doctor-profile-section-heading"><div><span className="patient-overline">SUPPORTING DOCUMENTS</span><h2>Uploaded evidence</h2></div></div>
            <div className="doctor-document-grid">
              {documentSlots.map(slot => {
                const file = form.documents?.[slot.key]
                return <div className="doctor-document-slot" key={slot.key}>
                  <div className="doctor-document-heading"><span className="doctor-profile-label">{slot.label}</span></div>
                  {file ? <a className="doctor-document-link" href={file.dataUrl} target="_blank" rel="noreferrer"><Icon name="check" size={14} />{file.name}<small>{formatBytes(file.size)}</small></a> : <p className="doctor-document-hint">{slot.required ? 'Not attached' : 'Not provided'}</p>}
                </div>
              })}
            </div>
          </section>
          <div className="doctor-qualifications-locked" role="status">This submission is with the administrator for review and cannot be edited right now.</div>
        </div>}
      </main>
    </div>
  </div>
}
