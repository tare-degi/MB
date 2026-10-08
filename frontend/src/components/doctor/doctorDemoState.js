const availabilityStorageKey = 'carepoint-demo-doctor-availability'
const allowedAvailability = ['Available', 'Unavailable', 'On Leave']
export function loadDoctorAvailability() {
  try {
    const value = window.sessionStorage.getItem(availabilityStorageKey)
    return allowedAvailability.includes(value) ? value : 'Available'
  } catch {
    return 'Available'
  }
}

export function saveDoctorAvailability(value) {
  if (!allowedAvailability.includes(value)) return
  try {
    window.sessionStorage.setItem(availabilityStorageKey, value)
  } catch {
    // Component state remains usable if browser session storage is unavailable.
  }
}
