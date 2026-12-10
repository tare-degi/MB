// ---------------------------------------------------------------------------
// Carepoint doctor directory — shared data source (DEMO)
// ---------------------------------------------------------------------------
// This is the demo doctor data source used by the public directory fallback,
// the home page, the patient dashboard, and the admin doctor list. Keeping one
// demo list avoids a disconnected admin copy that drifts from the site. The
// read-only public API is a separate source (src/api/doctors.js +
// src/data/doctorMapper.js) and is never merged with these demo records.
//
// The demo directory is browser-local: the registration form does not create
// accounts, and doctors added by an admin are held in sessionStorage for the
// current browser session only. Nothing is sent to a server, no login account
// is created, and no credential is verified just because a record was added.
//
// Doctors can also submit professional documents for review
// (src/data/doctorSubmissions.js). A submission that is not APPROVED keeps the
// doctor out of the bookable directory, so the directory and the booking flow
// share one bookability rule (isDoctorBookable) rather than a hidden button.
//
// Account status is separate from credential verification: an administrator can
// deactivate or reactivate a doctor (src/data/doctorAccountStatus.js) without
// touching their qualification state, and a deactivated account is never
// bookable even while availability is AVAILABLE.
// ---------------------------------------------------------------------------

import { demoDoctor, isSubmissionApproved, loadSubmissions } from './doctorSubmissions.js'
import { loadAccountStatusOverrides } from './doctorAccountStatus.js'
import { loadDoctorAvailability } from '../components/doctor/doctorDemoState.js'

const addedDoctorsStorageKey = 'carepoint-demo-added-doctors'

export const availabilityOptions = ['Available', 'Unavailable', 'On Leave', 'Inactive']

// The seven sample doctors that make up the base directory. `verification`
// records whether the doctor's credentials are treated as verified; these base
// records are marked VERIFIED as existing directory professionals. Admin-added
// doctors are created with verification PENDING (see addDirectoryDoctor).
export const baseDirectoryDoctors = [
  { id: '1', name: 'Dr. Olivia Bennett', specialty: 'Cardiology', experience: 12, rating: '4.98', reviewCount: 126, location: 'Wolayita Sodo, Sodo Town', availability: 'Available', status: 'AVAILABLE', verification: 'VERIFIED', image: 'https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=800&q=85', color: 'coral' },
  { id: '2', name: 'Dr. James Wilson', specialty: 'Dermatology', experience: 9, rating: '4.96', reviewCount: 94, location: 'Wolayita Sodo, Arada', availability: 'Available', status: 'AVAILABLE', verification: 'VERIFIED', image: 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?auto=format&fit=crop&w=800&q=85', color: 'blue' },
  { id: '3', name: 'Dr. Aisha Patel', specialty: 'Pediatrics', experience: 15, rating: '4.99', reviewCount: 183, location: 'Wolayita Sodo, Kebele 03', availability: 'On Leave', status: 'ON_LEAVE', verification: 'VERIFIED', image: 'https://images.unsplash.com/photo-1594824476967-48c8b964273f?auto=format&fit=crop&w=800&q=85', color: 'peach' },
  { id: '4', name: 'Dr. Daniel Kim', specialty: 'Neurology', experience: 11, rating: '4.91', reviewCount: 72, location: 'Wolayita Sodo, Sodo Zuria', availability: 'Unavailable', status: 'UNAVAILABLE', verification: 'VERIFIED', image: 'https://images.unsplash.com/photo-1622253692010-333f2da6031d?auto=format&fit=crop&w=800&q=85', color: 'mint' },
  { id: '5', name: 'Dr. Sara Ahmed', specialty: 'Dentistry', experience: 8, rating: '4.95', reviewCount: 108, location: 'Wolayita Sodo, Merkato', availability: 'Available', status: 'AVAILABLE', verification: 'VERIFIED', image: 'https://images.unsplash.com/photo-1591604021695-0c9a1c9f21bb?auto=format&fit=crop&w=800&q=85', color: 'lavender' },
  { id: '6', name: 'Dr. Michael Chen', specialty: 'General Medicine', experience: 14, rating: '4.97', reviewCount: 151, location: 'Wolayita Sodo, Kebele 01', availability: 'Inactive', status: 'INACTIVE', verification: 'VERIFIED', image: 'https://images.unsplash.com/photo-1612349317150-e413f6a5b16d?auto=format&fit=crop&w=800&q=85', color: 'yellow' },
  { id: '7', name: 'Dr. Hana Tesfaye', specialty: 'Orthopedics', experience: 10, rating: '4.93', reviewCount: 89, location: 'Wolayita Sodo, Mehal Ketema', availability: 'Available', status: 'AVAILABLE', verification: 'VERIFIED', image: 'https://images.unsplash.com/photo-1559839734-2b71ea197ec2?auto=format&fit=crop&w=800&q=85', color: 'coral' },
]

function isDoctorRecord(value) {
  return Boolean(value) && typeof value === 'object' && typeof value.id === 'string' && typeof value.name === 'string'
}

// Admin-added doctors kept in sessionStorage for this browser session.
export function loadAddedDoctors() {
  try {
    const raw = window.sessionStorage.getItem(addedDoctorsStorageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isDoctorRecord)
  } catch {
    return []
  }
}

// Map the doctor's own availability selection onto a directory status so an
// approved doctor is only bookable while their account is active. This fails
// closed: only an explicit 'Available' can ever produce AVAILABLE, so unknown,
// invalid, missing, or inactive values can never accidentally become bookable.
function availabilityToStatus(availability) {
  if (availability === 'On Leave') return { status: 'ON_LEAVE', availability: 'On Leave' }
  if (availability === 'Unavailable') return { status: 'UNAVAILABLE', availability: 'Unavailable' }
  if (availability === 'Inactive' || availability === 'INACTIVE') return { status: 'INACTIVE', availability: 'Inactive' }
  if (availability === 'Available') return { status: 'AVAILABLE', availability: 'Available' }
  return { status: 'UNAVAILABLE', availability: 'Unavailable' }
}

// Build a public directory record from a doctor-submitted qualification record.
// Until the admin approves the documents it is PENDING and Unavailable, so it is
// never bookable. Once approved it follows the doctor's account availability.
export function directoryDoctorFromSubmission(submission) {
  const approved = isSubmissionApproved(submission)
  const account = availabilityToStatus(loadDoctorAvailability())
  const experience = workExperienceSpans(submission.workExperience)
  return {
    id: submission.doctorId,
    name: submission.doctorName || demoDoctor.name,
    specialty: submission.specialty,
    experience,
    rating: null,
    reviewCount: 0,
    location: submission.practiceLocation?.trim() || 'Wolayita Sodo, Sodo Town',
    clinic: submission.workExperience?.find(item => item.organization)?.organization || '',
    availability: approved ? account.availability : 'Unavailable',
    status: approved ? account.status : 'PENDING',
    verification: approved ? 'VERIFIED' : 'PENDING',
    image: submission.photo || '',
    color: 'blue',
    qualifications: submission.qualifications || '',
    consultationFee: submission.consultationFee || '',
    bio: submission.summary || '',
    submittedByDoctor: true,
    submissionStatus: submission.status,
  }
}

function workExperienceSpans(workExperience = []) {
  const earliest = workExperience
    .map(item => item.startDate)
    .filter(Boolean)
    .sort()[0]
  if (!earliest) return 0
  const startYear = Number(earliest.slice(0, 4))
  if (!Number.isFinite(startYear) || startYear <= 0) return 0
  return Math.max(new Date().getFullYear() - startYear, 0)
}

// The full directory: doctor-submitted doctors (not yet listed), admin-added
// doctors (most recent on top) and the base sample directory. Any doctor that
// has a submission has its verification derived from that submission, so a
// pending, rejected or changes-requested submission is never shown as verified.
// Admin account-status overrides are applied last: a deactivated doctor is
// forced to INACTIVE regardless of their own availability, and reactivation
// restores their original record without changing verification.
export function loadDirectoryDoctors() {
  const added = loadAddedDoctors()
  const submissions = loadSubmissions().filter(submission => submission.status && submission.status !== 'DRAFT')
  const submissionByDoctor = new Map(submissions.map(submission => [submission.doctorId, submission]))
  const listed = [...added, ...baseDirectoryDoctors].map(doctor => {
    const submission = submissionByDoctor.get(doctor.id)
    if (!submission) return doctor
    return { ...doctor, verification: isSubmissionApproved(submission) ? 'VERIFIED' : 'PENDING' }
  })
  const knownIds = new Set([...added, ...baseDirectoryDoctors].map(doctor => doctor.id))
  const submitted = submissions
    .filter(submission => !knownIds.has(submission.doctorId))
    .map(directoryDoctorFromSubmission)
  return applyAccountStatusOverrides([...submitted, ...listed])
}

// Add `accountStatus` to every directory record and mask deactivated accounts.
// `accountStatus` is derived from the admin override store first, falling back
// to the doctor's own record. The INACTIVE mask also forces the record's status
// and availability so an active-but-deactivated doctor can never slip through;
// an explicit ACTIVE override restores the account switch without touching the
// doctor's availability, schedule, or (importantly) qualification verification —
// deactivating or reactivating an account must not approve or reject a
// submission (that is the admin review flow's job).
function applyAccountStatusOverrides(doctors) {
  const overrides = loadAccountStatusOverrides()
  return doctors.map(doctor => {
    if (overrides[doctor.id] === 'INACTIVE') {
      return { ...doctor, accountStatus: 'INACTIVE', status: 'INACTIVE', availability: 'Inactive' }
    }
    if (overrides[doctor.id] === 'ACTIVE') {
      return { ...doctor, accountStatus: 'ACTIVE' }
    }
    return { ...doctor, accountStatus: doctor.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE' }
  })
}

// True when the admin has deactivated the doctor's account (or their base
// record is INACTIVE). Used by UI to label account state distinctly from
// credential verification.
export function isDoctorAccountInactive(doctor) {
  return doctor?.accountStatus === 'INACTIVE'
}

// Persist a new doctor to the shared directory. Throws if the browser blocks or
// fills sessionStorage so the caller can report that it was not saved.
export function addDirectoryDoctor(record) {
  if (!isDoctorRecord(record)) throw new Error('Invalid doctor record')
  const next = [record, ...loadAddedDoctors()]
  window.sessionStorage.setItem(addedDoctorsStorageKey, JSON.stringify(next))
  return record
}

// Distinct specialties across the given doctors, used for directory filters so
// newly added doctors are searchable by their specialty.
export function specialtiesOf(doctors = loadDirectoryDoctors()) {
  const names = []
  const seen = new Set()
  for (const doctor of doctors) {
    const specialties = Array.isArray(doctor.specialties) ? doctor.specialties : []
    const candidates = [...specialties, doctor.specialty]
    for (const value of candidates) {
      const name = typeof value === 'string' ? value.trim() : ''
      const key = name.toLocaleLowerCase()
      if (name && !seen.has(key)) {
        seen.add(key)
        names.push(name)
      }
    }
  }
  return names
}

// Records produced by the API mapping helper (src/data/doctorMapper.js) carry
// source: 'api'. They are deliberately kept distinct from the demo directory:
// the public API publishes no verification, ratings, schedule or booking data,
// so API doctors must never inherit demo-only behaviour.
export function isApiDoctor(doctor) {
  return doctor?.source === 'api'
}

// The API does not publish verification. A null verification means "unknown",
// which must not be rendered as verified or as pending.
export function isVerificationUnknown(doctor) {
  return doctor?.verification === null
}

// A doctor whose credentials await admin review must never be shown as verified
// or bookable.
export function isPendingVerification(doctor) {
  return doctor?.verification === 'PENDING'
}

// The single source of truth for booking eligibility, used by BOTH the public
// directory card and the actual appointment-booking flow so the rule cannot be
// bypassed by acting on one view. A doctor must be AVAILABLE, their account must
// not be deactivated, and their credentials must not be pending/awaiting
// review. Account status is checked explicitly (not only via status), so an
// inactive account is never bookable even if availability is AVAILABLE.
export function isDoctorBookable(doctor) {
  if (!doctor) return false
  return doctor.status === 'AVAILABLE' && doctor.accountStatus !== 'INACTIVE' && !isPendingVerification(doctor)
}
