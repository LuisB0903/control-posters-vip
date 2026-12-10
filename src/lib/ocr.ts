import { createWorker, PSM, type Worker } from 'tesseract.js';
import { abrirPdf, OPS, renderizarPagina } from './pdf';
import {
  imagenesConListas,
  imagenesDePagina,
  leerImagen,
  lineasDeTexto,
  recortar,
  type ImagenRGBA,
  type MotorOcr,
  type RectImagen,
} from './lectorImagen';
import {
  parseListas,
  parseOtros,
  semanaDeLineas,
  textoDeLineas,
  type Linea,
  type ListasLeidas,
} from './parseCronograma';
import type { OtroMaterial } from '../types';

export interface LecturaCronograma {
  listas: ListasLeidas;
  otros: OtroMaterial[];
  semana: number | null;
  periodo: string;
  avisos: string[];
  texto: string;
}

type Pagina = Awaited<ReturnType<Awaited<ReturnType<typeof abrirPdf>>['getPage']>>;

/** Pixeles originales de una imagen del PDF (sin re-muestrear). null si no se pudieron obtener. */
async function pixelesOriginales(pagina: Pagina, nombre: string | null): Promise<ImagenRGBA | null> {
  if (!nombre) return null;
  try {
    const obj = await new Promise<unknown>((res, rej) => {
      const t = window.setTimeout(() => rej(new Error('tiempo')), 5000);
      (pagina.objs as unknown as { get: (n: string, cb: (d: unknown) => void) => void }).get(nombre, (d) => {
        window.clearTimeout(t);
        res(d);
      });
    });
    const o = obj as { width?: number; height?: number; bitmap?: ImageBitmap; data?: Uint8ClampedArray | Uint8Array; kind?: number };
    if (!o || !o.width || !o.height) return null;
    const w = o.width;
    const h = o.height;
    if (o.bitmap) {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(o.bitmap, 0, 0);
      return { w, h, px: ctx.getImageData(0, 0, w, h).data };
    }
    if (o.data && o.data.length === w * h * 4) return { w, h, px: new Uint8ClampedArray(o.data) };
    if (o.data && o.data.length === w * h * 3) {
      const px = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) {
        px[i * 4] = o.data[i * 3];
        px[i * 4 + 1] = o.data[i * 3 + 1];
        px[i * 4 + 2] = o.data[i * 3 + 2];
        px[i * 4 + 3] = 255;
      }
      return { w, h, px };
    }
  } catch {
    /* se usa el respaldo */
  }
  return null;
}

/** Respaldo: dibuja la página y recorta el rectángulo de la imagen */
async function pixelesRenderizados(
  pdf: Awaited<ReturnType<typeof abrirPdf>>,
  numero: number,
  rect: RectImagen,
  escala: number,
): Promise<ImagenRGBA> {
  const canvas = await renderizarPagina(pdf, numero, escala);
  const ctx = canvas.getContext('2d')!;
  const todo: ImagenRGBA = { w: canvas.width, h: canvas.height, px: ctx.getImageData(0, 0, canvas.width, canvas.height).data };
  return recortar(todo, rect.x * escala, rect.y * escala, (rect.x + rect.ancho) * escala, (rect.y + rect.alto) * escala);
}

function motorTesseract(worker: Worker): MotorOcr {
  return async (img, escala, modo) => {
    const fuente = document.createElement('canvas');
    fuente.width = img.w;
    fuente.height = img.h;
    fuente.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(img.px), img.w, img.h), 0, 0);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.w * escala);
    canvas.height = Math.round(img.h * escala);
    const ctx = canvas.getContext('2d')!;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(fuente, 0, 0, canvas.width, canvas.height);
    await worker.setParameters({ tessedit_pageseg_mode: modo === 'linea' ? PSM.SINGLE_LINE : PSM.AUTO });
    const { data } = await worker.recognize(canvas);
    return (data.lines || []).map((l) => ({
      palabras: (l.words || []).map((w) => ({
        texto: w.text,
        conf: w.confidence,
        x0: w.bbox.x0 / escala,
        y0: w.bbox.y0 / escala,
        x1: w.bbox.x1 / escala,
        y1: w.bbox.y1 / escala,
      })),
    }));
  };
}

/**
 * Lee el cronograma completo:
 *  - El texto real del PDF (material impreso, digital, lobby, comunicación interna) se toma tal cual.
 *  - Las listas de películas vienen como IMÁGENES: se limpian (se borran las miniaturas de pósters)
 *    y se leen con OCR (Tesseract, en español) directamente en el navegador.
 * La primera vez descarga el idioma español (~2 MB); después queda en caché.
 */
export async function leerCronograma(
  file: File,
  progreso: (mensaje: string, porcentaje: number) => void,
): Promise<LecturaCronograma> {
  progreso('Abriendo PDF…', 0);
  const pdf = await abrirPdf(file);
  const lineas: Linea[] = [];
  const trabajos: { pag: number; pagina: Pagina; rect: RectImagen; anchoPag: number; altoPag: number }[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const pagina = await pdf.getPage(i);
    const vp = pagina.getViewport({ scale: 1 });
    const tc = await pagina.getTextContent();
    const textos = lineasDeTexto(tc.items, vp.height, vp.width, i);
    lineas.push(...textos);
    const ops = await pagina.getOperatorList();
    for (const rect of imagenesConListas(imagenesDePagina(ops, OPS, vp.height), textos, vp.width)) {
      trabajos.push({ pag: i, pagina, rect, anchoPag: vp.width, altoPag: vp.height });
    }
  }

  // PDF escaneado o sin imágenes reconocibles: se lee cada página completa
  if (!trabajos.length) {
    for (let i = 1; i <= Math.min(pdf.numPages, 5); i++) {
      const pagina = await pdf.getPage(i);
      const vp = pagina.getViewport({ scale: 1 });
      trabajos.push({ pag: i, pagina, rect: { x: 0, y: 0, ancho: vp.width, alto: vp.height, nombre: null }, anchoPag: vp.width, altoPag: vp.height });
    }
  }

  progreso('Preparando lector de texto (OCR)…', 0.03);
  const worker = await createWorker('spa', 1);
  try {
    const motor = motorTesseract(worker);
    for (let k = 0; k < trabajos.length; k++) {
      const t = trabajos[k];
      const base = 0.05 + (k / trabajos.length) * 0.93;
      const tramo = 0.93 / trabajos.length;
      progreso('Leyendo lista ' + (k + 1) + ' de ' + trabajos.length + ' (página ' + t.pag + ')…', base);
      const img = (await pixelesOriginales(t.pagina, t.rect.nombre)) || (await pixelesRenderizados(pdf, t.pag, t.rect, 2));
      const leidas = await leerImagen(
        img,
        { pag: t.pag, x: t.rect.x, y: t.rect.y, ancho: t.rect.ancho, alto: t.rect.alto, anchoPag: t.anchoPag, altoPag: t.altoPag },
        motor,
        { aviso: (msg) => progreso('Lista ' + (k + 1) + ' de ' + trabajos.length + ': ' + msg, base + tramo * 0.6) },
      );
      lineas.push(...leidas);
    }
  } finally {
    await worker.terminate();
  }

  const { listas, avisos } = parseListas(lineas);
  const { otros, periodo } = parseOtros(lineas);
  progreso('Listo', 1);
  return { listas, otros, periodo, avisos, semana: semanaDeLineas(lineas), texto: textoDeLineas(lineas) };
}
