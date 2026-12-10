// ---------------------------------------------------------------------------
// Carepoint admin data (DEMONSTRATIVE)
// ---------------------------------------------------------------------------
// Everything in this file is sample/demo data for the admin preview UI.
// No backend, database, or API is connected yet. These values must never be
// presented as real platform statistics.
// ---------------------------------------------------------------------------

// The nine admin sections from the project blueprint (section 47 — Frontend
// Routes). `status: 'ready'` marks the sections built in this slice; the rest
// are planned and rendered by AdminPlaceholder until they are implemented.
export const adminSections = [
  {
    key: 'dashboard',
    label: 'Dashboard',
    route: '/admin/dashboard',
    icon: 'dashboard',
    status: 'ready',
    badge: 'OVERVIEW',
    title: 'Platform overview',
    description: 'Monitor doctors, patients, appointments, and specialties across Carepoint.',
    capabilities: [],
  },
  {
    key: 'doctors',
    label: 'Doctors',
    route: '/admin/doctors',
    icon: 'doctors',
    status: 'ready',
    badge: 'MANAGE',
    title: 'Doctor Management',
    description: 'Add, approve, edit, and manage the doctors who practise on Carepoint.',
    capabilities: [
      'Review doctor applications and qualification submissions',
      'Approve, reject, or request changes on submitted credentials',
      'Review professional licence and certificate details',
      'Deactivate, reactivate, and control doctor status',
      'Search and filter by specialty, status, and experience',
    ],
  },
  {
    key: 'patients',
    label: 'Patients',
    route: '/admin/patients',
    icon: 'person',
    status: 'ready',
    badge: 'MANAGE',
    title: 'Patient Management',
    description: 'Review patient accounts and their appointment history.',
    capabilities: [
      'View and search patient accounts',
      'Filter by account status',
      'Open and view patient profile details and appointment history',
    ],
  },
  {
    key: 'appointments',
    label: 'Appointments',
    route: '/admin/appointments',
    icon: 'calendar',
    status: 'ready',
    badge: 'MANAGE',
    title: 'Appointment Management',
    description: 'Oversee every appointment booked on the platform.',
    capabilities: [
      'View all appointment records across the platform',
      'Search by reference, patient name, or doctor name',
      'Filter by status, date, doctor, and patient',
      'Open read-only appointment details',
      'Monitor pending, accepted, completed, and cancelled bookings',
    ],
  },
  {
    key: 'specialists',
    label: 'Specialists',
    route: '/admin/specialists',
    icon: 'person',
    status: 'ready',
    badge: 'VIEW',
    title: 'Specialist Management',
    description: 'View medical specialists with their specialty, verification, and account status.',
    capabilities: [
      'View all specialists across the platform',
      'Search by specialist name',
      'Filter by medical specialty and verification/account status',
      'Open read-only specialist profile details',
      'Monitor verification and account status',
    ],
  },
  {
    key: 'users',
    label: 'Users',
    route: '/admin/users',
    icon: 'users',
    status: 'ready',
    badge: 'MANAGE',
    title: 'User Management',
    description: 'View and manage every account across the patient, doctor, and admin roles.',
    capabilities: [
      'View all user accounts across roles',
      'Search and filter users',
      'Open account details',
      'Monitor account statuses',
    ],
  },
  {
    key: 'reports',
    label: 'Reports',
    route: '/admin/reports',
    icon: 'chart',
    status: 'ready',
    badge: 'ANALYTICS',
    title: 'Reports & Analytics',
    description: 'Understand platform activity with reporting views.',
    capabilities: [
      'Appointment totals by status',
      'Appointment activity over time',
      'Appointment counts by doctor and specialty',
      'Patient and doctor account totals',
      'Date-range filtering',
    ],
  },
  {
    key: 'audit-logs',
    label: 'Audit Logs',
    route: '/admin/audit-logs',
    icon: 'shield',
    status: 'ready',
    badge: 'SECURITY',
    title: 'Audit Logs',
    description: 'Trace the important actions taken by administrators.',
    capabilities: [
      'View admin actions (approvals, rejections, changes requested, reviews started)',
      'View account status changes (deactivations, reactivations)',
      'View admin-added doctors',
      'View patient booking activity',
      'Search by actor, action, resource, or details',
      'Filter by action type, actor role, and outcome',
      'Open read-only record details',
    ],
  },
  {
    key: 'settings',
    label: 'Settings',
    route: '/admin/settings',
    icon: 'settings',
    status: 'ready',
    badge: 'SYSTEM',
    title: 'System Settings',
    description: 'Configure platform-wide settings and administrator preferences.',
    capabilities: [
      'General settings (platform name, description, contact info)',
      'Appointment settings (default duration, available types)',
      'Notification preferences (admin email notifications)',
      'View administrator account information',
    ],
  },
  {
    key: 'doctor-invitations',
    label: 'Invite Doctors',
    route: '/admin/doctor-invitations',
    icon: 'plus',
    status: 'ready',
    badge: 'INVITE',
    title: 'Invite Doctors',
    description: 'Send secure, expiring invitations to doctors who can join Carepoint. Invited doctors create their own accounts through the invitation link.',
    capabilities: [
      'Send doctor invitations by email',
      'Review invitation status and expiry',
    ],
  },
]

// Medical specialties — mirrors the list in blueprint section 13.
export const adminSpecialties = [
  { id: 'SP-01', name: 'Cardiology', description: 'Heart and circulation care', status: 'ACTIVE' },
  { id: 'SP-02', name: 'Dermatology', description: 'Skin, hair and nails', status: 'ACTIVE' },
  { id: 'SP-03', name: 'Pediatrics', description: 'Care for children and infants', status: 'ACTIVE' },
  { id: 'SP-04', name: 'Neurology', description: 'Brain and nervous system', status: 'ACTIVE' },
  { id: 'SP-05', name: 'Dentistry', description: 'Oral and dental care', status: 'ACTIVE' },
  { id: 'SP-06', name: 'General Medicine', description: 'Everyday health and primary care', status: 'ACTIVE' },
  { id: 'SP-07', name: 'Orthopedics', description: 'Bones, joints and muscles', status: 'ACTIVE' },
  { id: 'SP-08', name: 'Ophthalmology', description: 'Eye and vision care', status: 'ACTIVE' },
  { id: 'SP-09', name: 'Psychiatry', description: 'Mental and emotional health', status: 'ACTIVE' },
  { id: 'SP-10', name: 'Gynecology', description: "Women's health care", status: 'ACTIVE' },
  { id: 'SP-11', name: 'ENT', description: 'Ear, nose and throat care', status: 'INACTIVE' },
]

// Doctor verification queue (DEMO). Supports the licence/certificate review
// requirement (blueprint sections 12, 24, 32, 46, 52). Every record here is
// sample data for the admin preview only: the names, licence numbers, and
// review outcomes are fabricated and must never be presented as real doctors,
// real credentials, or real verification statistics.
export const adminDoctorVerifications = [
  { id: 'DRQ-01', name: 'Dr. Bethel Yohannes', specialty: 'Dermatology', license: 'ET-MD-30412', experience: 7, location: 'Wolayita Sodo, Sodo Town', submitted: 'Oct 6, 2026', status: 'PENDING' },
  { id: 'DRQ-02', name: 'Dr. Kaleb Assefa', specialty: 'Neurology', license: 'ET-MD-30788', experience: 9, location: 'Wolayita Sodo, Sodo Town', submitted: 'Oct 7, 2026', status: 'PENDING' },
  { id: 'DRQ-03', name: 'Dr. Meron Getachew', specialty: 'Pediatrics', license: 'ET-MD-29654', experience: 6, location: 'Wolayita Sodo, Arada', submitted: 'Sep 27, 2026', status: 'APPROVED', reviewed: 'Oct 1, 2026' },
  { id: 'DRQ-04', name: 'Dr. Tewodros Ayele', specialty: 'General Medicine', license: 'ET-MD-28113', experience: 4, location: 'Wolayita Sodo, Merkato', submitted: 'Sep 29, 2026', status: 'REJECTED', reviewed: 'Oct 2, 2026', rejectionReason: 'The licence number on the application could not be matched to a registration on file. (Demo reason.)' },
]

// Doctors currently awaiting an admin decision. Derived from the verification
// queue above so the dashboard counters and the verification page never drift.
export const adminPendingDoctors = adminDoctorVerifications.filter(record => record.status === 'PENDING')

// Verification status filters used by the admin verification page. The first
// three mirror the built-in demo queue; the middle two are the additional
// states a doctor-submitted qualification record can be in.
export const verificationStatuses = [
  { value: 'PENDING', label: 'Pending review' },
  { value: 'SUBMITTED', label: 'Submitted' },
  { value: 'UNDER_REVIEW', label: 'Under review' },
  { value: 'CHANGES_REQUESTED', label: 'Changes requested' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'REJECTED', label: 'Rejected' },
]

// Statuses that still need an administrator (or the doctor) to act. Used so the
// "pending review" counter includes submitted, under-review and
// changes-requested records rather than only the demo PENDING state.
export const openVerificationStatuses = ['PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'CHANGES_REQUESTED']

export function buildVerificationCounts(records = []) {
  return {
    total: records.length,
    pending: records.filter(record => openVerificationStatuses.includes(record.status)).length,
    changesRequested: records.filter(record => record.status === 'CHANGES_REQUESTED').length,
    approved: records.filter(record => record.status === 'APPROVED').length,
    rejected: records.filter(record => record.status === 'REJECTED').length,
  }
}

// Patient accounts (demo).
export const adminPatients = [
  { id: 'PT-1001', name: 'Alex Morgan', email: 'alex.morgan@example.com', joined: 'Feb 14, 2026', status: 'ACTIVE' },
  { id: 'PT-1002', name: 'Mekdes Tadesse', email: 'mekdes.tadesse@example.com', joined: 'Mar 2, 2026', status: 'ACTIVE' },
  { id: 'PT-1003', name: 'Samuel Bekele', email: 'samuel.bekele@example.com', joined: 'Apr 21, 2026', status: 'ACTIVE' },
  { id: 'PT-1004', name: 'Hana Alemu', email: 'hana.alemu@example.com', joined: 'May 9, 2026', status: 'ACTIVE' },
  { id: 'PT-1005', name: 'Liya Fikru', email: 'liya.fikru@example.com', joined: 'Jun 30, 2026', status: 'ACTIVE' },
  { id: 'PT-1006', name: 'Dawit Kebede', email: 'dawit.kebede@example.com', joined: 'Aug 12, 2026', status: 'INACTIVE' },
]

// Appointments across the platform (demo).
export const adminAppointments = [
  { id: 'AP-5001', patient: 'Alex Morgan', doctor: 'Dr. Olivia Bennett', specialty: 'Cardiology', date: 'Oct 15, 2026', time: '10:30 AM', status: 'CONFIRMED' },
  { id: 'AP-5002', patient: 'Mekdes Tadesse', doctor: 'Dr. James Wilson', specialty: 'Dermatology', date: 'Oct 12, 2026', time: '02:15 PM', status: 'COMPLETED' },
  { id: 'AP-5003', patient: 'Samuel Bekele', doctor: 'Dr. Aisha Patel', specialty: 'Pediatrics', date: 'Oct 18, 2026', time: '09:00 AM', status: 'PENDING' },
  { id: 'AP-5004', patient: 'Hana Alemu', doctor: 'Dr. Daniel Kim', specialty: 'Neurology', date: 'Oct 20, 2026', time: '11:45 AM', status: 'RESCHEDULED' },
  { id: 'AP-5005', patient: 'Liya Fikru', doctor: 'Dr. Sara Ahmed', specialty: 'Dentistry', date: 'Oct 14, 2026', time: '01:00 PM', status: 'CANCELLED' },
  { id: 'AP-5006', patient: 'Dawit Kebede', doctor: 'Dr. Michael Chen', specialty: 'General Medicine', date: 'Oct 9, 2026', time: '03:30 PM', status: 'COMPLETED' },
  { id: 'AP-5007', patient: 'Alex Morgan', doctor: 'Dr. Hana Tesfaye', specialty: 'Orthopedics', date: 'Oct 25, 2026', time: '09:30 AM', status: 'COMPLETED' },
  { id: 'AP-5008', patient: 'Mekdes Tadesse', doctor: 'Dr. Olivia Bennett', specialty: 'Cardiology', date: 'Nov 3, 2026', time: '10:00 AM', status: 'CONFIRMED' },
]

// Chart series (demo). The "doctor activity" chart is derived from the real
// directory doctor statuses so it stays consistent with the public directory.
export const adminCharts = {
  appointmentsOverTime: [
    { label: 'May', value: 42 },
    { label: 'Jun', value: 58 },
    { label: 'Jul', value: 51 },
    { label: 'Aug', value: 67 },
    { label: 'Sep', value: 74 },
    { label: 'Oct', value: 69 },
  ],
  newPatients: [
    { label: 'May', value: 18 },
    { label: 'Jun', value: 24 },
    { label: 'Jul', value: 21 },
    { label: 'Aug', value: 30 },
    { label: 'Sep', value: 34 },
    { label: 'Oct', value: 28 },
  ],
  newDoctors: [
    { label: 'May', value: 2 },
    { label: 'Jun', value: 4 },
    { label: 'Jul', value: 1 },
    { label: 'Aug', value: 3 },
    { label: 'Sep', value: 5 },
    { label: 'Oct', value: 2 },
  ],
  appointmentStatus: [
    { label: 'Completed', value: 64 },
    { label: 'Confirmed', value: 28 },
    { label: 'Pending', value: 9 },
    { label: 'Cancelled', value: 6 },
    { label: 'No-show', value: 4 },
  ],
  popularSpecialties: [
    { label: 'Cardiology', value: 58 },
    { label: 'Dermatology', value: 41 },
    { label: 'Pediatrics', value: 37 },
    { label: 'Neurology', value: 26 },
    { label: 'Dentistry', value: 22 },
  ],
}

// Derive the dashboard summary numbers. Doctor counts come from the real
// directory doctor records; the rest come from the demo lists above.
export function buildAdminStats(doctors = [], totalSpecialties = adminSpecialties.length) {
  const activeDoctors = doctors.filter(doctor => doctor.status === 'AVAILABLE').length
  const unavailableDoctors = doctors.filter(doctor => doctor.status === 'UNAVAILABLE' || doctor.status === 'INACTIVE').length
  const onLeaveDoctors = doctors.filter(doctor => doctor.status === 'ON_LEAVE').length
  return {
    totalDoctors: doctors.length,
    activeDoctors,
    unavailableDoctors,
    onLeaveDoctors,
    pendingDoctors: adminPendingDoctors.length,
    totalPatients: adminPatients.length,
    totalAppointments: adminAppointments.length,
    completedAppointments: adminAppointments.filter(appointment => appointment.status === 'COMPLETED').length,
    cancelledAppointments: adminAppointments.filter(appointment => appointment.status === 'CANCELLED').length,
    totalSpecialties,
  }
}

export function buildDoctorActivity(doctors = []) {
  return [
    { label: 'Available', value: doctors.filter(doctor => doctor.status === 'AVAILABLE').length },
    { label: 'Unavailable', value: doctors.filter(doctor => doctor.status === 'UNAVAILABLE').length },
    { label: 'On leave', value: doctors.filter(doctor => doctor.status === 'ON_LEAVE').length },
    { label: 'Inactive', value: doctors.filter(doctor => doctor.status === 'INACTIVE').length },
    { label: 'Pending', value: adminPendingDoctors.length },
  ]
}
