import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import { notifyPatientNotificationsUpdated } from '../../api/patientNotifications.js'
import {
  fetchPatientOffers,
  fetchPatientOffer,
  bookPatientOfferSlot,
  fetchOfferMessages,
  sendOfferMessage,
  isOfferExpired,
  MAX_MESSAGE_BODY_LENGTH,
} from '../../api/patientOffers.js'
import './PatientOffers.css'

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'active', label: 'Active' },
  { key: 'expired', label: 'Expired' },
  { key: 'withdrawn', label: 'Withdrawn' },
]

function offerFilterGroup(offer) {
  if (offer.status === 'withdrawn') return 'withdrawn'
  if (offer.status === 'expired' || isOfferExpired(offer)) return 'expired'
  return 'active'
}

function formatDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', year: 'numeric',
  }).format(date)
}

function formatSlotDate(value) {
  if (!value) return 'Date unavailable'
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number)
  const date = new Date(year, month - 1, day, 12)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en', {
    weekday: 'short', month: 'short', day: 'numeric', year: 'numeric',
  }).format(date)
}

function formatSlotTime(value) {
  if (!value) return 'Time unavailable'
  return String(value).slice(0, 5)
}

function formatTimestamp(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: 'numeric', minute: '2-digit',
  }).format(date)
}

function slotCounts(slots) {
  let available = 0
  let booked = 0
  let withdrawn = 0
  for (const s of slots ?? []) {
    if (s.status === 'available') available++
    else if (s.status === 'booked') booked++
    else if (s.status === 'withdrawn') withdrawn++
  }
  return { available, booked, withdrawn }
}

function statusLabel(offer) {
  if (offer.status === 'withdrawn') return 'Withdrawn'
  if (offer.status === 'expired' || isOfferExpired(offer)) return 'Expired'
  return 'Published'
}

function statusTone(offer) {
  if (offer.status === 'withdrawn') return 'patient-offer-status-withdrawn'
  if (offer.status === 'expired' || isOfferExpired(offer)) return 'patient-offer-status-expired'
  return 'patient-offer-status-published'
}

/* ── Booking confirmation dialog ─────────────────────────────── */

function BookingDialog({ slot, onConfirm, onCancel, busy }) {
  const [visitType, setVisitType] = useState('first_visit')
  const [consultationMode, setConsultationMode] = useState('in_person')
  const [reason, setReason] = useState('')
  const dialogRef = useRef(null)

  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onCancel() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onCancel])

  return (
    <div className="patient-offer-overlay" role="dialog" aria-modal="true" aria-labelledby="patient-booking-dialog-title">
      <div className="patient-offer-overlay-backdrop" onClick={() => !busy && onCancel()} />
      <div className="patient-offer-booking-dialog" ref={dialogRef} tabIndex={-1}>
        <div className="patient-offer-dialog-header">
          <h3 id="patient-booking-dialog-title">Confirm Booking</h3>
          <button type="button" className="patient-offer-close" onClick={onCancel} disabled={busy} aria-label="Cancel booking">
            <Icon name="close" size={18} />
          </button>
        </div>

        <div className="patient-offer-booking-slot-summary">
          <span><Icon name="calendar" size={16} /><b>{formatSlotDate(slot.scheduledDate)}</b></span>
          <span><Icon name="clock" size={16} /><b>{formatSlotTime(slot.scheduledTime)}</b></span>
          <span>{slot.durationMinutes} min appointment</span>
        </div>

        <label className="patient-offer-field-label">
          Visit type
          <select value={visitType} onChange={e => setVisitType(e.target.value)} disabled={busy} className="patient-offer-select">
            <option value="first_visit">First visit</option>
            <option value="follow_up">Follow-up</option>
          </select>
        </label>

        <label className="patient-offer-field-label">
          Consultation mode
          <select value={consultationMode} onChange={e => setConsultationMode(e.target.value)} disabled={busy} className="patient-offer-select">
            <option value="in_person">In-person visit</option>
            <option value="video">Video consultation</option>
          </select>
        </label>

        <label className="patient-offer-field-label">
          Reason <span className="patient-offer-optional">(optional)</span>
          <textarea
            className="patient-offer-textarea"
            value={reason}
            onChange={e => setReason(e.target.value)}
            disabled={busy}
            rows={3}
            maxLength={500}
            placeholder="Briefly describe your reason for the visit…"
          />
        </label>

        <div className="patient-offer-dialog-actions">
          <button type="button" className="patient-offer-cancel-btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            type="button"
            className="patient-offer-confirm-btn"
            disabled={busy}
            onClick={() => onConfirm({ visitType, consultationMode, reason: reason.trim() || undefined })}
          >
            {busy ? 'Booking…' : 'Confirm Booking'}
          </button>
        </div>
      </div>
    </div>
  )
}

/* ── Messages section ────────────────────────────────────────── */

function OfferMessagesSection({ offerId }) {
  const [messages, setMessages] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [nextCursor, setNextCursor] = useState(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [body, setBody] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState('')

  const loadMessages = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const page = await fetchOfferMessages(offerId, { limit: 50 })
      setMessages(page.messages)
      setNextCursor(page.nextCursor)
      setHasMore(page.hasMore)
    } catch (err) {
      setError(err?.message || 'Could not load messages.')
    } finally {
      setLoading(false)
    }
  }, [offerId])

  useEffect(() => {
    const timer = window.setTimeout(loadMessages, 0)
    return () => window.clearTimeout(timer)
  }, [loadMessages])

  const handleLoadMore = async () => {
    if (loadingMore || !hasMore || !nextCursor) return
    setLoadingMore(true)
    try {
      const page = await fetchOfferMessages(offerId, { limit: 50, cursor: nextCursor })
      setMessages(prev => [...prev, ...page.messages])
      setNextCursor(page.nextCursor)
      setHasMore(page.hasMore)
    } catch (err) {
      setError(err?.message || 'Could not load earlier messages.')
    } finally {
      setLoadingMore(false)
    }
  }

  const handleSend = async () => {
    if (sending) return
    const trimmed = body.trim()
    if (!trimmed || trimmed.length > MAX_MESSAGE_BODY_LENGTH) return
    setSending(true)
    setSendError('')
    try {
      const message = await sendOfferMessage(offerId, { body: trimmed })
      setMessages(prev => [message, ...prev])
      setBody('')
    } catch (err) {
      setSendError(err?.message || 'Could not send your message.')
    } finally {
      setSending(false)
    }
  }

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      handleSend()
    }
  }

  const trimmedLength = body.trim().length

  return (
    <div className="patient-offer-messages-section">
      <h4>Messages</h4>

      <div className="patient-offer-compose">
        <textarea
          className="patient-offer-compose-input"
          value={body}
          onChange={e => setBody(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={sending}
          rows={2}
          maxLength={MAX_MESSAGE_BODY_LENGTH}
          placeholder="Type a message to your doctor…"
          aria-label="Message body"
        />
        <div className="patient-offer-compose-bar">
          <span className={`patient-offer-char-count${trimmedLength > MAX_MESSAGE_BODY_LENGTH ? ' over' : ''}`}>
            {trimmedLength}/{MAX_MESSAGE_BODY_LENGTH}
          </span>
          <button
            type="button"
            className="patient-offer-send-btn"
            onClick={handleSend}
            disabled={sending || !trimmedLength || trimmedLength > MAX_MESSAGE_BODY_LENGTH}
          >
            {sending ? 'Sending…' : 'Send'}
          </button>
        </div>
        {sendError && <p className="patient-offer-send-error" role="alert">{sendError}</p>}
      </div>

      {error && (
        <div className="patient-offer-messages-error" role="alert">
          <span>{error}</span>
          <button type="button" onClick={loadMessages}>Try again</button>
        </div>
      )}

      {loading ? (
        <p className="patient-offer-messages-loading" role="status">Loading messages…</p>
      ) : messages.length === 0 ? (
        <p className="patient-offer-messages-empty">No messages yet. Start a conversation with your doctor.</p>
      ) : (
        <div className="patient-offer-messages-list">
          {messages.map(msg => (
            <div key={msg.id} className={`patient-offer-message${msg.senderRole === 'patient' ? ' is-own' : ''}`}>
              <span className="patient-offer-message-sender">
                {msg.senderRole === 'patient' ? 'You' : 'Doctor'}
              </span>
              <span className="patient-offer-message-body">{msg.body}</span>
              <span className="patient-offer-message-time">{formatTimestamp(msg.createdAt)}</span>
            </div>
          ))}
          {hasMore && (
            <button
              type="button"
              className="patient-offer-load-more"
              onClick={handleLoadMore}
              disabled={loadingMore}
            >
              {loadingMore ? 'Loading…' : 'Load earlier messages'}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/* ── Offer detail modal ──────────────────────────────────────── */

function OfferDetailModal({ offerId, onClose }) {
  const [offer, setOffer] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [bookingSlot, setBookingSlot] = useState(null)
  const [bookingBusy, setBookingBusy] = useState(false)
  const [bookingError, setBookingError] = useState('')
  const [bookingErrorCode, setBookingErrorCode] = useState('')
  const [bookingSuccess, setBookingSuccess] = useState('')
  const [showMessages, setShowMessages] = useState(false)
  const modalRef = useRef(null)
  const triggerRef = useRef(null)

  useEffect(() => {
    triggerRef.current = document.activeElement
    modalRef.current?.focus()
    return () => { triggerRef.current?.focus?.() }
  }, [])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !bookingSlot && !bookingBusy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bookingSlot, bookingBusy, onClose])

  const loadOffer = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await fetchPatientOffer(offerId)
      setOffer(data)
    } catch (err) {
      setError(err?.message || 'Could not load offer details.')
    } finally {
      setLoading(false)
    }
  }, [offerId])

  useEffect(() => {
    const timer = window.setTimeout(loadOffer, 0)
    return () => window.clearTimeout(timer)
  }, [loadOffer])

  const handleBookConfirm = async (options) => {
    if (bookingBusy || !bookingSlot) return
    setBookingBusy(true)
    setBookingError('')
    setBookingErrorCode('')
    setBookingSuccess('')
    try {
      const appointment = await bookPatientOfferSlot(offerId, bookingSlot.id, options)
      setBookingSuccess(`Appointment booked! Reference: ${appointment.reference || appointment.id}`)
      setBookingSlot(null)
      notifyPatientNotificationsUpdated()
      loadOffer()
    } catch (err) {
      const msg = err?.message || 'Could not complete booking.'
      setBookingError(msg)
      setBookingErrorCode(err?.payload?.code || '')
      setBookingSlot(null)
      loadOffer()
    } finally {
      setBookingBusy(false)
    }
  }

  const isActive = offer && offer.status === 'published' && !isOfferExpired(offer)

  return (
    <div className="patient-offer-overlay" role="dialog" aria-modal="true" aria-labelledby="patient-offer-detail-title">
      <div className="patient-offer-overlay-backdrop" onClick={() => !bookingSlot && !bookingBusy && onClose()} />
      <div className="patient-offer-detail-panel" ref={modalRef} tabIndex={-1}>
        {loading ? (
          <div className="patient-offer-detail-loading" role="status">
            <span><Icon name="calendar" size={24} /></span>
            <p>Loading offer details…</p>
          </div>
        ) : error ? (
          <div className="patient-offer-detail-error">
            <p role="alert">{error}</p>
            <button type="button" onClick={loadOffer}>Try again</button>
            <button type="button" className="patient-offer-cancel-btn" onClick={onClose}>Close</button>
          </div>
        ) : offer ? (
          <>
            <div className="patient-offer-detail-header">
              <div>
                <h2 id="patient-offer-detail-title">
                  Offer from Dr. {offer.doctorFirstName} {offer.doctorLastName}
                </h2>
                <span className={`patient-offer-status ${statusTone(offer)}`}>
                  <i />{statusLabel(offer)}
                </span>
              </div>
              <button type="button" className="patient-offer-close" onClick={onClose} aria-label="Close offer details">
                <Icon name="close" size={18} />
              </button>
            </div>

            <div className="patient-offer-detail-meta">
              {offer.publishedAt && <span>Published {formatDate(offer.publishedAt)}</span>}
              {offer.expiresAt && (
                <span>
                  {isOfferExpired(offer) ? 'Expired' : 'Expires'} {formatDate(offer.expiresAt)}
                </span>
              )}
              {offer.withdrawnAt && <span>Withdrawn {formatDate(offer.withdrawnAt)}</span>}
            </div>

            {bookingSuccess && (
              <div className="patient-offer-booking-success" role="status">
                <Icon name="check" size={16} />{bookingSuccess}
              </div>
            )}
            {bookingError && (
              <div className="patient-offer-booking-error" role="alert">
                {bookingError}
                {bookingErrorCode === 'pcr_approval_required' && (
                  <>
                    {' '}
                    <a href="/patient/clinic-registration">Complete clinic registration</a>
                  </>
                )}
              </div>
            )}

            <div className="patient-offer-slots-section">
              <h3>Available Slots</h3>
              {(offer.slots ?? []).length === 0 ? (
                <p className="patient-offer-no-slots">No slots are available for this offer.</p>
              ) : (
                <div className="patient-offer-slots-list">
                  {(offer.slots ?? []).map(slot => {
                    const canBook = isActive && slot.status === 'available'
                    return (
                      <div key={slot.id} className={`patient-offer-slot-card ${slot.status}`}>
                        <div className="patient-offer-slot-info">
                          <span><Icon name="calendar" size={15} />{formatSlotDate(slot.scheduledDate)}</span>
                          <span><Icon name="clock" size={15} />{formatSlotTime(slot.scheduledTime)}</span>
                          <span>{slot.durationMinutes} min</span>
                        </div>
                        <div className="patient-offer-slot-actions">
                          <span className={`patient-offer-slot-status ${slot.status}`}>
                            <i />{slot.status === 'available' ? 'Available' : slot.status === 'booked' ? 'Booked' : 'Withdrawn'}
                          </span>
                          {canBook && (
                            <button
                              type="button"
                              className="patient-offer-book-btn"
                              onClick={() => { setBookingError(''); setBookingSuccess(''); setBookingSlot(slot) }}
                              disabled={bookingBusy}
                            >
                              Book this slot
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>

            <div className="patient-offer-messages-toggle">
              <button
                type="button"
                className="patient-offer-messages-toggle-btn"
                onClick={() => setShowMessages(prev => !prev)}
                aria-expanded={showMessages}
              >
                <Icon name="arrow" size={14} />
                {showMessages ? 'Hide Messages' : 'Show Messages'}
              </button>
            </div>

            {showMessages && <OfferMessagesSection offerId={offer.id} />}
          </>
        ) : null}

        {bookingSlot && (
          <BookingDialog
            slot={bookingSlot}
            onConfirm={handleBookConfirm}
            onCancel={() => { if (!bookingBusy) setBookingSlot(null) }}
            busy={bookingBusy}
          />
        )}
      </div>
    </div>
  )
}

/* ── Main offers page ────────────────────────────────────────── */

export default function PatientOffersPage() {
  const [offers, setOffers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [selectedOfferId, setSelectedOfferId] = useState(null)

  const loadOffers = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const data = await fetchPatientOffers()
      setOffers(data)
    } catch (err) {
      setError(err?.message || 'Could not load your appointment offers.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(loadOffers, 0)
    return () => window.clearTimeout(timer)
  }, [loadOffers])

  const visible = useMemo(() => offers.filter(offer => {
    if (filter === 'all') return true
    return offerFilterGroup(offer) === filter
  }), [filter, offers])

  return (
    <div className="patient-dashboard patient-offers-page">
      <PatientDashboardTopbar />
      <div className="patient-dashboard-shell">
        <PatientSidebar activePage="offers" />
        <main className="patient-dashboard-main patient-offers-main" aria-live="polite">
          <header className="patient-offers-heading">
            <div>
              <a href="/patient/dashboard" className="patient-back-dashboard">
                <Icon name="arrow" size={15} />Back to Dashboard
              </a>
              <span className="patient-overline">YOUR CARE OPPORTUNITIES</span>
              <h1>Appointment Offers</h1>
              <p>Appointment offers from your doctors. Book available slots or message your doctor about an offer.</p>
            </div>
          </header>

          <section className="patient-offers-panel" aria-label="Appointment offers">
            <div className="patient-offers-toolbar">
              <div>
                <h2>Your offers</h2>
                <span>
                  {loading ? 'Loading…' : `${visible.length} ${visible.length === 1 ? 'offer' : 'offers'}`}
                </span>
              </div>
              <div className="patient-offers-tabs" role="tablist" aria-label="Filter offers">
                {FILTERS.map(item => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={filter === item.key}
                    className={`patient-offers-tab${filter === item.key ? ' is-active' : ''}`}
                    onClick={() => setFilter(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="patient-offers-error" role="alert">
                <span>{error}</span>
                <button type="button" onClick={loadOffers}>Try again</button>
              </div>
            )}

            {loading ? (
              <div className="patient-offers-empty" role="status">
                <span><Icon name="calendar" size={24} /></span>
                <h2>Loading your appointment offers…</h2>
                <p>Fetching offers from your doctors.</p>
              </div>
            ) : visible.length === 0 ? (
              <div className="patient-offers-empty">
                <span><Icon name="calendar" size={24} /></span>
                <h2>{filter === 'all' ? 'No appointment offers yet' : `No ${FILTERS.find(f => f.key === filter)?.label.toLowerCase()} offers`}</h2>
                <p>
                  {filter === 'all'
                    ? 'Your doctors\u2019 appointment offers will appear here when they are published.'
                    : `There are no ${FILTERS.find(f => f.key === filter)?.label.toLowerCase()} offers in your records.`}
                </p>
              </div>
            ) : (
              <div className="patient-offers-list">
                {visible.map(offer => {
                  const counts = slotCounts(offer.slots)
                  return (
                    <article key={offer.id} className="patient-offer-card">
                      <div className="patient-offer-card-main">
                        <span className="patient-avatar" aria-hidden="true"><Icon name="person" /></span>
                        <div className="patient-offer-doctor-info">
                          <h3>Dr. {offer.doctorFirstName} {offer.doctorLastName}</h3>
                          <span className="patient-offer-slot-counts">
                            {counts.available > 0 && <span className="patient-offer-count-available">{counts.available} available</span>}
                            {counts.booked > 0 && <span className="patient-offer-count-booked">{counts.booked} booked</span>}
                            {counts.withdrawn > 0 && <span className="patient-offer-count-withdrawn">{counts.withdrawn} withdrawn</span>}
                            {counts.available === 0 && counts.booked === 0 && counts.withdrawn === 0 && <span>No slots</span>}
                          </span>
                        </div>
                        <span className={`patient-offer-status ${statusTone(offer)}`}>
                          <i />{statusLabel(offer)}
                        </span>
                      </div>
                      <div className="patient-offer-card-meta">
                        {offer.publishedAt && (
                          <span><Icon name="calendar" size={16} /><b>Published {formatDate(offer.publishedAt)}</b></span>
                        )}
                        {offer.expiresAt && (
                          <span>
                            <Icon name="clock" size={16} />
                            <b>{isOfferExpired(offer) ? 'Expired' : 'Expires'} {formatDate(offer.expiresAt)}</b>
                          </span>
                        )}
                      </div>
                      <div className="patient-offer-card-actions">
                        <button
                          type="button"
                          className="patient-offer-view-btn"
                          onClick={() => setSelectedOfferId(offer.id)}
                        >
                          View details
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </main>
      </div>

      {selectedOfferId && (
        <OfferDetailModal
          offerId={selectedOfferId}
          onClose={() => { setSelectedOfferId(null); loadOffers() }}
        />
      )}
    </div>
  )
}
