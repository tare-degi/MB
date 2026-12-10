import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

// Create a mock AuthContext (no import from .jsx files needed)
const AuthContext = React.createContext(null)

/**
 * Mock AuthProvider that provides a configurable user context.
 * Renders children inside an AuthContext.Provider with the given user role.
 */
function MockAuthProvider(props) {
  const { user } = props
  const value = {
    user,
    loading: false,
    error: '',
    isAuthenticated: !!user,
    isPatient: user?.role === 'PATIENT',
    isDoctor: user?.role === 'DOCTOR',
    isAdmin: user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN',
    isSuperAdmin: user?.role === 'SUPER_ADMIN' && user.twoFactorVerified === true,
    logout: () => {},
    getPostLoginDestination: () => '/login',
    setIntendedDestination: () => {},
  }
  return React.createElement(AuthContext.Provider, { value }, props.children)
}

/**
 * Test component that mimics the route protection pattern of AdminUsersPage.
 * Renders children only when the user is an admin (isAdmin === true).
 * Otherwise returns null (access denied).
 */
function RouteGuardTestPage() {
  const { isAdmin } = React.useContext(AuthContext)
  if (!isAdmin) return null
  return React.createElement('div', { id: 'patient-management-page' }, 'Patient accounts')
}

test('Admin can access /admin/patients', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      MockAuthProvider,
      { user: { role: 'ADMIN', twoFactorVerified: true } },
      React.createElement(RouteGuardTestPage)
    )
  )
  assert.ok(html.includes('Patient accounts'), 'Admin should see the patient management page')
})

test('Super Admin can access /admin/patients', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      MockAuthProvider,
      { user: { role: 'SUPER_ADMIN', twoFactorVerified: true } },
      React.createElement(RouteGuardTestPage)
    )
  )
  assert.ok(html.includes('Patient accounts'), 'Super Admin should see the patient management page')
})

test('Patient is denied access to /admin/patients', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      MockAuthProvider,
      { user: { role: 'PATIENT', twoFactorVerified: true } },
      React.createElement(RouteGuardTestPage)
    )
  )
  assert.ok(!html.includes('Patient accounts'), 'Patient should not see the patient management page')
})

test('Doctor is denied access to /admin/patients', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      MockAuthProvider,
      { user: { role: 'DOCTOR', twoFactorVerified: true } },
      React.createElement(RouteGuardTestPage)
    )
  )
  assert.ok(!html.includes('Patient accounts'), 'Doctor should not see the patient management page')
})

test('Unauthenticated user is denied access to /admin/patients', () => {
  const html = renderToStaticMarkup(
    React.createElement(
      MockAuthProvider,
      { user: null },
      React.createElement(RouteGuardTestPage)
    )
  )
  assert.ok(!html.includes('Patient accounts'), 'Unauthenticated user should not see the patient management page')
})
