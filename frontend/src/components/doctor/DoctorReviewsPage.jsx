import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchDoctorReviews } from '../../api/doctorReviews.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import '../patient/PatientDashboard.css'
import './DoctorWorkspace.css'
import './DoctorNotificationsPage.css'
import './DoctorReviewsPage.css'

function formatDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function Stars({ rating, className = '' }) {
  const value = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)))
  return (
    <span className={`dr-stars ${className}`.trim()} aria-label={`${value} out of 5 stars`}>
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < value ? 'is-filled' : ''} aria-hidden="true">★</span>
      ))}
    </span>
  )
}

export default function DoctorReviewsPage() {
  const { isDoctor } = useAuth()
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadReviews = useCallback(async () => {
    if (!isDoctor) return
    setError('')
    try {
      const result = await fetchDoctorReviews({ refresh: true })
      setData(result && typeof result === 'object' ? result : { reviews: [], rating: { reviewCount: 0, averageRating: 0 } })
    } catch (err) {
      setError(err?.message || 'Could not load reviews.')
      setData(null)
    } finally {
      setLoading(false)
    }
  }, [isDoctor])

  useEffect(() => {
    loadReviews()
  }, [loadReviews])

  const reviews = useMemo(() => (Array.isArray(data?.reviews) ? data.reviews.filter(Boolean) : []), [data])
  const reviewCount = Number(data?.rating?.reviewCount ?? reviews.length) || 0
  const averageRating = Number(data?.rating?.averageRating ?? 0) || 0

  const distribution = useMemo(() => {
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    reviews.forEach(review => {
      const rating = Math.max(1, Math.min(5, Math.round(Number(review.rating) || 0)))
      counts[rating] += 1
    })
    const total = reviews.length || 0
    return [5, 4, 3, 2, 1].map(rating => ({
      rating,
      count: counts[rating],
      percent: total ? Math.round((counts[rating] / total) * 100) : 0,
    }))
  }, [reviews])

  if (!isDoctor) return null

  return (
    <div className="doctor-workspace-page doctor-reviews-page">
      <header className="dwp-hero">
        <div className="dwp-hero-copy">
          <span className="patient-overline">PATIENT FEEDBACK</span>
          <h1>Reviews &amp; Ratings</h1>
          <p>Read genuine feedback from patients after completed appointments. Reviews are submitted by patients and displayed here for your professional insight.</p>
        </div>
        <div className="dwp-hero-actions">
          <div className="dwp-stat-chip" aria-label={`${reviewCount} total reviews`}>
            <b>{reviewCount}</b>
            <span>Total reviews</span>
          </div>
          <button type="button" className="dwp-btn-secondary" onClick={loadReviews} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
        </div>
      </header>

      {error && <div className="dwp-alert is-error" role="alert"><Icon name="close" size={16} /><p>{error}</p></div>}

      {loading ? (
        <div className="dwp-state" role="status" aria-live="polite">
          <span className="dwp-state-icon"><Icon name="star" size={18} /></span>
          <div><h2>Loading reviews</h2><p>Fetching your patient feedback…</p></div>
        </div>
      ) : (
        <>
          <section className="dwp-card dr-summary-card" aria-label="Rating summary">
            <div className="dr-summary-main">
              <div className="dr-score-block">
                <strong className="dr-score">{reviewCount ? averageRating.toFixed(1) : '—'}</strong>
                <Stars rating={averageRating} className="dr-score-stars" />
                <p>{reviewCount ? `Average from ${reviewCount} ${reviewCount === 1 ? 'review' : 'reviews'}` : 'No reviews yet'}</p>
              </div>
              <div className="dr-distribution" aria-label="Rating distribution from loaded reviews">
                <div className="dr-distribution-head">
                  <h2>Rating distribution</h2>
                  <p>{reviews.length ? 'Calculated from the reviews loaded on this page.' : 'Distribution will appear when reviews are available.'}</p>
                </div>
                <ul className="dr-bars" role="list">
                  {distribution.map(item => (
                    <li key={item.rating} className="dr-bar-row">
                      <span className="dr-bar-label">{item.rating} ★</span>
                      <span className="dr-bar-track" aria-hidden="true"><span style={{ width: `${item.percent}%` }} /></span>
                      <span className="dr-bar-count">{item.count}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            {reviewCount === 0 && <p className="dr-empty-note">Reviews appear here after patients complete appointments and submit feedback. Ratings are 1–5 stars, with one review per appointment.</p>}
          </section>

          <section className="dr-list-section" aria-labelledby="dr-list-heading">
            <div className="dr-list-head">
              <div>
                <span className="patient-overline">FEEDBACK</span>
                <h2 id="dr-list-heading">Recent reviews</h2>
              </div>
              <p>Patient feedback is read-only and reflects genuine completed-appointment reviews.</p>
            </div>

            {reviews.length === 0 ? (
              <div className="dwp-state">
                <span className="dwp-state-icon"><Icon name="star" size={18} /></span>
                <div><h2>No patient reviews yet</h2><p>When patients review completed appointments, their rating and written feedback will appear here.</p></div>
              </div>
            ) : (
              <ul className="dr-list" role="list">
                {reviews.map(review => (
                  <li key={review.reviewId} className="dr-item">
                    <div className="dr-item-top">
                      <div className="dr-patient">
                        <span className="dr-avatar" aria-hidden="true"><Icon name="person" size={16} /></span>
                        <div>
                          <h3>{review.patientName || 'Patient'}</h3>
                          <p>{formatDate(review.createdAt)}</p>
                        </div>
                      </div>
                      <Stars rating={review.rating} />
                    </div>
                    {review.comment ? <p className="dr-comment">{review.comment}</p> : <p className="dr-comment dr-comment-empty">No written feedback was provided.</p>}
                    <div className="dr-meta">
                      {review.appointmentId && <span><Icon name="calendar" size={13} />Appointment <code>{review.appointmentId}</code></span>}
                      <span><Icon name="check" size={13} />Completed-appointment review</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  )
}
