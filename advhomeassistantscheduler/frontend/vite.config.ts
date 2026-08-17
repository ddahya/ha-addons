// /addons/scheduler_unified/frontend/vite.config.ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  // --- THIS IS THE CRITICAL FIX ---
  // Change base from '/' to './' to enable relative asset paths for Ingress.
  base: './', 
  build: {
    // It's good practice to ensure the output directory is predictable.
    // Vite defaults to 'dist', which is fine. This line is optional.
    outDir: 'dist' 
  }
})