import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiRequestError } from '../../api/client.js'
import {
  activateAdminAccount,
  deactivateAdminAccount,
  getAdminAccounts,
} from '../../api/adminAccounts.js'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import './AdminAccounts.css'

const PAGE_SIZE = 20

function formatCreatedAt(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(date)
    : 'Not available'
}

function accountRequestError(error, fallback) {
  if (error instanceof ApiRequestError && error.status === 401) {
    return 'Your session has expired. Sign in again to manage Admin accounts.'
  }
  if (error instanceof ApiRequestError && error.status === 403) {
    return 'You do not have permission to manage Admin accounts.'
  }
  if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500) {
    return error.message || fallback
  }
  return fallback
}

function validAccountPage(result, requestedPage) {
  const { accounts, pagination } = result ?? {}
  return Array.isArray(accounts)
    && pagination?.page === requestedPage
    && pagination.limit === PAGE_SIZE
    && Number.isSafeInteger(pagination.total)
    && pagination.total >= 0
    && Number.isSafeInteger(pagination.totalPages)
    && pagination.totalPages >= 0
    && accounts.every(account => account
      && typeof account.id === 'string'
      && typeof account.name === 'string'
      && typeof account.email === 'string'
      && typeof account.status === 'string'
      && typeof account.createdAt === 'string')
}

export function AdminAccountsPage() {
  const [accounts, setAccounts] = useState([])
  const [pagination, setPagination] = useState({
    page: 1,
    limit: PAGE_SIZE,
    total: 0,
    totalPages: 0,
  })
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [feedback, setFeedback] = useState(null)
  const [processingId, setProcessingId] = useState('')
  const requestSequence = useRef(0)
  const submitting = useRef(false)

  const loadAccounts = useCallback(async (page, { showLoading = true } = {}) => {
    const requestId = ++requestSequence.current
    try {
      const result = await getAdminAccounts({ page, limit: PAGE_SIZE })
      if (!validAccountPage(result, page)) {
        throw new Error('Carepoint returned an unexpected Admin account response.')
      }
      if (requestId === requestSequence.current) {
        setListError('')
        setAccounts(result.accounts)
        setPagination(result.pagination)
      }
      return true
    } catch (error) {
      if (requestId === requestSequence.current) {
        setListError(accountRequestError(error, 'Admin accounts could not be loaded. Please try again.'))
      }
      return false
    } finally {
      if (requestId === requestSequence.current && showLoading) setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    Promise.resolve().then(() => {
      if (active) loadAccounts(pagination.page)
    })
    return () => {
      active = false
      requestSequence.current += 1
    }
  }, [loadAccounts, pagination.page])

  async function changeStatus(account, action) {
    if (submitting.current || processingId) return
    const activate = action === 'activate'
    const confirmation = activate
      ? 'Are you sure you want to activate this Admin account? The Admin will need to sign in again and complete email verification.'
      : 'Are you sure you want to deactivate this Admin account? The account will lose access and its existing sessions will be revoked.'
    if (!window.confirm(confirmation)) return

    submitting.current = true
    setProcessingId(account.id)
    setFeedback(null)
    try {
      const result = activate
        ? await activateAdminAccount(account.id)
        : await deactivateAdminAccount(account.id)
      const expectedStatus = activate ? 'active' : 'inactive'
      if (result?.account?.id !== account.id || result.account.status !== expectedStatus) {
        throw new Error('Carepoint returned an unexpected account status.')
      }

      setAccounts(current => current.map(item => (
        item.id === account.id ? { ...item, status: result.account.status } : item
      )))
      setFeedback({
        type: 'success',
        text: `${account.name} was ${activate ? 'activated' : 'deactivated'}.`,
      })
      await loadAccounts(pagination.page, { showLoading: false })
    } catch (error) {
      setFeedback({
        type: 'error',
        text: accountRequestError(error, `Carepoint could not ${action} this Admin account. Please try again.`),
      })
    } finally {
      submitting.current = false
      setProcessingId('')
    }
  }

  const totalPages = Math.max(1, pagination.totalPages)

  return <div className="patient-dashboard admin-dashboard admin-accounts-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="accounts" />
      <main className="patient-dashboard-main" aria-labelledby="admin-accounts-title">
        <div className="patient-dashboard-heading">
          <div>
            <span className="patient-overline">SUPER ADMINISTRATION</span>
            <h1 id="admin-accounts-title">Admin Accounts</h1>
            <p>Review registered Admin accounts and manage their access to Carepoint.</p>
          </div>
        </div>

        <section className="admin-accounts-card" aria-label="Registered Admin accounts">
          <div className="admin-accounts-card-heading">
            <div className="admin-accounts-heading-icon"><AdminIcon name="users" /></div>
            <div>
              <h2>Registered Admins</h2>
              <p>{pagination.total} {pagination.total === 1 ? 'account' : 'accounts'} total</p>
            </div>
          </div>

          {feedback && <p className={`admin-accounts-feedback ${feedback.type}`} role={feedback.type === 'error' ? 'alert' : 'status'}>{feedback.text}</p>}
          {listError && <div className="admin-accounts-list-error" role="alert">
            <p>{listError}</p>
            <button type="button" onClick={() => {
              setLoading(true)
              loadAccounts(pagination.page)
            }}>Try again</button>
          </div>}

          {loading
            ? <div className="admin-accounts-state" role="status" aria-live="polite">
              <span className="auth-spinner" aria-hidden="true" />
              <p>Loading Admin accounts…</p>
            </div>
            : !listError && accounts.length === 0
              ? <div className="admin-accounts-state admin-accounts-empty" role="status">
                <span className="admin-accounts-empty-icon"><AdminIcon name="users" size={23} /></span>
                <h3>No Admin accounts yet</h3>
                <p>Registered Admin accounts will appear here.</p>
              </div>
              : !listError && <>
                <div className="admin-accounts-table-wrap">
                  <table className="admin-accounts-table">
                    <thead>
                      <tr>
                        <th scope="col">Admin</th>
                        <th scope="col">Status</th>
                        <th scope="col">Created</th>
                        <th scope="col"><span className="visually-hidden">Account action</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {accounts.map(account => <tr key={account.id}>
                        <td data-label="Admin">
                          <span className="admin-account-name">{account.name}</span>
                          <span className="admin-account-email">{account.email}</span>
                        </td>
                        <td data-label="Status">
                          <span className={`admin-account-status ${account.status === 'active' ? 'active' : account.status === 'inactive' ? 'inactive' : 'other'}`}>
                            <i aria-hidden="true" />
                            {account.status === 'active'
                              ? 'Active'
                              : account.status === 'inactive'
                                ? 'Inactive'
                                : account.status.replaceAll('_', ' ')}
                          </span>
                        </td>
                        <td data-label="Created">{formatCreatedAt(account.createdAt)}</td>
                        <td data-label="Action">
                          {account.status === 'active' || account.status === 'inactive'
                            ? <button
                              className={`admin-account-action ${account.status === 'active' ? 'deactivate' : 'activate'}`}
                              type="button"
                              onClick={() => changeStatus(account, account.status === 'active' ? 'deactivate' : 'activate')}
                              disabled={Boolean(processingId)}
                              aria-busy={processingId === account.id}
                            >
                              {processingId === account.id
                                ? 'Updating…'
                                : account.status === 'active' ? 'Deactivate' : 'Activate'}
                            </button>
                            : <span className="admin-account-no-action">Not available</span>}
                        </td>
                      </tr>)}
                    </tbody>
                  </table>
                </div>
                <div className="admin-accounts-pagination" aria-label="Account list pagination">
                  <span>Page {pagination.page} of {totalPages}</span>
                  <div>
                    <button
                      type="button"
                      onClick={() => {
                        setLoading(true)
                        setPagination(current => ({ ...current, page: current.page - 1 }))
                      }}
                      disabled={pagination.page <= 1 || Boolean(processingId)}
                      aria-label="Previous page"
                    >Previous</button>
                    <button
                      type="button"
                      onClick={() => {
                        setLoading(true)
                        setPagination(current => ({ ...current, page: current.page + 1 }))
                      }}
                      disabled={pagination.page >= pagination.totalPages || Boolean(processingId)}
                      aria-label="Next page"
                    >Next</button>
                  </div>
                </div>
              </>}
        </section>
      </main>
    </div>
  </div>
}

export default AdminAccountsPage
