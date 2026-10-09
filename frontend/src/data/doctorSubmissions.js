// ---------------------------------------------------------------------------
// Carepoint doctor qualification submissions — shared data source (DEMO)
// ---------------------------------------------------------------------------
// This is the single source of truth for the professional-qualification
// submissions a doctor sends to the admin team for review.
//
// The project is frontend-only: there is no backend, database, secure file
// store, or API. Submissions are therefore held in sessionStorage for the
// current browser session only, and uploaded "documents" are stored as data
// URLs inside that same browser storage. That means documents are NOT
// encrypted, NOT access-controlled, NOT virus-scanned, and are cleared when the
// browser session ends. This is a UI preview, not a secure document system.
//
// Approval here does not verify a real licence. Only an administrator can move
// a submission to reviewed states (reviewDoctorSubmission); the doctor-side
// save function (saveDoctorSubmission) can only ever write DRAFT or SUBMITTED,
// so a doctor cannot approve or reject their own submission.
// ---------------------------------------------------------------------------

export const submissionsStorageKey = 'carepoint-demo-doctor-submissions'

// The signed-in demo doctor. Authentication is not connected to real accounts,
// so the doctor area represents this one sample doctor.
export const demoDoctor = {
  id: 'doctor-self',
  name: 'Dr. Sarah Ahmed',
  specialty: 'Cardiology',
  initials: 'SA',
}

// Explicit workflow states (blueprint sections 12, 24, 52).
export const submissionStatusOrder = ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED', 'APPROVED', 'REJECTED']

export const submissionStatusMeta = {
  DRAFT: { label: 'Draft', note: 'Not submitted yet. Save your progress and submit when ready.' },
  SUBMITTED: { label: 'Submitted', note: 'Sent to the admin team. You cannot edit while it is being reviewed.' },
  UNDER_REVIEW: { label: 'Under review', note: 'An administrator is reviewing your documents.' },
  CHANGES_REQUESTED: { label: 'Changes requested', note: 'The admin asked for corrections. Update your details and resubmit.' },
  APPROVED: { label: 'Approved', note: 'Your professional documents were approved.' },
  REJECTED: { label: 'Rejected', note: 'Your submission was not approved. Review the note and resubmit if appropriate.' },
}

// The supporting documents a doctor can attach. Required slots must be present
// before a submission can be sent for review (drafts can be saved without them).
export const documentSlots = [
  { key: 'degreeCertificate', label: 'Degree certificate', required: true, hint: 'Your medical degree or diploma.' },
  { key: 'professionalLicense', label: 'Professional licence', required: true, hint: 'Current medical licence or registration certificate.' },
  { key: 'experienceLetter', label: 'Experience letter', required: true, hint: 'Proof of your professional experience.' },
  { key: 'additionalEvidence', label: 'Additional evidence', required: false, hint: 'Optional — board certification, postgraduate certificate, etc.' },
]

// Accepted MIME types and the per-file size cap. The cap is deliberately small
// because the whole submission (including file data URLs) is written to
// sessionStorage, which has a limited quota.
export const acceptedDocumentTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
export const acceptedDocumentLabel = 'PDF, JPG, PNG or WEBP'
export const maxDocumentBytes = 1024 * 1024 // 1 MB

export function isAcceptedDocument(file) {
  return Boolean(file) && acceptedDocumentTypes.includes(file.type)
}

// A blank submission for the given doctor. Every field maps to a requirement in
// the task: specialty/qualifications, education, optional postgraduate study,
// licence details, work experience and supporting documents.
export function blankSubmission(doctor = demoDoctor) {
  return {
    id: `SUB-${doctor.id}`,
    doctorId: doctor.id,
    doctorName: doctor.name,
    status: 'DRAFT',
    specialty: doctor.specialty || '',
    qualifications: '',
    summary: '',
    degreeName: '',
    degreeInstitution: '',
    graduationYear: '',
    hasPostgraduate: false,
    postgraduateDegree: '',
    postgraduateInstitution: '',
    postgraduateYear: '',
    licenseNumber: '',
    licenseAuthority: '',
    licenseExpiry: '',
    practiceLocation: '',
    yearsOfExperience: '',
    workExperience: [{ id: 'exp-1', organization: '', role: '', startDate: '', endDate: '', current: false }],
    documents: {},
    adminNote: '',
    reviewHistory: [],
    submittedAt: '',
    updatedAt: '',
  }
}

function isSubmissionRecord(value) {
  return Boolean(value) && typeof value === 'object' && typeof value.doctorId === 'string'
}

export function loadSubmissions() {
  try {
    const raw = window.sessionStorage.getItem(submissionsStorageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isSubmissionRecord)
  } catch {
    return []
  }
}

export function loadSubmissionForDoctor(doctorId) {
  return loadSubmissions().find(submission => submission.doctorId === doctorId) ?? null
}

function writeSubmissions(submissions) {
  window.sessionStorage.setItem(submissionsStorageKey, JSON.stringify(submissions))
}

// Doctor-side save. The status is forced to DRAFT or SUBMITTED; the doctor page
// can never write an administrator decision.
export function saveDoctorSubmission(record, { submit = false } = {}) {
  if (!isSubmissionRecord(record)) throw new Error('Invalid submission record')
  const now = new Date().toISOString()
  const stored = {
    ...record,
    status: submit ? 'SUBMITTED' : 'DRAFT',
    submittedAt: submit ? now : record.submittedAt || '',
    updatedAt: now,
    // A resubmission clears the previous administrator note.
    adminNote: submit ? '' : record.adminNote || '',
  }
  const others = loadSubmissions().filter(submission => submission.doctorId !== record.doctorId)
  writeSubmissions([stored, ...others])
  return stored
}

// Administrator-side review. This is the only path that can set a reviewed
// state. It is not a real security boundary (frontend-only), but it keeps the
// doctor page structurally unable to approve its own submission.
export function reviewDoctorSubmission(doctorId, decision, note = '') {
  const decisionStatus = {
    START_REVIEW: 'UNDER_REVIEW',
    REQUEST_CHANGES: 'CHANGES_REQUESTED',
    APPROVE: 'APPROVED',
    REJECT: 'REJECTED',
  }[decision]
  if (!decisionStatus) throw new Error('Unknown review decision')

  const submissions = loadSubmissions()
  const current = submissions.find(submission => submission.doctorId === doctorId)
  if (!current) throw new Error('Submission not found')

  const now = new Date().toISOString()
  const updated = {
    ...current,
    status: decisionStatus,
    adminNote: note.trim(),
    updatedAt: now,
    reviewedAt: now,
    reviewHistory: [...(current.reviewHistory || []), { status: decisionStatus, note: note.trim(), at: now }],
  }
  writeSubmissions([updated, ...submissions.filter(submission => submission.doctorId !== doctorId)])
  return updated
}

export function isSubmissionApproved(submission) {
  return submission?.status === 'APPROVED'
}

// A submission can be edited (and resubmitted) in these states.
export function submissionIsEditable(status) {
  return ['DRAFT', 'CHANGES_REQUESTED', 'REJECTED'].includes(status)
}

export function formatSubmissionDate(value) {
  if (!value) return 'Not available'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}
