/**
 * Medidas de seguridad del acceso de administración (lado del navegador).
 * La protección real son las contraseñas y las reglas de Firestore; esto reduce el riesgo de que
 * alguien encuentre el acceso, adivine una contraseña o use una sesión olvidada abierta.
 */

/**
 * Dirección (dentro de la página) del inicio de sesión de administración.
 * No aparece en ningún botón ni enlace de la página pública: guárdala en favoritos.
 * Se puede cambiar al compilar con la variable VITE_RUTA_ACCESO (ej. en un secreto de GitHub).
 */
export const RUTA_ACCESO = '/' + String(import.meta.env.VITE_RUTA_ACCESO || 'acceso-7k4m2q').replace(/^\/+/, '');

/** Minutos sin usar el panel antes de cerrar la sesión automáticamente */
export const MINUTOS_INACTIVIDAD = 30;

export const AYUDA_CLAVE = 'Mínimo 10 caracteres, con letras y números, y que no incluya tu ID.';

/** Revisa que una contraseña de administrador sea razonablemente fuerte. Devuelve el problema o '' si está bien. */
export function problemaClave(clave: string, id: string): string {
  if (clave.length < 10) return 'La contraseña debe tener al menos 10 caracteres.';
  if (!/[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(clave) || !/\d/.test(clave)) return 'La contraseña debe combinar letras y números.';
  const idl = id.trim().toLowerCase();
  if (idl.length >= 3 && clave.toLowerCase().indexOf(idl) >= 0) return 'La contraseña no puede incluir tu ID.';
  if (/^(.)\1+$/.test(clave) || /(0123|1234|2345|3456|4567|5678|6789|abcd|qwerty|password|contrase|cinepolis|admin)/i.test(clave))
    return 'La contraseña es demasiado fácil de adivinar.';
  return '';
}

/* ───────── Bloqueo por intentos fallidos ───────── */

const CLAVE_INTENTOS = 'cpv-intentos-acceso';
const MAX_INTENTOS = 5;

interface Intentos {
  fallos: number;
  bloqueos: number;
  hasta: number;
}

function leerIntentos(): Intentos {
  try {
    const v = JSON.parse(localStorage.getItem(CLAVE_INTENTOS) || '{}');
    return { fallos: Number(v.fallos) || 0, bloqueos: Number(v.bloqueos) || 0, hasta: Number(v.hasta) || 0 };
  } catch {
    return { fallos: 0, bloqueos: 0, hasta: 0 };
  }
}

function guardarIntentos(i: Intentos) {
  try {
    localStorage.setItem(CLAVE_INTENTOS, JSON.stringify(i));
  } catch {
    /* modo privado: sin bloqueo local (Firebase también limita intentos) */
  }
}

/** Milisegundos que faltan para poder volver a intentar (0 = libre) */
export function bloqueoRestante(): number {
  return Math.max(0, leerIntentos().hasta - Date.now());
}

/** Registra un intento fallido. Cada 5 fallos bloquea el formulario 5, 10, 20… minutos (máximo 1 hora). */
export function registrarFallo(): { restantes: number; bloqueadoMs: number } {
  const i = leerIntentos();
  i.fallos++;
  let bloqueadoMs = 0;
  if (i.fallos >= MAX_INTENTOS) {
    bloqueadoMs = Math.min(60, 5 * Math.pow(2, i.bloqueos)) * 60 * 1000;
    i.hasta = Date.now() + bloqueadoMs;
    i.bloqueos++;
    i.fallos = 0;
  }
  guardarIntentos(i);
  return { restantes: MAX_INTENTOS - i.fallos, bloqueadoMs };
}

export function limpiarFallos() {
  try {
    localStorage.removeItem(CLAVE_INTENTOS);
  } catch {
    /* nada */
  }
}

/* ───────── Avisos entre pantallas ───────── */

const CLAVE_DEBIL = 'cpv-clave-debil';
const CLAVE_EXPIRADA = 'cpv-sesion-expirada';

export function marcarClaveDebil(debil: boolean) {
  try {
    if (debil) sessionStorage.setItem(CLAVE_DEBIL, '1');
    else sessionStorage.removeItem(CLAVE_DEBIL);
  } catch {
    /* nada */
  }
}

export function claveDebil(): boolean {
  try {
    return sessionStorage.getItem(CLAVE_DEBIL) === '1';
  } catch {
    return false;
  }
}

export function marcarSesionExpirada() {
  try {
    sessionStorage.setItem(CLAVE_EXPIRADA, '1');
  } catch {
    /* nada */
  }
}

/** ¿La sesión se cerró por inactividad? (se consulta una sola vez) */
export function tomarSesionExpirada(): boolean {
  try {
    const v = sessionStorage.getItem(CLAVE_EXPIRADA) === '1';
    sessionStorage.removeItem(CLAVE_EXPIRADA);
    return v;
  } catch {
    return false;
  }
}

export function haySesionExpirada(): boolean {
  try {
    return sessionStorage.getItem(CLAVE_EXPIRADA) === '1';
  } catch {
    return false;
  }
}
