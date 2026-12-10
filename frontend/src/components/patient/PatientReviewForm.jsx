import { useCallback, useState } from 'react'
import { submitPatientReview } from '../../api/patientReviews.js'
import { ApiRequestError } from '../../api/client.js'
import { Icon } from '../patient/PatientDashboard.jsx'

const MAX_COMMENT_LENGTH = 2000

function StarRating({ value, onSelect }) {
  return (
    <div className="patient-review-star-rating" role="radiogroup" aria-label="Select a star rating">
      {[1, 2, 3, 4, 5].map(star => (
        <button
          key={star}
          type="button"
          className={`patient-review-star${star <= value ? ' patient-review-star--selected' : ''}`}
          aria-checked={star === value ? 'true' : 'false'}
          onClick={() => onSelect(star)}
        >
          <Icon name="heart" size={20} />
        </button>
      ))}
    </div>
  )
}

export default function PatientReviewForm({ appointment, onCancel, onSubmitted, onSubmittingStart, onSubmittingEnd }) {
  const [rating, setRating] = useState(null)
  const [comment, setComment] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitted, setSubmitted] = useState(false)

  const handleSubmit = useCallback(async event => {
    event.preventDefault()
    if (submitting || !rating) return

    setSubmitting(true)
    onSubmittingStart()
    setSubmitError('')

    try {
      await submitPatientReview(appointment.id, rating, comment || null)
      setSubmitted(true)
      if (onSubmitted) onSubmitted()
    } catch (error) {
      if (error instanceof ApiRequestError) {
        setSubmitError(error.status === 409
          ? 'You have already reviewed this appointment.'
          : error.status === 403
            ? 'You can only review your own completed appointments.'
            : error.message || 'Could not submit your review. Please try again.')
      } else {
        setSubmitError(error.message || 'Could not submit your review. Please try again.')
      }
    } finally {
      setSubmitting(false)
      onSubmittingEnd()
    }
  }, [submitting, rating, comment, appointment.id, onSubmitted, onSubmittingStart, onSubmittingEnd])

  const charCount = comment.length
  const overLimit = charCount > MAX_COMMENT_LENGTH

  if (submitted) {
    return (
      <div className="patient-review-submitted" role="status" aria-live="polite">
        <span className="patient-review-submitted-icon"><Icon name="check" size={20} /></span>
        <div>
          <b>Review submitted</b>
          <p>Thank you for your feedback. Your review has been recorded for this appointment.</p>
        </div>
        <button type="button" className="patient-review-dismiss" onClick={onCancel}>Close</button>
      </div>
    )
  }

  return (
    <form className="patient-review-form" onSubmit={handleSubmit} noValidate>
      <div className="patient-review-form-header">
        <span className="patient-review-form-title">Rate your visit</span>
        <button type="button" className="patient-review-form-close" onClick={onCancel} aria-label="Close review form" disabled={submitting}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <p className="patient-review-form-instruction">
        How was your appointment with <b>{appointment.doctor?.name || 'your doctor'}</b> on{' '}
        {new Date(appointment.scheduledDate).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}?
      </p>
      <StarRating value={rating ?? 0} onSelect={setRating} />
      {!rating && <p className="patient-review-form-rating-hint" role="alert">Please select a star rating.</p>}
      <div className="patient-review-form-comment">
        <label className="patient-review-form-label">Feedback (optional)</label>
        <textarea
          className={`patient-review-form-textarea${overLimit ? ' patient-review-form-textarea--error' : ''}`}
          value={comment}
          onChange={event => setComment(event.target.value)}
          placeholder="Share your experience…"
          maxLength={MAX_COMMENT_LENGTH}
          rows="4"
        />
        <div className="patient-review-form-counter">
          {charCount} / {MAX_COMMENT_LENGTH}
          {overLimit && <span className="patient-review-form-counter-error">Too long</span>}
        </div>
      </div>
      {submitError && <p className="patient-review-form-error" role="alert">{submitError}</p>}
      <div className="patient-review-form-actions">
        <button type="button" className="patient-review-form-cancel" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
        <button type="submit" className="patient-review-form-submit" disabled={submitting || !rating}>
          {submitting ? 'Submitting…' : 'Submit Review'}
        </button>
      </div>
    </form>
  )
}
