import { useEffect, useState, useSyncExternalStore } from 'react';
import { APP } from '../lib/apps';
import { Icono, Modal } from './ui';

/** Evento de Chrome/Edge que permite abrir la ventana de instalación desde un botón propio */
interface EventoInstalar extends Event {
  prompt: () => Promise<unknown>;
}

// Se escucha desde que carga el módulo: el navegador lo dispara una sola vez y puede ser antes de pintar el botón
let evento: EventoInstalar | null = null;
let instalada =
  window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const oyentes = new Set<() => void>();
const avisar = () => oyentes.forEach((f) => f());

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  evento = e as EventoInstalar;
});
window.addEventListener('appinstalled', () => {
  evento = null;
  instalada = true;
  avisar();
});

const suscribir = (f: () => void) => {
  oyentes.add(f);
  return () => {
    oyentes.delete(f);
  };
};

const ua = navigator.userAgent;
// el iPad se identifica como Mac, pero con pantalla táctil
const SISTEMA =
  /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
    ? 'ios'
    : /Android/.test(ua)
      ? 'android'
      : 'escritorio';

const PASOS = {
  ios: [
    <>
      Toca <b>Compartir</b> <Icono n="ios_share" /> (en algunos iPhone está dentro del botón <b>···</b>).
    </>,
    <>
      Elige <b>Agregar a inicio</b> <Icono n="add_box" />.
    </>,
    <>
      Toca <b>Agregar</b>. El ícono aparece junto a tus demás apps.
    </>,
  ],
  android: [
    <>
      Abre el menú <b>⋮</b> de Chrome.
    </>,
    <>
      Elige <b>Agregar a la pantalla principal</b> o <b>Instalar app</b>.
    </>,
    <>
      Confirma con <b>Instalar</b>.
    </>,
  ],
  escritorio: [
    <>
      Abre esta página en <b>Chrome</b> o <b>Edge</b>.
    </>,
    <>
      Haz clic en el ícono de instalar <Icono n="install_desktop" /> de la barra de direcciones, o búscalo en el menú del
      navegador.
    </>,
    <>
      Confirma con <b>Instalar</b>.
    </>,
  ],
};

/** Botón "Instalar app": abre la instalación del navegador o, si no se puede (iPhone), explica los pasos. */
export function BotonInstalar({ className }: { className: string }) {
  const yaInstalada = useSyncExternalStore(suscribir, () => instalada);
  const [ayuda, setAyuda] = useState(false);
  if (yaInstalada) return null;

  const instalar = () => {
    if (!evento) return setAyuda(true);
    const e = evento;
    evento = null; // cada evento sirve una sola vez
    e.prompt().catch(() => setAyuda(true));
  };

  return (
    <>
      <button type="button" className={className} onClick={instalar}>
        <Icono n={SISTEMA === 'escritorio' ? 'install_desktop' : 'install_mobile'} /> <span>Instalar app</span>
      </button>
      <Modal
        abierto={ayuda}
        titulo={APP === 'panel' ? 'Instalar el panel' : 'Instalar el portal'}
        onCerrar={() => setAyuda(false)}
        ancho={420}
      >
        <ol className="instalar-pasos">
          {PASOS[SISTEMA].map((p, i) => (
            <li key={i}>{p}</li>
          ))}
        </ol>
      </Modal>
    </>
  );
}

/** Ya instalada no hay barra del navegador que avise que se perdió la conexión */
export function AvisoSinConexion() {
  const [enLinea, setEnLinea] = useState(navigator.onLine);
  useEffect(() => {
    const f = () => setEnLinea(navigator.onLine);
    window.addEventListener('online', f);
    window.addEventListener('offline', f);
    return () => {
      window.removeEventListener('online', f);
      window.removeEventListener('offline', f);
    };
  }, []);
  if (enLinea) return null;
  return (
    <div className="sin-conexion" role="status">
      <Icono n="cloud_off" /> Sin conexión a internet. Los cambios no se guardarán hasta que vuelva.
    </div>
  );
}
