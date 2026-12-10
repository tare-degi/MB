import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/dashboard-shell.css'
import App from './App.jsx'
import { SpecialtiesProvider } from './context/SpecialtiesContext.jsx'
import { DoctorsProvider } from './context/DoctorsContext.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <SpecialtiesProvider>
      <DoctorsProvider>
        <App />
      </DoctorsProvider>
    </SpecialtiesProvider>
  </StrictMode>,
)
