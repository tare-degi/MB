import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { adminSections } from './adminDemoData.js'
import './AdminDashboard.css'

// Rendered for admin sections that are part of the blueprint but not built
// yet. It keeps navigation functional and is explicit that nothing here
// performs an action, so it never pretends an operation succeeded.
export default function AdminPlaceholder({ section = '' }) {
  const meta = adminSections.find(item => item.key === section && item.status !== 'ready')

  if (!meta) {
    return <div className="patient-dashboard admin-dashboard">
      <AdminHeader />
      <div className="patient-dashboard-shell">
        <AdminSidebar activeSection="" />
        <main className="patient-dashboard-main">
          <div className="patient-dashboard-heading">
            <div><span className="patient-overline">ADMIN</span><h1>Section not found</h1><p>This admin section does not exist.</p></div>
          </div>
          <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
        </main>
      </div>
    </div>
  }

  return <div className="patient-dashboard admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection={meta.key} />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · {meta.badge}</span><h1>{meta.title}</h1><p>{meta.description}</p></div>
        </div>
        <div className="doctor-demo-note"><span>PLANNED</span> This section is part of the project blueprint but is not built yet. No admin actions are available here.</div>
        <section className="patient-section" aria-label="Planned capabilities">
          <div className="patient-section-heading"><div><span className="patient-overline">ON THE ROADMAP</span><h2>What will live here</h2></div></div>
          <ul className="admin-placeholder-list">{meta.capabilities.map(capability => <li key={capability}><AdminIcon name="check" size={15} />{capability}</li>)}</ul>
        </section>
        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
  </div>
}
