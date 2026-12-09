import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173, // <-- Forzamos a que SIEMPRE use el 5173
    strictPort: true, // <-- Si está ocupado, se detiene y avisa
  }
})