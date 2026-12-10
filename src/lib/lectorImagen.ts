/**
 * Partes "puras" del lector del cronograma (no usan el navegador, se pueden probar en Node):
 *  - Ubicar el texto real y las imágenes grandes de cada página del PDF.
 *  - Limpiar las imágenes (borrar miniaturas de pósters) antes del OCR.
 *  - Combinar varias lecturas del OCR y releer renglón por renglón lo dudoso.
 */
import type { Linea } from './parseCronograma';

export interface ImagenRGBA {
  w: number;
  h: number;
  px: Uint8ClampedArray | Uint8Array;
}

export interface PalabraOcr {
  texto: string;
  conf: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LineaOcr {
  palabras: PalabraOcr[];
}

/**
 * Lee una imagen con OCR. La imagen se agranda `escala` veces antes de leer; las coordenadas que
 * regresa deben estar en pixeles de la imagen SIN agrandar.
 * modo 'bloque' = página/bloque con varias líneas; 'linea' = un solo renglón.
 */
export type MotorOcr = (img: ImagenRGBA, escala: number, modo: 'bloque' | 'linea') => Promise<LineaOcr[]>;

/** Dónde está una imagen dentro de la página, en puntos */
export interface Colocacion {
  pag: number;
  x: number;
  y: number;
  ancho: number;
  alto: number;
  anchoPag: number;
  altoPag: number;
}

/* ════════════ Texto real y posición de imágenes (pdf.js) ════════════ */

interface ItemTextoPdf {
  str?: string;
  transform?: number[];
  width?: number;
}

/** Convierte el texto real de una página en líneas con posición */
export function lineasDeTexto(items: unknown[], altoPag: number, anchoPag: number, pag: number): Linea[] {
  const r: Linea[] = [];
  for (const it of items as ItemTextoPdf[]) {
    if (typeof it.str !== 'string' || !it.str.trim() || !it.transform) continue;
    const t = it.transform;
    const alto = Math.hypot(t[2], t[3]) || 8;
    const x0 = t[4];
    const base = altoPag - t[5];
    r.push({
      pag,
      y: base - alto,
      x0,
      x1: x0 + (it.width || it.str.length * alto * 0.5),
      alto,
      texto: it.str,
      conf: 100,
      fuente: 'texto',
      anchoPag,
    });
  }
  return r;
}

/** Operaciones de pdf.js que se necesitan (se pasan para no depender del módulo aquí) */
export interface OpsPdf {
  save: number;
  restore: number;
  transform: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
  paintJpegXObject?: number;
}

export interface RectImagen {
  x: number;
  y: number;
  ancho: number;
  alto: number;
  /** id de la imagen dentro del PDF (para sacar sus pixeles originales) */
  nombre: string | null;
}

/** Rectángulos (en puntos, desde arriba) donde se dibuja cada imagen de la página */
export function imagenesDePagina(
  lista: { fnArray: number[]; argsArray: unknown[][] },
  ops: OpsPdf,
  altoPag: number,
): RectImagen[] {
  const res: RectImagen[] = [];
  const pila: number[][] = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const mul = (a: number[], b: number[]) => [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ];
  for (let k = 0; k < lista.fnArray.length; k++) {
    const fn = lista.fnArray[k];
    if (fn === ops.save) pila.push(ctm);
    else if (fn === ops.restore) ctm = pila.pop() || [1, 0, 0, 1, 0, 0];
    else if (fn === ops.transform) ctm = mul(ctm, lista.argsArray[k] as number[]);
    else if (fn === ops.paintImageXObject || fn === ops.paintInlineImageXObject || (ops.paintJpegXObject && fn === ops.paintJpegXObject)) {
      // la imagen ocupa el cuadro unitario transformado por la matriz actual
      const xs = [ctm[4], ctm[0] + ctm[4], ctm[2] + ctm[4], ctm[0] + ctm[2] + ctm[4]];
      const ys = [ctm[5], ctm[1] + ctm[5], ctm[3] + ctm[5], ctm[1] + ctm[3] + ctm[5]];
      const x = Math.min(...xs);
      const yAbajo = Math.min(...ys);
      const ancho = Math.max(...xs) - x;
      const alto = Math.max(...ys) - yAbajo;
      const a0 = lista.argsArray[k] && lista.argsArray[k][0];
      res.push({ x, y: altoPag - yAbajo - alto, ancho, alto, nombre: typeof a0 === 'string' ? a0 : null });
    }
  }
  return res;
}

/**
 * Imágenes que pueden traer listas: anchas (casi todo el ancho de la página) y no muy bajitas.
 * Se omite el "Directorio de responsables" (es una tabla de contactos).
 */
export function imagenesConListas(imagenes: RectImagen[], textos: Linea[], anchoPag: number): RectImagen[] {
  return imagenes.filter((im) => {
    if (im.ancho < anchoPag * 0.6 || im.alto < 60) return false;
    const encima = textos
      .filter((t) => t.y < im.y && im.y - t.y < 40)
      .map((t) => t.texto.toUpperCase());
    return !encima.some((t) => t.indexOf('DIRECTORIO') >= 0);
  });
}

/* ════════════ Limpieza de la imagen ════════════ */

/**
 * Pinta de blanco las zonas "fotográficas" (bloques densos de tinta, como las miniaturas de pósters)
 * y aclara los grises muy claros. Así el OCR solo ve las listas de texto.
 */
export function borrarFotos(img: ImagenRGBA): ImagenRGBA {
  const { w, h, px } = img;
  const C = 6; // tamaño de celda en pixeles
  const cw = Math.ceil(w / C);
  const ch = Math.ceil(h / C);
  const solida = new Uint8Array(cw * ch);
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      let tinta = 0;
      let n = 0;
      for (let y = cy * C; y < Math.min(h, cy * C + C); y++)
        for (let x = cx * C; x < Math.min(w, cx * C + C); x++) {
          const i = (y * w + x) * 4;
          const max = Math.max(px[i], px[i + 1], px[i + 2]);
          const min = Math.min(px[i], px[i + 1], px[i + 2]);
          if (max < 215 || max - min > 60) tinta++;
          n++;
        }
      solida[cy * cw + cx] = tinta / n > 0.5 ? 1 : 0;
    }

  // componentes conectados de celdas sólidas
  const visto = new Uint8Array(cw * ch);
  const borrar = new Uint8Array(cw * ch);
  const pila: number[] = [];
  for (let i = 0; i < solida.length; i++) {
    if (!solida[i] || visto[i]) continue;
    visto[i] = 1;
    pila.push(i);
    let miembros = 0;
    let x0 = cw;
    let y0 = ch;
    let x1 = -1;
    let y1 = -1;
    while (pila.length) {
      const k = pila.pop()!;
      miembros++;
      const kx = k % cw;
      const ky = (k / cw) | 0;
      if (kx < x0) x0 = kx;
      if (kx > x1) x1 = kx;
      if (ky < y0) y0 = ky;
      if (ky > y1) y1 = ky;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = kx + dx;
          const ny = ky + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
          const j = ny * cw + nx;
          if (solida[j] && !visto[j]) {
            visto[j] = 1;
            pila.push(j);
          }
        }
    }
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    // foto: al menos ~30×30 px y que llene buena parte de su caja (el texto no cumple esto)
    if (bw * C >= 28 && bh * C >= 28 && miembros / (bw * bh) > 0.45) {
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) borrar[y * cw + x] = 1;
    }
  }

  const out = new Uint8ClampedArray(px.length);
  out.set(px);
  for (let i = 0; i < w * h; i++) {
    const j = i * 4;
    const max = Math.max(out[j], out[j + 1], out[j + 2]);
    const min = Math.min(out[j], out[j + 1], out[j + 2]);
    if (max > 225 && max - min < 40) out[j] = out[j + 1] = out[j + 2] = 255;
  }
  for (let cy = 0; cy < ch; cy++)
    for (let cx = 0; cx < cw; cx++) {
      if (!borrar[cy * cw + cx]) continue;
      for (let y = Math.max(0, cy * C - C); y < Math.min(h, cy * C + 2 * C); y++)
        for (let x = Math.max(0, cx * C - C); x < Math.min(w, cx * C + 2 * C); x++) {
          const j = (y * w + x) * 4;
          out[j] = out[j + 1] = out[j + 2] = 255;
        }
    }
  return { w, h, px: out };
}

export function recortar(img: ImagenRGBA, x0: number, y0: number, x1: number, y1: number): ImagenRGBA {
  const ax = Math.max(0, Math.floor(x0));
  const ay = Math.max(0, Math.floor(y0));
  const bx = Math.min(img.w, Math.ceil(x1));
  const by = Math.min(img.h, Math.ceil(y1));
  const w = Math.max(1, bx - ax);
  const h = Math.max(1, by - ay);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const ini = ((ay + y) * img.w + ax) * 4;
    px.set(img.px.subarray(ini, ini + w * 4), y * w * 4);
  }
  return { w, h, px };
}

/* ════════════ Segmentos y combinación de lecturas ════════════ */

interface Segmento {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  texto: string;
  conf: number;
}

const letrasDe = (s: string) => s.replace(/[^A-Za-zÁÉÍÓÚÑÜáéíóúñü0-9]/g, '').length;

function mediana(xs: number[]): number {
  if (!xs.length) return 0;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/** Parte cada renglón del OCR donde hay un hueco grande (dos columnas leídas como una sola línea) */
function segmentos(lineas: LineaOcr[]): Segmento[] {
  const res: Segmento[] = [];
  for (const l of lineas) {
    const ps = l.palabras.filter((p) => p.texto.trim()).sort((a, b) => a.x0 - b.x0);
    if (!ps.length) continue;
    const alto = mediana(ps.map((p) => p.y1 - p.y0)) || 8;
    let grupo: PalabraOcr[] = [ps[0]];
    const cerrar = () => {
      const texto = grupo.map((p) => p.texto).join(' ').replace(/\s+/g, ' ').trim();
      const peso = grupo.reduce((a, p) => a + Math.max(1, letrasDe(p.texto)), 0);
      const conf = grupo.reduce((a, p) => a + p.conf * Math.max(1, letrasDe(p.texto)), 0) / peso;
      res.push({
        x0: Math.min(...grupo.map((p) => p.x0)),
        y0: Math.min(...grupo.map((p) => p.y0)),
        x1: Math.max(...grupo.map((p) => p.x1)),
        y1: Math.max(...grupo.map((p) => p.y1)),
        texto,
        conf,
      });
    };
    for (let i = 1; i < ps.length; i++) {
      if (ps[i].x0 - ps[i - 1].x1 > Math.max(2.5 * alto, 12)) {
        cerrar();
        grupo = [];
      }
      grupo.push(ps[i]);
    }
    cerrar();
  }
  return res;
}

/** Combina dos lecturas: por cada renglón se queda con el de mayor confianza */
function fusionar(a: Segmento[], b: Segmento[]): Segmento[] {
  const res = a.slice();
  for (const sb of b) {
    const cy = (sb.y0 + sb.y1) / 2;
    const hb = sb.y1 - sb.y0;
    let mejor = -1;
    let mejorDist = Infinity;
    res.forEach((sa, i) => {
      const ha = sa.y1 - sa.y0;
      const dy = Math.abs((sa.y0 + sa.y1) / 2 - cy);
      const trasl = Math.min(sa.x1, sb.x1) - Math.max(sa.x0, sb.x0);
      const corto = Math.min(sa.x1 - sa.x0, sb.x1 - sb.x0) || 1;
      if (dy < Math.min(ha, hb) * 0.6 && trasl / corto > 0.5 && dy < mejorDist) {
        mejor = i;
        mejorDist = dy;
      }
    });
    if (mejor >= 0) {
      const sa = res[mejor];
      // solo se cambia por una lectura del mismo tamaño (no por un pedazo, ej. "1.")
      const comparable = sb.x1 - sb.x0 >= (sa.x1 - sa.x0) * 0.75 && letrasDe(sb.texto) >= letrasDe(sa.texto) * 0.75;
      if (comparable && sb.conf > sa.conf) res[mejor] = sb;
    } else if (sb.conf >= 60) res.push(sb);
  }
  return res;
}

/**
 * Renglones con tinta que el OCR de bloque no leyó (a veces se salta líneas muy pegadas).
 * Se detectan por proyección horizontal y se separan en columnas por huecos grandes.
 */
function renglonesSinLeer(img: ImagenRGBA, segs: Segmento[]): { x0: number; y0: number; x1: number; y1: number }[] {
  const { w, h, px } = img;
  const tinta = (i: number) => {
    const max = Math.max(px[i], px[i + 1], px[i + 2]);
    const min = Math.min(px[i], px[i + 1], px[i + 2]);
    return max < 160 || (max - min > 80 && max < 240);
  };
  const fila = new Int32Array(h);
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0; x < w; x++) if (tinta((y * w + x) * 4)) n++;
    fila[y] = n;
  }
  // bandas: renglones consecutivos con tinta
  const bandas: { y0: number; y1: number }[] = [];
  let ini = -1;
  for (let y = 0; y <= h; y++) {
    const hay = y < h && fila[y] > 0;
    if (hay && ini < 0) ini = y;
    if (!hay && ini >= 0) {
      if (y - ini >= 3) bandas.push({ y0: ini, y1: y });
      ini = -1;
    }
  }
  if (!bandas.length) return [];
  const altoTipico = mediana(bandas.map((b) => b.y1 - b.y0));
  // dos renglones pegados (un acento toca la línea de arriba) → se parten
  const partidas: { y0: number; y1: number }[] = [];
  for (const b of bandas) {
    const n = Math.round((b.y1 - b.y0) / altoTipico);
    if (n >= 2 && n <= 6 && b.y1 - b.y0 > altoTipico * 1.6) {
      const paso = (b.y1 - b.y0) / n;
      for (let k = 0; k < n; k++) partidas.push({ y0: Math.round(b.y0 + k * paso), y1: Math.round(b.y0 + (k + 1) * paso) });
    } else partidas.push(b);
  }
  const res: { x0: number; y0: number; x1: number; y1: number }[] = [];
  for (const b of partidas) {
    const alto = b.y1 - b.y0;
    if (alto < 4 || alto > altoTipico * 3) continue;
    // columnas con tinta dentro de la banda
    const col = new Uint8Array(w);
    for (let y = b.y0; y < b.y1; y++) for (let x = 0; x < w; x++) if (tinta((y * w + x) * 4)) col[x] = 1;
    const hueco = Math.max(20, alto * 3);
    let cx0 = -1;
    let ultimo = -1;
    const cerrar = () => {
      if (cx0 < 0) return;
      const pedazo = { x0: cx0, y0: b.y0, x1: ultimo + 1, y1: b.y1 };
      const cy = (b.y0 + b.y1) / 2;
      const cubierto = segs.some(
        (s) => cy >= s.y0 - 1 && cy <= s.y1 + 1 && Math.min(s.x1, pedazo.x1) - Math.max(s.x0, pedazo.x0) > (pedazo.x1 - pedazo.x0) * 0.3,
      );
      if (!cubierto && pedazo.x1 - pedazo.x0 >= alto * 2) res.push(pedazo);
    };
    for (let x = 0; x < w; x++) {
      if (!col[x]) continue;
      if (cx0 >= 0 && x - ultimo > hueco) {
        cerrar();
        cx0 = -1;
      }
      if (cx0 < 0) cx0 = x;
      ultimo = x;
    }
    cerrar();
  }
  return res;
}

async function leerRenglon(motor: MotorOcr, img: ImagenRGBA, r: { x0: number; y0: number; x1: number; y1: number }): Promise<Segmento | null> {
  const alto = r.y1 - r.y0;
  const ox = Math.max(0, r.x0 - alto * 0.8);
  const oy = Math.max(0, r.y0 - alto * 0.3);
  const crop = recortar(img, ox, oy, r.x1 + alto * 0.8, r.y1 + alto * 0.3);
  const ps = (await motor(crop, 4, 'linea')).flatMap((l) => l.palabras).filter((p) => p.texto.trim());
  if (!ps.length) return null;
  const texto = ps.map((p) => p.texto).join(' ').replace(/\s+/g, ' ').trim();
  const peso = ps.reduce((a, p) => a + Math.max(1, letrasDe(p.texto)), 0);
  const conf = ps.reduce((a, p) => a + p.conf * Math.max(1, letrasDe(p.texto)), 0) / peso;
  return {
    x0: ox + Math.min(...ps.map((p) => p.x0)),
    y0: r.y0,
    x1: ox + Math.max(...ps.map((p) => p.x1)),
    y1: r.y1,
    texto,
    conf,
  };
}

/**
 * Lee una imagen del cronograma:
 *  1. Borra las fotos.
 *  2. La lee a varias escalas y combina lo mejor de cada lectura.
 *  3. Lee aparte los renglones que el OCR se saltó y relee uno por uno los dudosos.
 * Regresa las líneas en coordenadas de la página.
 */
export async function leerImagen(
  img: ImagenRGBA,
  col: Colocacion,
  motor: MotorOcr,
  opciones: { escalas?: number[]; releer?: boolean; aviso?: (msg: string) => void } = {},
): Promise<Linea[]> {
  const escalas = opciones.escalas || [3, 4];
  const limpia = borrarFotos(img);
  let segs: Segmento[] | null = null;
  for (const e of escalas) {
    const s = segmentos(await motor(limpia, e, 'bloque'));
    segs = segs ? fusionar(segs, s) : s;
  }
  const lista = segs || [];

  if (opciones.releer !== false) {
    // renglones que el OCR de bloque se saltó
    const faltantes = renglonesSinLeer(limpia, lista).slice(0, 40);
    let n = 0;
    for (const r of faltantes) {
      n++;
      if (opciones.aviso) opciones.aviso('Leyendo renglones sueltos (' + n + ' de ' + faltantes.length + ')…');
      const s = await leerRenglon(motor, limpia, r);
      if (s && s.conf >= 50 && letrasDe(s.texto) >= 3) lista.push(s);
    }
    // renglones dudosos: se releen solos
    const dudosos = lista
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => s.conf < 88 && letrasDe(s.texto) >= 3)
      .slice(0, 50);
    n = 0;
    for (const { s, i } of dudosos) {
      n++;
      if (opciones.aviso) opciones.aviso('Releyendo renglones dudosos (' + n + ' de ' + dudosos.length + ')…');
      const r = await leerRenglon(motor, limpia, s);
      if (r && r.conf > s.conf + 3 && letrasDe(r.texto) >= letrasDe(s.texto) * 0.7) lista[i] = { ...s, texto: r.texto, conf: r.conf };
    }
  }

  const fx = col.ancho / img.w;
  const fy = col.alto / img.h;
  return lista.map((s) => ({
    pag: col.pag,
    y: col.y + s.y0 * fy,
    x0: col.x + s.x0 * fx,
    x1: col.x + s.x1 * fx,
    alto: Math.max(1, (s.y1 - s.y0) * fy),
    texto: s.texto,
    conf: s.conf,
    fuente: 'ocr' as const,
    anchoPag: col.anchoPag,
  }));
}
