import createApp from './app.js'

// Load `.env` from the backend folder when it exists. Using the runtime's
// built-in loader keeps the dependency list down to Express.
try {
  process.loadEnvFile()
} catch {
  // No .env file (normal on a fresh clone) — fall back to the defaults below.
}

const port = Number.parseInt(process.env.PORT ?? '', 10) || 5050

const app = createApp()

const server = app.listen(port, () => {
  console.log(`Carepoint backend listening on http://localhost:${port}`)
  console.log(`Health check: http://localhost:${port}/api/health`)
})

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Set a free PORT in backend/.env and retry.`)
  } else {
    console.error(error)
  }
  process.exit(1)
})
