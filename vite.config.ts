import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Relative paths, so the site also works from a subfolder such as /repo-name/.
  base: './',
  plugins: [react()],
})
