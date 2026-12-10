export const initialDoctorProfileState = Object.freeze({ status: 'loading', profile: null })

export function doctorProfileReducer(state, action) {
  if (action.type === 'loading') return { status: 'loading', profile: null }
  if (action.type === 'loaded') return { status: 'loaded', profile: action.profile }
  if (action.type === 'missing') return { status: 'missing', profile: null }
  if (action.type === 'failed') return { status: 'error', profile: null }
  return state
}

export function approvalStatusPresentation(status) {
  return {
    pending: { label: 'Pending approval', className: 'pending' },
    approved: { label: 'Approved', className: 'approved' },
    rejected: { label: 'Rejected', className: 'rejected' },
  }[status] ?? { label: 'Status unavailable', className: 'unknown' }
}

export function directoryStatusLabel(status) {
  return {
    available: 'Available',
    unavailable: 'Unavailable',
    on_leave: 'On leave',
  }[status] ?? status
}
