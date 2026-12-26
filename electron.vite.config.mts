import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// The licenses of bundled libraries, which have to ship with the app.
const build = { license: { fileName: 'licenses.md' } }

export default defineConfig({
  main: { build },
  preload: {},
  renderer: { build, plugins: [react()] }
})
