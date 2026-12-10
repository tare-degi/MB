import { Icon } from '../patient/PatientDashboard.jsx'
import { LogoutButton } from '../common/LogoutButton.jsx'
import { adminSections } from './adminDemoData.js'
import { useAuth } from '../../context/AuthContext.jsx'

// Icons used only by the admin area. Common glyphs fall back to the shared
// <Icon /> component so the admin UI stays visually consistent with the rest
// of Carepoint, while admin-only glyphs are defined here rather than touching
// the shared patient/doctor component.
const adminPaths = {
  users: <><circle cx="9" cy="8" r="4" /><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 4.5a4 4 0 0 1 0 7.5M18 15a5 5 0 0 1 3 4.5V21" /></>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-7M2 20h20" /></>,
  shield: <><path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></>,
  settings: <><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></>,
  home: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-6v-7h-4v7H4a1 1 0 0 1-1-1V10Z" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-4-4" /></>,
  file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" /><path d="M14 3v5h5M9 13h6M9 17h4" /></>,
  alert: <><path d="M12 4 2.5 20h19L12 4Z" /><path d="M12 10v4M12 17h.01" /></>,
  arrowLeft: <><path d="M19 12H5M11 18l-6-6 6-6" /></>,
}
const sharedIcons = new Set(['dashboard', 'doctors', 'person', 'calendar', 'bell', 'arrow', 'pin', 'clock', 'check', 'heart', 'plus', 'close', 'chevronDown'])

export function AdminIcon({ name, size = 20 }) {
  if (sharedIcons.has(name)) return <Icon name={name} size={size} />
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  return <svg {...common}>{adminPaths[name]}</svg>
}

export function AdminSidebar({ activeSection = 'dashboard' }) {
  const { isSuperAdmin } = useAuth()
  const sections = isSuperAdmin
    ? [...adminSections, {
      key: 'invitations',
      label: 'Admin invitations',
      route: '/admin/invitations',
      icon: 'users',
      status: 'ready',
    }, {
      key: 'accounts',
      label: 'Admin accounts',
      route: '/admin/accounts',
      icon: 'users',
      status: 'ready',
    }]
    : adminSections

  return <aside className="patient-sidebar admin-sidebar" aria-label="Admin navigation">
    <span className="patient-sidebar-label">ADMIN MENU</span>
    <nav>
      {sections.map(section => {
        const isActive = activeSection === section.key
        return <a
          key={section.key}
          className={isActive ? 'active' : undefined}
          href={section.route}
          aria-current={isActive ? 'page' : undefined}
        >
          <AdminIcon name={section.icon} />
          {section.label}
          {section.status === 'planned' && <span className="admin-nav-soon">Soon</span>}
        </a>
      })}
    </nav>
    <div className="patient-sidebar-help"><span className="patient-help-icon"><AdminIcon name="shield" size={17} /></span><b>Carepoint administration</b><p>Keep doctors, patients, and appointments running smoothly.</p></div>
  </aside>
}

export function AdminHeader() {
  return <header className="patient-dashboard-topbar admin-dashboard-topbar">
    <a href="/" className="patient-brand" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <div className="patient-topbar-actions">
      <a href="/" className="patient-notification-button" aria-label="View the public site"><AdminIcon name="home" /></a>
      <a href="/admin/settings" className="patient-avatar-link" aria-label="Administrator profile"><span className="patient-avatar admin-avatar">AD</span><span className="patient-avatar-name"><b>Administrator</b><small>System administrator</small></span><span className="patient-avatar-chevron"><Icon name="chevronDown" size={16} /></span></a>
      <LogoutButton />
    </div>
  </header>
}
