import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Solo este equipo: abierto a la red, el servidor de desarrollo entrega cualquier archivo de la carpeta.
  // Para probar desde el celular: npm run dev -- --host
  server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/SupaBase.txt', '**/data/**'] } },
})
