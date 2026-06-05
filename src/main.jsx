import { StrictMode, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App, { ApiKeyGate } from './App.jsx'

function Root() {
  const [apiKey, setApiKey] = useState(() => sessionStorage.getItem('pl_key') || '');

  const handleKey = (key) => {
    sessionStorage.setItem('pl_key', key);
    setApiKey(key);
  };

  if (!apiKey) return <ApiKeyGate onKey={handleKey} />;
  return <App apiKey={apiKey} onResetKey={() => { sessionStorage.removeItem('pl_key'); setApiKey(''); }} />;
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
