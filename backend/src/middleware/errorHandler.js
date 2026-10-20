// Centralized error handler. Must keep the four-argument signature so Express
// recognises it as an error middleware.
//
// Client errors (4xx) echo their own message; anything else is logged for the
// developer and reported as a generic 500 so internal details never leak out.
export default function errorHandler(err, req, res, next) {
  const status =
    Number.isInteger(err?.status) && err.status >= 400 && err.status < 600
      ? err.status
      : 500
  const isServerError = status >= 500

  if (isServerError) {
    console.error(err)
  }

  res.status(status).json({
    error: isServerError ? 'Internal Server Error' : err.message || 'Request failed',
  })
}
