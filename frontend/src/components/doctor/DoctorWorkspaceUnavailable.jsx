import './DoctorDashboard.css'

export default function DoctorWorkspaceUnavailable() {
  return <main className="doctor-workspace-unavailable" aria-labelledby="doctor-workspace-title">
    <a className="patient-brand" href="/" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <section>
      <span className="patient-overline">DOCTOR WORKSPACE</span>
      <h1 id="doctor-workspace-title">Doctor workspace is not available yet</h1>
      <p>Carepoint does not yet have a completed doctor invitation acceptance, sign-in, or protected dashboard API. Your private profile and appointment information will appear here after those services are implemented.</p>
      <a href="/">Return to Carepoint</a>
    </section>
  </main>
}
