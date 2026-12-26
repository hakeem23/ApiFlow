import { createRoot } from 'react-dom/client'
import '@xyflow/react/dist/style.css'
import './styles.css'
import { App } from './App'
import { init } from './store'

void init().then(() => createRoot(document.getElementById('root')!).render(<App />))
