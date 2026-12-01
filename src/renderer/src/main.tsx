import React from 'react'
import ReactDOM from 'react-dom/client'
import './theme/hextech.css'
import { App } from './App'

if (typeof window !== 'undefined' && window.location.hash === '#mini') {
  document.documentElement.classList.add('hud-mode')
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
