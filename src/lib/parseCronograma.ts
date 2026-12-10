/**
 * Interpreta lo leído del "Cronograma de Punto de Venta".
 *
 * El PDF trae dos tipos de contenido y los dos se convierten a "líneas" con su posición en la página:
 *  - Texto real (material impreso, material digital, lobby, comunicación interna): se lee exacto.
 *  - Imágenes con las listas de películas (estrenos, cajas de luz, standees, banners, prioridades…): se leen con OCR.
 *
 * Con la posición se separan columnas (standees y banners van lado a lado) y se sabe a qué
 * encabezado pertenece cada renglón aunque el OCR los mezcle.
 */
import type { OtroMaterial } from '../types';
import { similitud } from './texto';

export interface Linea {
  pag: number;
  /** parte de arriba del renglón, en puntos de la página */
  y: number;
  x0: number;
  x1: number;
  /** alto aproximado de la letra, en puntos */
  alto: number;
  texto: string;
  /** confianza 0-100 (el texto real del PDF siempre es 100) */
  conf: number;
  fuente: 'texto' | 'ocr';
  /** ancho de la página (para tolerancias) */
  anchoPag: number;
}

export type ClaveLista =
  | 'estrenos'
  | 'prioridadesVip'
  | 'apoyo'
  | 'garantia'
  | 'lobbyPasillos'
  | 'standees'
  | 'banners'
  | 'cajasTaquilla';

export interface ItemLeido {
  texto: string;
  conf: number;
  numero: number | null;
}

export type ListasLeidas = Record<ClaveLista, ItemLeido[]>;

export const NOMBRE_LISTA: Record<ClaveLista, string> = {
  estrenos: 'Semana de estrenos',
  prioridadesVip: 'Prioridades VIP',
  apoyo: 'Apoyo especial',
  garantia: 'Garantía Cinépolis',
  lobbyPasillos: 'Cajas de luz lobby y pasillos',
  standees: 'Standees básicos',
  banners: 'Banners',
  cajasTaquilla: 'Cajas de luz taquilla',
};

type Seccion = ClaveLista | null;

export function sinAcentos(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function mayus(s: string): string {
  return sinAcentos(s).toUpperCase();
}

function letras(s: string): string {
  return s.replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü]/g, '');
}

/** Encabezado de una lista. undefined = no es encabezado; null = encabezado de algo que no nos interesa */
function detectarEncabezado(texto: string): Seccion | undefined {
  const l = mayus(texto).replace(/^[^A-Z0-9]+/, '').replace(/\s+/g, ' ');
  if (l.startsWith('STANDEES BASICOS')) return 'standees';
  if (l.startsWith('SEMANA DE ESTRENOS')) return 'estrenos';
  if (l.indexOf('TAQUILLA O CARTELERA') >= 0) return 'cajasTaquilla';
  if (l.indexOf('LOBBY Y PASILLOS') >= 0 || l.indexOf('LOBEY Y PASILLOS') >= 0) return 'lobbyPasillos';
  if (l.indexOf('APOYO ESPECIAL') >= 0 || l.startsWith('PELICULAS CON')) return 'apoyo';
  if (l.startsWith('GARANTIA CINEPOLIS')) return 'garantia';
  if (l.startsWith('PRIORIDADES') || l.startsWith('PRIQRIDADES')) return 'prioridadesVip';
  if (l === 'BANNERS' || l === 'BANNER') return 'banners';
  if (
    l.startsWith('MATERIAL IMPRESO') ||
    l.startsWith('MATERIAL DIGITAL') ||
    l.startsWith('CAJA DE LUZ JUNTO') ||
    l === 'COLOCACION EN CAJAS DE LUZ' ||
    /^ESPACIO \d/.test(l) ||
    /^POSTERS ?-? ?PROXIMAMENTE/.test(l) ||
    l.startsWith('IMPORTANTE') ||
    l.startsWith('DIRECTORIO') ||
    l.startsWith('COMUNICACION INTERNA') ||
    l === 'LOBBY'
  )
    return null;
  return undefined;
}

/** ¿Empieza con número de lista ("1.", "12 ", "8B.")? */
const RE_NUMERO = /^(\d{1,2})[A-Za-z]?\s*[.,)]\s*|^(\d{1,2})\s+(?=[A-Za-zÁÉÍÓÚÑ¿¡])/;

/** Rótulo o instrucción: casi todo en mayúsculas (ej. "SEMANA 50: SOLO COLOCAR ESTOS STANDEES") */
function esRotulo(texto: string): boolean {
  if (RE_NUMERO.test(texto.trim())) return false;
  const le = letras(texto);
  if (le.length < 3) return true;
  const may = le.replace(/[^A-ZÁÉÍÓÚÑÜ]/g, '').length;
  const palabras = texto.trim().split(/\s+/).length;
  return may / le.length > 0.85 && (palabras >= 2 || le.length >= 8);
}

/** Corrige confusiones típicas del OCR dentro de palabras */
function corregirOcr(s: string): string {
  return s
    .replace(/\b0(?=[a-záéíóúñ]{2})/g, 'O') // "0me" → "Ome"
    .replace(/\b5(?=[a-záéíóúñ]{2})/g, 'S') // "5hrek" → "Shrek"
    .replace(/^\|(?=\s)/, 'I') // "| Play Rocky" → "I Play Rocky"
    .replace(/^0(?=[A-ZÁÉÍÓÚÑ])/, '') // "0Otra mujer" (número mal leído pegado) → "Otra mujer"
    .replace(/\s{2,}/g, ' ');
}

/** Quita viñetas, numeración y basura del inicio/fin de un renglón de lista */
function limpiarItem(linea: string, listaNumerada: boolean): { texto: string; numero: number | null } {
  let s = linea.trim();
  let numero: number | null = null;
  const m = s.match(RE_NUMERO);
  if (m) {
    numero = parseInt(m[1] || m[2], 10);
    s = s.slice(m[0].length);
  } else if (listaNumerada) {
    // número mal leído: "E.Josephine", "£.La Eterna", "172 .Miércoles"
    const g = s.match(/^[0-9A-Z£$§&%]{1,3}\s*[.,]\s*(?=[A-Za-zÁÉÍÓÚÑ¿¡0-9])/);
    if (g) s = s.slice(g[0].length);
  }
  // viñetas: "•", "*", "»", "«", "e ", "s " (así lee el OCR los puntos de lista)
  s = s.replace(/^[a-z](?=\s+[A-ZÁÉÍÓÚÑ¿¡|0-9])\s+/, '');
  s = s.replace(/^[\s+•*·»«■▪●\-–—~:;.,'"`]+/, '');
  s = corregirOcr(s);
  s = s.replace(/^[\s|]+/, '');
  // basura de un solo carácter al final ("Banco á", "Magnolias W")
  s = s.replace(/\s+[^\s\d]$/, '');
  s = s.replace(/[\s.,;:|\-–—_=]+$/, '');
  return { texto: s.trim(), numero };
}

interface Ancla {
  x0: number;
  x1: number;
  seccion: Seccion;
}

/**
 * A qué sección pertenece un renglón según su posición: se busca hacia arriba el encabezado
 * (o instrucción) de la misma columna. Un encabezado que está encima del renglón (se traslapa
 * horizontalmente) lo "tapa" aunque no esté alineado; uno que está en otra columna se ignora.
 */
function seccionPorPosicion(anclas: Ancla[], l: Linea): Seccion | undefined {
  const tol = Math.max(12, l.anchoPag * 0.08);
  for (let i = anclas.length - 1; i >= 0; i--) {
    const a = anclas[i];
    const alineado = a.x0 <= l.x0 + tol;
    const encima = a.x0 <= l.x1 && a.x1 >= l.x0;
    if (alineado || encima) return a.seccion;
  }
  return anclas.length ? anclas[anclas.length - 1].seccion : undefined;
}

/** Orden de lectura: página, renglón (por el centro, más estable que la parte de arriba) y columna */
function ordenar(lineas: Linea[]): Linea[] {
  const cy = (l: Linea) => l.y + l.alto / 2;
  return lineas
    .slice()
    .sort((a, b) => a.pag - b.pag || (Math.abs(cy(a) - cy(b)) < Math.min(a.alto, b.alto) * 0.5 ? a.x0 - b.x0 : cy(a) - cy(b)));
}

/** Descarta basura del OCR ("Lo 63 “4 2 19 m UN M4"): casi ninguna palabra real */
function pareceTitulo(s: string): boolean {
  const toks = s.split(/\s+/).filter(Boolean);
  if (!toks.length) return false;
  const reales = toks.filter((t) => letras(t).length >= 3).length;
  return reales / toks.length >= 0.4;
}

export function listasVacias(): ListasLeidas {
  return {
    estrenos: [],
    prioridadesVip: [],
    apoyo: [],
    garantia: [],
    lobbyPasillos: [],
    standees: [],
    banners: [],
    cajasTaquilla: [],
  };
}

/** Separa las listas de películas a partir de las líneas (texto + OCR) con posición */
export function parseListas(lineasEntrada: Linea[]): { listas: ListasLeidas; avisos: string[] } {
  const lineas = ordenar(lineasEntrada);
  const crudos: Record<ClaveLista, { l: Linea; texto: string }[]> = {
    estrenos: [],
    prioridadesVip: [],
    apoyo: [],
    garantia: [],
    lobbyPasillos: [],
    standees: [],
    banners: [],
    cajasTaquilla: [],
  };

  let pag = -1;
  let anclas: Ancla[] = [];
  let ultimaSeccion: Seccion = null;

  for (const l of lineas) {
    const texto = l.texto.trim();
    if (!texto) continue;
    const m = mayus(texto);
    if (m.indexOf('CRONOGRAMA') >= 0 || m.indexOf('FILE:') >= 0 || /^\d+\/\d+$/.test(texto)) continue;
    if (l.pag !== pag) {
      pag = l.pag;
      anclas = [];
    }

    const enc = detectarEncabezado(texto);
    if (enc !== undefined) {
      anclas.push({ x0: l.x0, x1: l.x1, seccion: enc });
      ultimaSeccion = enc;
      continue;
    }
    const pos = seccionPorPosicion(anclas, l);
    const seccion: Seccion = pos === undefined ? ultimaSeccion : pos;

    if (esRotulo(texto)) {
      // instrucción bajo un encabezado ("COLOCAR LOS ESTRENOS…"): extiende la sección a su ancho
      if (letras(texto).length >= 6) anclas.push({ x0: l.x0, x1: l.x1, seccion });
      continue;
    }
    if (!seccion) continue;
    if (letras(texto).length < 3) continue;
    crudos[seccion].push({ l, texto });
  }

  const listas = listasVacias();
  const avisos: string[] = [];
  (Object.keys(crudos) as ClaveLista[]).forEach((k) => {
    const lista = crudos[k];
    if (!lista.length) return;
    const numerados = lista.filter((x) => RE_NUMERO.test(x.texto.trim())).length;
    const listaNumerada = numerados >= Math.max(2, lista.length * 0.5);
    // renglones "basura" del OCR: lejos de la columna de la lista
    const xs = lista.map((x) => x.l.x0).sort((a, b) => a - b);
    const xMed = xs[Math.floor(xs.length / 2)];
    const tolX = Math.max(15, lista[0].l.anchoPag * 0.06);
    const vistos = new Set<string>();
    for (const { l, texto } of lista) {
      if (Math.abs(l.x0 - xMed) > tolX) continue;
      const { texto: limpio, numero } = limpiarItem(texto, listaNumerada);
      if (letras(limpio).length < 3) continue;
      if (l.fuente === 'ocr' && numero === null && (l.conf < 40 || !pareceTitulo(limpio))) continue;
      if (l.fuente === 'ocr' && !pareceTitulo(limpio) && l.conf < 80) continue;
      const clave = mayus(limpio).replace(/[^A-Z0-9]/g, '');
      if (vistos.has(clave)) continue;
      vistos.add(clave);
      listas[k].push({ texto: limpio, conf: Math.round(l.conf), numero });
    }
    // números que faltan en una lista numerada ("1, 2, 4…" → falta el 3)
    if (listaNumerada) {
      const nums = listas[k].map((x) => x.numero).filter((n): n is number => n !== null && n <= 40);
      const max = nums.length ? Math.max(...nums) : 0;
      if (max > listas[k].length) {
        avisos.push(NOMBRE_LISTA[k] + ': la lista llega al número ' + max + ' pero solo se leyeron ' + listas[k].length + ' títulos. Revisa si falta alguno.');
      }
    }
  });
  corregirConOtrasListas(listas);
  return { listas, avisos };
}

/**
 * Los títulos borrosos se corrigen con el mismo título leído con claridad en otra lista
 * (ej. "El Carrousel Mágico de Monkoy" en estrenos → "El carrusel mágico de Monkey" de standees).
 */
function corregirConOtrasListas(listas: ListasLeidas, extras: string[] = []) {
  const dicc: { texto: string; conf: number }[] = [];
  (Object.keys(listas) as ClaveLista[]).forEach((k) => listas[k].forEach((it) => it.conf >= 88 && dicc.push({ texto: it.texto, conf: it.conf })));
  extras.forEach((t) => dicc.push({ texto: t, conf: 100 }));
  (Object.keys(listas) as ClaveLista[]).forEach((k) =>
    listas[k].forEach((it) => {
      if (it.conf >= 88) return;
      let mejor: { texto: string; conf: number; s: number } | null = null;
      for (const d of dicc) {
        const sc = similitud(it.texto, d.texto);
        if (sc >= 0.75 && (!mejor || sc > mejor.s)) mejor = { ...d, s: sc };
      }
      if (mejor && mejor.texto !== it.texto) {
        it.texto = mejor.texto;
        it.conf = Math.max(it.conf, Math.min(90, Math.round(mejor.s * 100)));
      }
    }),
  );
}

/* ════════════ Otros materiales (texto real del PDF) ════════════ */

const IGNORAR_OTROS = [
  /^VIP$/,
  /^ORDEN DE PROGRAMACION/,
  /^ESPACIO \d/,
  /^SIN MARCAR/,
  /CRONOGRAMA/,
  /^FILE:/,
  /^\d+\/\d+$/,
  /^CINEPOLIS MEDIA/,
  /^\d{1,2}\/\d{1,2}\/\d{2,4}/,
];

function esMayus(s: string): boolean {
  const le = letras(s);
  if (le.length < 3) return false;
  return le.replace(/[^A-ZÁÉÍÓÚÑÜ]/g, '').length / le.length > 0.85;
}

/** "3. Lanzamiento: Icee Tajín — Cuadro vinil (pmoralesa)" → texto + responsable */
function itemImpreso(s: string): { texto: string; responsable: string } {
  let t = s.trim().replace(/^\d{1,2}\.\s*/, '');
  let responsable = '';
  const m = t.match(/\(([a-z0-9._-]+)\)\s*$/i);
  if (m) {
    responsable = m[1];
    t = t.slice(0, m.index).trim();
  }
  return { texto: t, responsable };
}

/** Junta pedazos de texto del mismo renglón que el PDF guardó por separado ("Frapp" + "é") */
function unirFragmentos(lineas: Linea[]): Linea[] {
  const res: Linea[] = [];
  for (const l of lineas) {
    const u = res[res.length - 1];
    if (u && u.pag === l.pag && Math.abs(u.y - l.y) < 1.5 && l.x0 >= u.x1 - 1 && l.x0 - u.x1 < l.alto * 0.6) {
      const pegado = l.x0 - u.x1 < l.alto * 0.15;
      res[res.length - 1] = { ...u, x1: l.x1, texto: u.texto + (pegado ? '' : ' ') + l.texto };
    } else res.push({ ...l });
  }
  return res;
}

/**
 * Material impreso y digital por área (taquilla, caja de luz, lobby, comunicación interna…).
 * Se usa como checklist de la semana; no lo mueve el sugeridor.
 */
export function parseOtros(lineasEntrada: Linea[]): { otros: OtroMaterial[]; periodo: string } {
  const lineas = unirFragmentos(ordenar(lineasEntrada.filter((l) => l.fuente === 'texto')));
  const otros: OtroMaterial[] = [];
  let area = 'General';
  let seccion = '';
  let modo: 'impreso' | 'digital' | null = null;
  let periodo = '';
  let pies: Linea[] = []; // pies de foto del material digital (en varias líneas)

  const vaciarPies = () => {
    if (!pies.length) return;
    // agrupa fragmentos cercanos (misma columna, renglones seguidos)
    const grupos: Linea[][] = [];
    for (const p of pies) {
      const cx = (p.x0 + p.x1) / 2;
      const g = grupos.find((gr) => {
        const u = gr[gr.length - 1];
        return u.pag === p.pag && Math.abs((u.x0 + u.x1) / 2 - cx) < 40 && p.y - u.y > 0 && p.y - u.y < u.alto * 1.8;
      });
      if (g) g.push(p);
      else grupos.push([p]);
    }
    for (const g of grupos) {
      const t = g.map((x) => x.texto.trim()).join(' ').replace(/\s+/g, ' ').replace(/(\S)\s+(?=[éáíóú]\b)/g, '$1');
      const sinPrefijo = t.replace(/^Animaci[oó]n en plasma\s*[—-]\s*/i, '').trim();
      if (letras(sinPrefijo).length < 2) continue;
      otros.push({ area, seccion, tipo: 'digital', texto: t, responsable: '', hecho: false });
    }
    pies = [];
  };

  for (const l of lineas) {
    const texto = l.texto.trim();
    if (!texto || texto === '§') continue;
    const m = mayus(texto);
    if (IGNORAR_OTROS.some((re) => re.test(m))) continue;
    if (/^PERIODO\b/.test(m)) {
      if (!periodo) periodo = texto;
      continue;
    }
    // pie de foto del material digital: letra chica
    if (modo === 'digital' && l.alto < 7.6) {
      pies.push(l);
      continue;
    }
    if (m.startsWith('MATERIAL IMPRESO')) {
      vaciarPies();
      modo = 'impreso';
      continue;
    }
    if (m.startsWith('MATERIAL DIGITAL')) {
      vaciarPies();
      modo = 'digital';
      continue;
    }
    if (esMayus(texto) && !/^\d/.test(texto)) {
      vaciarPies();
      area = texto.replace(/\s+/g, ' ');
      seccion = '';
      modo = null;
      continue;
    }
    if (modo === 'impreso' && texto.indexOf('—') >= 0) {
      const { texto: t, responsable } = itemImpreso(texto);
      otros.push({ area, seccion, tipo: 'impreso', texto: t, responsable, hecho: false });
      continue;
    }
    if (modo === 'impreso' && otros.length && /^[a-záéíóúñ(]/.test(texto)) {
      // continuación de un renglón largo
      const u = otros[otros.length - 1];
      const { texto: t, responsable } = itemImpreso(u.texto + ' ' + texto);
      u.texto = t;
      if (responsable) u.responsable = responsable;
      continue;
    }
    // subtítulo en minúsculas: "Periódicos murales (sección Cumpleaños)", "Tríptico de información".
    // Dentro del material digital es la audiencia ("Todos los cines") y se sigue en modo digital.
    vaciarPies();
    seccion = texto;
    if (modo !== 'digital') modo = null;
  }
  vaciarPies();
  return { otros, periodo };
}

/* ════════════ Semana ════════════ */

/** "Cronograma_VIP___SEM_46.pdf" → 46 */
export function semanaDeNombre(nombre: string): number | null {
  const m = nombre.match(/SEM[\s_-]*(\d{1,2})/i);
  return m ? parseInt(m[1], 10) : null;
}

/**
 * Semana escrita dentro del cronograma ("SEMANA 50: SOLO COLOCAR ESTOS STANDEES").
 * Ojo: el "v50" del nombre del archivo HTML es la versión de la plantilla, no la semana.
 */
export function semanaDeLineas(lineas: Linea[]): number | null {
  for (const l of lineas) {
    const m = mayus(l.texto).match(/SEMANA\s+(\d{1,2})\s*:\s*SOLO/);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= 53) return n;
    }
  }
  return null;
}

/** Texto plano para revisar lo que se leyó */
export function textoDeLineas(lineas: Linea[]): string {
  let pag = 0;
  const partes: string[] = [];
  for (const l of ordenar(lineas)) {
    if (l.pag !== pag) {
      pag = l.pag;
      partes.push('\n── Página ' + pag + ' ──');
    }
    partes.push((l.fuente === 'ocr' ? '[OCR ' + Math.round(l.conf) + '] ' : '') + l.texto);
  }
  return partes.join('\n').trim();
}
