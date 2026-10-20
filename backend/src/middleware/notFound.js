// Unknown-route fallback. Any API request that no route matched ends here and
// gets a JSON 404 instead of an HTML error page.
export default function notFoundHandler(req, res) {
  res.status(404).json({
    error: 'Not Found',
    message: `Cannot ${req.method} ${req.originalUrl}`,
  })
}
