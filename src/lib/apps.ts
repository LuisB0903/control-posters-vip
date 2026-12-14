/**
 * El sitio son dos apps instalables con el mismo código (ver pwa/plugin.ts):
 * la pública (/cinepolitos/) y la del panel (/<ruta secreta>/).
 */
import { RUTA_ACCESO } from './seguridad';

/** App que se está mostrando; vacío en la raíz del sitio, que solo redirige */
export const APP = (document.documentElement.getAttribute('data-app') || '') as 'cinepolitos' | 'panel' | '';

/** Raíz del sitio publicado (termina en /) */
export const RAIZ = new URL(APP ? '../' : './', window.location.origin + window.location.pathname).href;

export const URL_PUBLICA = RAIZ + 'cinepolitos/';
const URL_PANEL = RAIZ + RUTA_ACCESO + '/';

/** Desde la raíz: la dirección secreta (…/#/acceso-…) lleva al panel; todo lo demás, a la página pública */
export function redirigirDesdeRaiz() {
  const destino = window.location.hash.replace(/^#?\/*/, '').split(/[/?]/)[0];
  window.location.replace(destino === RUTA_ACCESO ? URL_PANEL : URL_PUBLICA);
}
