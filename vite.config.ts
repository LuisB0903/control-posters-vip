import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { dosApps, leerRutaAcceso } from './pwa/plugin';

export default defineConfig(({ mode }) => {
  const rutaAcceso = leerRutaAcceso(loadEnv(mode, process.cwd(), 'VITE_').VITE_RUTA_ACCESO);
  return {
    plugins: [react(), dosApps(rutaAcceso)],
    // base './' hace que funcione en GitHub Pages sin importar el nombre del repositorio
    base: './',
    define: { 'import.meta.env.VITE_RUTA_ACCESO': JSON.stringify(rutaAcceso) },
    build: {
      target: 'es2019', // compatible con navegadores algo antiguos
      chunkSizeWarningLimit: 2500,
    },
  };
});
