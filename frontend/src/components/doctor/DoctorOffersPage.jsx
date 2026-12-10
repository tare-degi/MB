import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  addDoctorOfferSlots,
  createDoctorOffer,
  fetchDoctorOffer,
  fetchDoctorOffers,
  fetchOfferMessages,
  isOfferExpired,
  MAX_MESSAGE_BODY_LENGTH,
  MAX_SLOTS_PER_REQUEST,
  publishDoctorOffer,
  searchActivePatients,
  sendOfferMessage,
  validateOfferExpiresAt,
  validateOfferMessageBody,
  validateOfferSlots,
  withdrawDoctorOffer,
} from '../../api/doctorOffers.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import './DoctorOffers.css'

const STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'published', label: 'Published' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'expired', label: 'Expired' },
]

function formatTimestamp(iso) {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function formatSlotDate(dateStr) {
  if (!dateStr) return '—'
  const date = new Date(`${String(dateStr).slice(0, 10)}T12:00:00`)
  if (Number.isNaN(date.getTime())) return String(dateStr)
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function formatSlotTime(timeStr) {
  if (!timeStr) return '—'
  const [h, m] = String(timeStr).slice(0, 5).split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return String(timeStr)
  const d = new Date(2000, 0, 1, h, m)
  return new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' }).format(d)
}

function formatPatientName(offer) {
  const first = offer?.patientFirstName ?? ''
  const last = offer?.patientLastName ?? ''
  const full = `${first} ${last}`.trim()
  return full || `Patient #${offer?.patientId ?? '—'}`
}

function effectiveOfferStatus(offer) {
  if (!offer) return 'draft'
  if (isOfferExpired(offer)) return 'expired'
  return offer.status
}

function statusBadgeLabel(status) {
  return {
    draft: 'Draft',
    published: 'Published',
    withdrawn: 'Withdrawn',
    expired: 'Expired',
    available: 'Available',
    booked: 'Booked',
  }[status] ?? status
}

function summarizeSlots(slots = []) {
  const counts = { available: 0, booked: 0, withdrawn: 0 }
  for (const slot of slots) {
    if (slot?.status === 'available') counts.available += 1
    else if (slot?.status === 'booked') counts.booked += 1
    else if (slot?.status === 'withdrawn') counts.withdrawn += 1
  }
  return counts
}

function sortSlotsChronologically(slots = []) {
  return [...slots].sort((a, b) => {
    const ka = `${a.scheduledDate ?? ''}T${a.scheduledTime ?? ''}`
    const kb = `${b.scheduledDate ?? ''}T${b.scheduledTime ?? ''}`
    if (ka < kb) return -1
    if (ka > kb) return 1
    return String(a.id ?? '').localeCompare(String(b.id ?? ''))
  })
}

function CreateOfferModal({ open, onClose, onCreated }) {
  const [searchTerm, setSearchTerm] = useState('')
  const [searchResults, setSearchResults] = useState([])
  const [searchLoading, setSearchLoading] = useState(false)
  const [searchError, setSearchError] = useState('')
  const [selectedPatient, setSelectedPatient] = useState(null)

  const [expiresAtInput, setExpiresAtInput] = useState('')
  const [slots, setSlots] = useState([])
  const [draftDate, setDraftDate] = useState('')
  const [draftTime, setDraftTime] = useState('')
  const [slotError, setSlotError] = useState('')

  const [submitError, setSubmitError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const searchSeqRef = useRef(0)

  useEffect(() => {
    if (!open) return undefined
    const trimmed = searchTerm.trim()
    if (trimmed.length < 2) {
      return undefined
    }
    if (trimmed.length > 100) {
      return undefined
    }

    const seq = ++searchSeqRef.current
    const timer = setTimeout(() => {
      setSearchLoading(true)
      setSearchError('')
      searchActivePatients({ search: trimmed, limit: 20 })
        .then(patients => {
          if (searchSeqRef.current !== seq) return
          setSearchResults(patients)
        })
        .catch(err => {
          if (searchSeqRef.current !== seq) return
          setSearchResults([])
          setSearchError(err?.message || 'Could not search patients.')
        })
        .finally(() => {
          if (searchSeqRef.current === seq) {
            setSearchLoading(false)
          }
        })
    }, 300)

    return () => clearTimeout(timer)
  }, [open, searchTerm])

  useEffect(() => {
    if (!open) return undefined
    const onKeyDown = e => {
      if (e.key === 'Escape' && !submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose, submitting])

  if (!open) return null

  const trimmedSearch = searchTerm.trim()
  const searchHint = trimmedSearch.length === 0
    ? 'Type at least 2 characters to search active registered patients.'
    : trimmedSearch.length === 1
      ? 'Enter at least 2 characters to search.'
      : trimmedSearch.length > 100
        ? 'Search query must not exceed 100 characters.'
        : ''

  function handleAddCandidateSlot() {
    setSlotError('')
    const dateVal = draftDate.trim()
    const timeVal = draftTime.trim().slice(0, 5)
    try {
      const next = [...slots, { scheduledDate: dateVal, scheduledTime: timeVal }]
      const validated = validateOfferSlots(next, { required: true })
      setSlots(validated)
      setDraftTime('')
    } catch (err) {
      setSlotError(err.message)
    }
  }

  function handleUpdateCandidateSlot(index, field, value) {
    setSlotError('')
    setSlots(prev => prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item)))
  }

  function handleRemoveCandidateSlot(index) {
    setSlotError('')
    setSlots(prev => prev.filter((_, idx) => idx !== index))
  }

  async function handleSubmit(event) {
    event.preventDefault()
    if (submitting) return
    setSubmitError('')
    setSlotError('')

    if (!selectedPatient) {
      setSubmitError('Select an active patient for this offer.')
      return
    }

    let normalizedExpiresAt = null
    if (expiresAtInput.trim()) {
      try {
        normalizedExpiresAt = validateOfferExpiresAt(new Date(expiresAtInput).toISOString())
      } catch (err) {
        setSubmitError(err?.message || 'Expiration date and time must be in the future.')
        return
      }
    }

    let slotsToSubmit
    try {
      slotsToSubmit = validateOfferSlots(slots, { required: false })
    } catch (err) {
      setSlotError(err.message)
      return
    }

    setSubmitting(true)
    try {
      const offer = await createDoctorOffer({
        patientId: selectedPatient.id,
        expiresAt: normalizedExpiresAt,
        slots: slotsToSubmit,
      })
      onCreated(offer)
    } catch (err) {
      setSubmitError(err?.message || 'Could not create offer. Please review your details and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="doctor-offer-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="create-offer-title">
      <div className="doctor-offer-dialog-backdrop" onClick={() => !submitting && onClose()} />
      <div className="doctor-offer-dialog-panel">
        <div className="doctor-offer-dialog-header">
          <h2 id="create-offer-title">Create Appointment Offer</h2>
          <button
            type="button"
            className="doctor-offer-dialog-close"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close create offer dialog"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <form className="doctor-offer-form" onSubmit={handleSubmit} noValidate>
          <p className="doctor-offer-form-intro">
            Create a private draft offer for any active registered patient. You can add or review slots before publishing.
          </p>

          {submitError && (
            <div className="doctor-offers-error" role="alert">
              {submitError}
            </div>
          )}

          <div className="doctor-offer-field">
            <label htmlFor="offer-patient-search">Patient</label>
            {selectedPatient ? (
              <div className="doctor-offer-selected-patient">
                <span>
                  <strong>{selectedPatient.firstName} {selectedPatient.lastName}</strong>
                  <small>Active registered patient</small>
                </span>
                <button
                  type="button"
                  className="doctor-offer-secondary-btn"
                  onClick={() => {
                    setSelectedPatient(null)
                    setSubmitError('')
                  }}
                  disabled={submitting}
                >
                  Change
                </button>
              </div>
            ) : (
              <>
                <input
                  id="offer-patient-search"
                  type="search"
                  value={searchTerm}
                  onChange={e => {
                    const val = e.target.value
                    setSearchTerm(val)
                    setSearchError('')
                    if (val.trim().length < 2) {
                      searchSeqRef.current += 1
                      setSearchResults([])
                      setSearchLoading(false)
                    }
                  }}
                  placeholder="Search patient by name (min 2 characters)"
                  maxLength={100}
                  disabled={submitting}
                  autoComplete="off"
                />
                {searchHint && <span className="doctor-offer-hint">{searchHint}</span>}
                {searchLoading && <span className="doctor-offer-hint" role="status">Searching patients…</span>}
                {searchError && <span className="doctor-offer-field-error" role="alert">{searchError}</span>}
                {!searchLoading && !searchError && trimmedSearch.length >= 2 && trimmedSearch.length <= 100 && (
                  searchResults.length === 0 ? (
                    <span className="doctor-offer-hint">No active registered patients matched &ldquo;{trimmedSearch}&rdquo;.</span>
                  ) : (
                    <ul className="doctor-offer-patient-results" role="listbox" aria-label="Matching patients">
                      {searchResults.map(patient => (
                        <li key={patient.id}>
                          <button
                            type="button"
                            className="doctor-offer-patient-option"
                            onClick={() => {
                              setSelectedPatient(patient)
                              setSubmitError('')
                            }}
                          >
                            <span>{patient.firstName} {patient.lastName}</span>
                            <small>Select</small>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                )}
              </>
            )}
          </div>

          <div className="doctor-offer-field">
            <label htmlFor="offer-expires-at">Expiration (optional)</label>
            <input
              id="offer-expires-at"
              type="datetime-local"
              value={expiresAtInput}
              onChange={e => setExpiresAtInput(e.target.value)}
              disabled={submitting}
            />
            <span className="doctor-offer-hint">
              Leave blank for no expiration. If set, it must be in the future.
            </span>
          </div>

          <div className="doctor-offer-field">
            <label>Initial slots (optional, max {MAX_SLOTS_PER_REQUEST})</label>
            <div className="doctor-offer-slot-builder">
              <div className="doctor-offer-slot-inputs">
                <input
                  type="date"
                  aria-label="New slot date"
                  value={draftDate}
                  onChange={e => setDraftDate(e.target.value)}
                  disabled={submitting || slots.length >= MAX_SLOTS_PER_REQUEST}
                />
                <input
                  type="time"
                  aria-label="New slot time"
                  value={draftTime}
                  onChange={e => setDraftTime(e.target.value)}
                  disabled={submitting || slots.length >= MAX_SLOTS_PER_REQUEST}
                />
                <button
                  type="button"
                  className="doctor-offer-secondary-btn"
                  onClick={handleAddCandidateSlot}
                  disabled={submitting || !draftDate || !draftTime || slots.length >= MAX_SLOTS_PER_REQUEST}
                >
                  Add slot
                </button>
              </div>
              {slotError && <span className="doctor-offer-field-error" role="alert">{slotError}</span>}

              {slots.length > 0 && (
                <ul className="doctor-offer-candidate-list" aria-label="Candidate slots">
                  {slots.map((slot, index) => (
                    <li key={`${slot.scheduledDate}-${slot.scheduledTime}-${index}`} className="doctor-offer-candidate-row">
                      <input
                        type="date"
                        aria-label={`Slot ${index + 1} date`}
                        value={slot.scheduledDate}
                        onChange={e => handleUpdateCandidateSlot(index, 'scheduledDate', e.target.value)}
                        disabled={submitting}
                      />
                      <input
                        type="time"
                        aria-label={`Slot ${index + 1} time`}
                        value={slot.scheduledTime}
                        onChange={e => handleUpdateCandidateSlot(index, 'scheduledTime', e.target.value)}
                        disabled={submitting}
                      />
                      <button
                        type="button"
                        className="doctor-offer-remove-btn"
                        onClick={() => handleRemoveCandidateSlot(index)}
                        disabled={submitting}
                        aria-label={`Remove slot ${index + 1}`}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="doctor-offer-dialog-actions">
            <button type="button" className="doctor-offer-secondary-btn" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button type="submit" className="doctor-offer-primary-btn" disabled={submitting}>
              {submitting ? 'Creating draft…' : 'Create draft offer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}

function OfferDetailModal({ offer, onClose, onUpdated, onSuccessMessage }) {
  const [addDate, setAddDate] = useState('')
  const [addTime, setAddTime] = useState('')
  const [pendingSlots, setPendingSlots] = useState([])
  const [slotError, setSlotError] = useState('')
  const [actionError, setActionError] = useState('')
  const [actionLoading, setActionLoading] = useState('')
  const [confirmWithdraw, setConfirmWithdraw] = useState(false)

  const [messages, setMessages] = useState([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [messagesError, setMessagesError] = useState('')
  const [nextCursor, setNextCursor] = useState(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [messageBody, setMessageBody] = useState('')
  const [sendError, setSendError] = useState('')
  const [sendingMessage, setSendingMessage] = useState(false)

  const offerId = offer?.id ?? null
  const isDraft = offer?.status === 'draft'
  const canWithdraw = offer?.status === 'draft' || offer?.status === 'published'
  const expired = isOfferExpired(offer)
  const effectiveStatus = effectiveOfferStatus(offer)
  const sortedSlots = useMemo(() => sortSlotsChronologically(offer?.slots ?? []), [offer?.slots])
  const availableSlotCount = useMemo(
    () => sortedSlots.filter(s => s.status === 'available').length,
    [sortedSlots],
  )

  useEffect(() => {
    if (!offerId || isDraft) return undefined
    let active = true

    Promise.resolve().then(() => {
      if (!active) return
      setMessagesLoading(true)
      setMessagesError('')
      fetchOfferMessages(offerId, { limit: 50 })
        .then(page => {
          if (!active) return
          setMessages(page.messages)
          setNextCursor(page.nextCursor)
          setHasMore(page.hasMore)
        })
        .catch(err => {
          if (!active) return
          setMessagesError(err?.message || 'Could not load conversation messages.')
        })
        .finally(() => {
          if (active) setMessagesLoading(false)
        })
    })

    return () => {
      active = false
    }
  }, [offerId, isDraft])

  useEffect(() => {
    if (!offer) return undefined
    const onKeyDown = e => {
      if (e.key === 'Escape' && !actionLoading && !sendingMessage) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [offer, actionLoading, sendingMessage, onClose])

  if (!offer) return null

  function handleStageSlot() {
    setSlotError('')
    const dateVal = addDate.trim()
    const timeVal = addTime.trim().slice(0, 5)
    try {
      const candidate = [...pendingSlots, { scheduledDate: dateVal, scheduledTime: timeVal }]
      const validated = validateOfferSlots(candidate, { required: true })
      const existingKeys = new Set(
        sortedSlots.map(s => `${String(s.scheduledDate).slice(0, 10)}T${String(s.scheduledTime).slice(0, 5)}`),
      )
      if (existingKeys.has(`${dateVal}T${timeVal}`)) {
        setSlotError(`Slot ${dateVal} ${timeVal} already exists on this offer.`)
        return
      }
      setPendingSlots(validated)
      setAddTime('')
    } catch (err) {
      setSlotError(err.message)
    }
  }

  async function handleSaveAddedSlots() {
    if (actionLoading || pendingSlots.length === 0) return
    setActionError('')
    setSlotError('')
    setActionLoading('slots')
    try {
      const updated = await addDoctorOfferSlots(offer.id, { slots: pendingSlots })
      setPendingSlots([])
      onUpdated(updated)
      onSuccessMessage('Slots added to draft offer.')
    } catch (err) {
      setActionError(err?.message || 'Could not add slots to draft offer.')
    } finally {
      setActionLoading('')
    }
  }

  async function handlePublish() {
    if (actionLoading) return
    setActionError('')
    setActionLoading('publish')
    try {
      const updated = await publishDoctorOffer(offer.id)
      onUpdated(updated)
      onSuccessMessage('Offer published. The patient has been notified.')
    } catch (err) {
      setActionError(err?.message || 'Could not publish offer.')
    } finally {
      setActionLoading('')
    }
  }

  async function handleWithdraw() {
    if (actionLoading) return
    setActionError('')
    setActionLoading('withdraw')
    try {
      const updated = await withdrawDoctorOffer(offer.id)
      setConfirmWithdraw(false)
      onUpdated(updated)
      onSuccessMessage('Offer withdrawn. All available slots were marked withdrawn.')
    } catch (err) {
      setActionError(err?.message || 'Could not withdraw offer.')
    } finally {
      setActionLoading('')
    }
  }

  async function handleLoadMoreMessages() {
    if (!hasMore || !nextCursor || loadingMore) return
    setLoadingMore(true)
    setMessagesError('')
    try {
      const page = await fetchOfferMessages(offer.id, { limit: 50, cursor: nextCursor })
      setMessages(prev => [...prev, ...page.messages])
      setNextCursor(page.nextCursor)
      setHasMore(page.hasMore)
    } catch (err) {
      setMessagesError(err?.message || 'Could not load additional messages.')
    } finally {
      setLoadingMore(false)
    }
  }

  async function handleSendMessage(event) {
    event.preventDefault()
    if (sendingMessage || isDraft) return
    setSendError('')

    let trimmed
    try {
      trimmed = validateOfferMessageBody(messageBody)
    } catch (err) {
      setSendError(err.message)
      return
    }

    setSendingMessage(true)
    try {
      const created = await sendOfferMessage(offer.id, { body: trimmed })
      setMessages(prev => [...prev, created])
      setMessageBody('')
    } catch (err) {
      setSendError(err?.message || 'Could not send message. Your draft message has been preserved.')
    } finally {
      setSendingMessage(false)
    }
  }

  return (
    <div className="doctor-offer-dialog-overlay" role="dialog" aria-modal="true" aria-labelledby="offer-detail-title">
      <div className="doctor-offer-dialog-backdrop" onClick={() => !actionLoading && !sendingMessage && onClose()} />
      <div className="doctor-offer-dialog-panel doctor-offer-detail-panel">
        <div className="doctor-offer-dialog-header">
          <div>
            <h2 id="offer-detail-title">{formatPatientName(offer)}</h2>
            <div className="doctor-offer-detail-badges">
              <span className={`doctor-offer-status-badge ${effectiveStatus}`}>
                {statusBadgeLabel(effectiveStatus)}
              </span>
              {offer.status !== 'expired' && expired && (
                <span className="doctor-offer-expired-note">Expiration time passed</span>
              )}
            </div>
          </div>
          <button
            type="button"
            className="doctor-offer-dialog-close"
            onClick={onClose}
            disabled={Boolean(actionLoading) || sendingMessage}
            aria-label="Close offer details"
          >
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="doctor-offer-detail-body">
          {actionError && (
            <div className="doctor-offers-error" role="alert">
              {actionError}
            </div>
          )}

          <dl className="doctor-offer-meta-grid">
            <div>
              <dt>Created</dt>
              <dd>{formatTimestamp(offer.createdAt)}</dd>
            </div>
            <div>
              <dt>Published</dt>
              <dd>{offer.publishedAt ? formatTimestamp(offer.publishedAt) : 'Not published'}</dd>
            </div>
            <div>
              <dt>Expiration</dt>
              <dd>{offer.expiresAt ? formatTimestamp(offer.expiresAt) : 'No expiration'}</dd>
            </div>
            {offer.withdrawnAt && (
              <div>
                <dt>Withdrawn</dt>
                <dd>{formatTimestamp(offer.withdrawnAt)}</dd>
              </div>
            )}
            {offer.expiredAt && (
              <div>
                <dt>Expired at</dt>
                <dd>{formatTimestamp(offer.expiredAt)}</dd>
              </div>
            )}
          </dl>

          <section className="doctor-offer-section" aria-labelledby="offer-slots-heading">
            <h3 id="offer-slots-heading">Appointment slots ({sortedSlots.length})</h3>
            {sortedSlots.length === 0 ? (
              <p className="doctor-offer-hint">No slots added yet. Add at least one slot before publishing.</p>
            ) : (
              <ul className="doctor-offer-slots-list">
                {sortedSlots.map(slot => (
                  <li key={slot.id} className="doctor-offer-slot-item">
                    <div>
                      <strong>{formatSlotDate(slot.scheduledDate)}</strong>
                      <span>{formatSlotTime(slot.scheduledTime)} · {slot.durationMinutes} min</span>
                    </div>
                    <span className={`doctor-offer-slot-badge ${slot.status}`}>
                      {statusBadgeLabel(slot.status)}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {sortedSlots.some(s => s.status === 'booked') && (
              <p className="doctor-offer-booked-note">
                A slot has been booked. Manage the confirmed appointment in{' '}
                <a href="/doctor/appointments">Doctor Appointments</a>.
              </p>
            )}

            {isDraft && (
              <div className="doctor-offer-add-slots">
                <h4>Add slots to draft</h4>
                <div className="doctor-offer-slot-inputs">
                  <input
                    type="date"
                    aria-label="Additional slot date"
                    value={addDate}
                    onChange={e => setAddDate(e.target.value)}
                    disabled={Boolean(actionLoading)}
                  />
                  <input
                    type="time"
                    aria-label="Additional slot time"
                    value={addTime}
                    onChange={e => setAddTime(e.target.value)}
                    disabled={Boolean(actionLoading)}
                  />
                  <button
                    type="button"
                    className="doctor-offer-secondary-btn"
                    onClick={handleStageSlot}
                    disabled={Boolean(actionLoading) || !addDate || !addTime || pendingSlots.length >= MAX_SLOTS_PER_REQUEST}
                  >
                    Stage slot
                  </button>
                </div>
                {slotError && <span className="doctor-offer-field-error" role="alert">{slotError}</span>}
                {pendingSlots.length > 0 && (
                  <div className="doctor-offer-staged-slots">
                    <ul>
                      {pendingSlots.map((slot, idx) => (
                        <li key={`${slot.scheduledDate}-${slot.scheduledTime}`}>
                          <span>{formatSlotDate(slot.scheduledDate)} at {formatSlotTime(slot.scheduledTime)}</span>
                          <button
                            type="button"
                            className="doctor-offer-remove-btn"
                            onClick={() => setPendingSlots(prev => prev.filter((_, i) => i !== idx))}
                            disabled={Boolean(actionLoading)}
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                    <button
                      type="button"
                      className="doctor-offer-primary-btn"
                      onClick={handleSaveAddedSlots}
                      disabled={Boolean(actionLoading)}
                    >
                      {actionLoading === 'slots' ? 'Saving slots…' : `Save ${pendingSlots.length} slot${pendingSlots.length === 1 ? '' : 's'}`}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {(isDraft || canWithdraw) && (
            <section className="doctor-offer-lifecycle-actions" aria-label="Offer actions">
              {isDraft && (
                <button
                  type="button"
                  className="doctor-offer-primary-btn"
                  onClick={handlePublish}
                  disabled={Boolean(actionLoading) || availableSlotCount < 1 || expired}
                  title={
                    expired
                      ? 'Cannot publish an expired offer.'
                      : availableSlotCount < 1
                        ? 'Add at least one available slot before publishing.'
                        : 'Publish offer and notify patient'
                  }
                >
                  {actionLoading === 'publish' ? 'Publishing…' : 'Publish offer'}
                </button>
              )}

              {canWithdraw && !confirmWithdraw && (
                <button
                  type="button"
                  className="doctor-offer-danger-btn"
                  onClick={() => setConfirmWithdraw(true)}
                  disabled={Boolean(actionLoading)}
                >
                  Withdraw offer
                </button>
              )}

              {canWithdraw && confirmWithdraw && (
                <div className="doctor-offer-withdraw-confirm" role="region" aria-label="Confirm withdrawal">
                  <p>
                    Withdrawing closes this offer and marks all available slots as withdrawn. Existing conversations remain accessible.
                  </p>
                  <div className="doctor-offer-withdraw-buttons">
                    <button
                      type="button"
                      className="doctor-offer-secondary-btn"
                      onClick={() => setConfirmWithdraw(false)}
                      disabled={Boolean(actionLoading)}
                    >
                      Keep offer
                    </button>
                    <button
                      type="button"
                      className="doctor-offer-danger-btn"
                      onClick={handleWithdraw}
                      disabled={Boolean(actionLoading)}
                    >
                      {actionLoading === 'withdraw' ? 'Withdrawing…' : 'Confirm withdraw'}
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          <section className="doctor-offer-section" aria-labelledby="offer-messages-heading">
            <h3 id="offer-messages-heading">Private Conversation</h3>
            {isDraft ? (
              <p className="doctor-offer-hint">
                Private messaging becomes available once this offer is published.
              </p>
            ) : (
              <>
                {messagesError && (
                  <div className="doctor-offers-error" role="alert">
                    {messagesError}
                  </div>
                )}

                {messagesLoading ? (
                  <p className="doctor-offer-hint" role="status">Loading messages…</p>
                ) : messages.length === 0 ? (
                  <p className="doctor-offer-hint">No messages yet. Send a private message to this patient below.</p>
                ) : (
                  <div className="doctor-offer-messages-list" aria-live="polite">
                    {messages.map(msg => (
                      <article
                        key={msg.id}
                        className={`doctor-offer-message ${msg.senderRole === 'doctor' ? 'is-doctor' : 'is-patient'}`}
                      >
                        <header>
                          <strong>{msg.senderRole === 'doctor' ? 'You (Doctor)' : 'Patient'}</strong>
                          <time dateTime={msg.createdAt}>{formatTimestamp(msg.createdAt)}</time>
                        </header>
                        <p>{msg.body}</p>
                      </article>
                    ))}
                    {hasMore && (
                      <button
                        type="button"
                        className="doctor-offer-secondary-btn"
                        onClick={handleLoadMoreMessages}
                        disabled={loadingMore}
                      >
                        {loadingMore ? 'Loading more…' : 'Load more messages'}
                      </button>
                    )}
                  </div>
                )}

                <form className="doctor-offer-message-form" onSubmit={handleSendMessage}>
                  <label htmlFor="offer-message-input">Message</label>
                  <textarea
                    id="offer-message-input"
                    rows={3}
                    maxLength={MAX_MESSAGE_BODY_LENGTH}
                    value={messageBody}
                    onChange={e => setMessageBody(e.target.value)}
                    placeholder="Write a private message about this offer…"
                    disabled={sendingMessage}
                  />
                  <div className="doctor-offer-message-footer">
                    <span className="doctor-offer-hint">
                      {messageBody.trim().length}/{MAX_MESSAGE_BODY_LENGTH}
                    </span>
                    <button
                      type="submit"
                      className="doctor-offer-primary-btn"
                      disabled={sendingMessage || !messageBody.trim()}
                    >
                      {sendingMessage ? 'Sending…' : 'Send message'}
                    </button>
                  </div>
                  {sendError && <span className="doctor-offer-field-error" role="alert">{sendError}</span>}
                </form>
              </>
            )}
          </section>
        </div>
      </div>
    </div>
  )
}

export default function DoctorOffersPage() {
  const { isDoctor } = useAuth()
  const [offers, setOffers] = useState([])
  const [statusFilter, setStatusFilter] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [selectedOffer, setSelectedOffer] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const loadSeqRef = useRef(0)

  const refreshOffers = useCallback((filterValue = statusFilter) => {
    if (!isDoctor) return
    const seq = ++loadSeqRef.current
    setLoading(true)
    setError('')
    fetchDoctorOffers({ status: filterValue || null })
      .then(list => {
        if (loadSeqRef.current !== seq) return
        setOffers(list)
      })
      .catch(err => {
        if (loadSeqRef.current !== seq) return
        setError(err?.message || 'Could not load appointment offers.')
      })
      .finally(() => {
        if (loadSeqRef.current === seq) {
          setLoading(false)
        }
      })
  }, [isDoctor, statusFilter])

  useEffect(() => {
    if (!isDoctor) return undefined
    let active = true
    const seq = ++loadSeqRef.current
    Promise.resolve().then(() => {
      if (!active) return
      setLoading(true)
      setError('')
      fetchDoctorOffers({ status: statusFilter || null })
        .then(list => {
          if (!active || loadSeqRef.current !== seq) return
          setOffers(list)
        })
        .catch(err => {
          if (!active || loadSeqRef.current !== seq) return
          setError(err?.message || 'Could not load appointment offers.')
        })
        .finally(() => {
          if (active && loadSeqRef.current === seq) {
            setLoading(false)
          }
        })
    })
    return () => {
      active = false
    }
  }, [isDoctor, statusFilter])

  async function handleOpenOffer(offer) {
    setSelectedOffer(offer)
    setDetailLoading(true)
    try {
      const fresh = await fetchDoctorOffer(offer.id)
      setSelectedOffer(fresh)
    } catch {
      // Keep the list-derived offer if refresh fails
    } finally {
      setDetailLoading(false)
    }
  }

  function handleOfferCreated(offer) {
    setCreateOpen(false)
    setSuccessMessage(`Draft offer created for ${formatPatientName(offer)}.`)
    refreshOffers(statusFilter)
    setSelectedOffer(offer)
  }

  function handleOfferUpdated(updated) {
    setSelectedOffer(updated)
    refreshOffers(statusFilter)
  }

  if (!isDoctor) {
    return (
      <div className="doctor-offers-page">
        <div className="doctor-offers-state">You must be signed in as a Doctor to view offers.</div>
      </div>
    )
  }

  return (
    <div className="doctor-offers-page">
      <div className="patient-page-heading doctor-offers-header">
        <div>
          <span className="patient-eyebrow">APPOINTMENT OFFERS</span>
          <h1>Patient Offers</h1>
          <p>Create private appointment offers, manage slots, and message patients directly.</p>
        </div>
        <button
          type="button"
          className="doctor-offer-primary-btn"
          onClick={() => setCreateOpen(true)}
        >
          New offer
        </button>
      </div>

      {successMessage && (
        <div className="doctor-offers-success" role="status">
          <span>{successMessage}</span>
          <button
            type="button"
            className="doctor-offer-secondary-btn"
            onClick={() => setSuccessMessage('')}
            aria-label="Dismiss notification"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="doctor-offers-filters" role="tablist" aria-label="Filter offers by status">
        {STATUS_FILTERS.map(filter => {
          const active = statusFilter === filter.value
          return (
            <button
              key={filter.value || 'all'}
              type="button"
              role="tab"
              aria-selected={active}
              className={`doctor-offers-filter-tab${active ? ' is-active' : ''}`}
              onClick={() => setStatusFilter(filter.value)}
            >
              {filter.label}
            </button>
          )
        })}
      </div>

      {error && (
        <div className="doctor-offers-error-box" role="alert">
          <p>{error}</p>
          <button type="button" className="doctor-offer-secondary-btn" onClick={() => refreshOffers(statusFilter)}>
            Try again
          </button>
        </div>
      )}

      {loading ? (
        <div className="doctor-offers-state" role="status">Loading appointment offers…</div>
      ) : offers.length === 0 ? (
        <div className="doctor-offers-empty">
          <div className="doctor-offers-empty-icon"><Icon name="calendar" size={26} /></div>
          <h2>No offers found</h2>
          <p>
            {statusFilter
              ? `You have no ${statusFilter} offers right now.`
              : 'Create a private appointment offer to propose times to any active registered patient.'}
          </p>
        </div>
      ) : (
        <div className="doctor-offers-list">
          {offers.map(offer => {
            const counts = summarizeSlots(offer.slots)
            const effectiveStatus = effectiveOfferStatus(offer)
            return (
              <article
                key={offer.id}
                className="doctor-offer-card"
                onClick={() => handleOpenOffer(offer)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    handleOpenOffer(offer)
                  }
                }}
                tabIndex={0}
                role="button"
                aria-label={`Open offer for ${formatPatientName(offer)}, status ${statusBadgeLabel(effectiveStatus)}`}
              >
                <div className="doctor-offer-card-top">
                  <div>
                    <h3>{formatPatientName(offer)}</h3>
                    <span className="doctor-offer-card-sub">
                      Created {formatTimestamp(offer.createdAt)}
                      {offer.publishedAt ? ` · Published ${formatTimestamp(offer.publishedAt)}` : ''}
                    </span>
                  </div>
                  <span className={`doctor-offer-status-badge ${effectiveStatus}`}>
                    {statusBadgeLabel(effectiveStatus)}
                  </span>
                </div>

                <div className="doctor-offer-card-meta">
                  <span>Available: <strong>{counts.available}</strong></span>
                  <span>Booked: <strong>{counts.booked}</strong></span>
                  <span>Withdrawn: <strong>{counts.withdrawn}</strong></span>
                  <span>
                    Expiration: <strong>{offer.expiresAt ? formatTimestamp(offer.expiresAt) : 'No expiration'}</strong>
                  </span>
                </div>
              </article>
            )
          })}
        </div>
      )}

      {detailLoading && (
        <span className="doctor-offer-hint" role="status">Refreshing offer details…</span>
      )}

      <CreateOfferModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={handleOfferCreated}
      />

      <OfferDetailModal
        offer={selectedOffer}
        onClose={() => setSelectedOffer(null)}
        onUpdated={handleOfferUpdated}
        onSuccessMessage={setSuccessMessage}
      />
    </div>
  )
}
