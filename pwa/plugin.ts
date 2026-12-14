import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

/**
 * Convierte el sitio en DOS apps instalables con el mismo código:
 *   /cinepolitos/      → app pública
 *   /<ruta secreta>/   → app del panel de administración
 * Van en carpetas separadas (ninguna dentro de la otra) para que ambas puedan instalarse en el mismo equipo.
 * La raíz del sitio solo redirige (ver src/lib/apps.ts), así los enlaces ya compartidos siguen funcionando.
 */
export function dosApps(rutaAcceso: string): Plugin {
  const apps = [
    {
      id: 'cinepolitos',
      carpeta: 'cinepolitos',
      icono: 'cinepolitos',
      titulo: 'Portal cinepolitos · C. VIP',
      name: 'Portal cinepolitos VIP',
      short_name: 'Cinepolitos',
      description: 'Aparta material de exhibición con tu ID de empleado.',
    },
    {
      id: 'panel',
      carpeta: rutaAcceso,
      icono: 'panel',
      titulo: 'Control de Pósters · C. VIP',
      name: 'Control de Pósters VIP',
      short_name: 'Panel Pósters',
      description: 'Panel de administración del material de exhibición.',
    },
  ];

  const manifiesto = (a: (typeof apps)[number]) => {
    const icono = (archivo: string, lado: number, purpose: string) => ({
      src: '../iconos/' + a.icono + '-' + archivo + '.png',
      sizes: lado + 'x' + lado,
      type: 'image/png',
      purpose,
    });
    return JSON.stringify({
      name: a.name,
      short_name: a.short_name,
      description: a.description,
      lang: 'es-MX',
      start_url: './',
      scope: './',
      display: 'standalone',
      background_color: '#0f1014',
      theme_color: '#0f1014',
      icons: [icono('192', 192, 'any'), icono('512', 512, 'any'), icono('maskable', 512, 'maskable')],
    });
  };

  const pagina = (a: (typeof apps)[number], html: string) =>
    html
      .replace(/(href|src)="\.\//g, '$1="../')
      .replace('<html ', '<html data-app="' + a.id + '" ')
      .replace(/<title>.*?<\/title>/, '<title>' + a.titulo + '</title>')
      .replace(
        '</head>',
        [
          '  <link rel="manifest" href="./manifest.webmanifest" />',
          '    <link rel="apple-touch-icon" href="../iconos/' + a.icono + '-180.png" />',
          '    <meta name="apple-mobile-web-app-title" content="' + a.short_name + '" />',
          a.id === 'panel' ? '    <meta name="robots" content="noindex" />' : '',
          '  </head>',
        ].join('\n'),
      );

  const appDe = (url: string) => apps.find((a) => url.split(/[?#]/)[0].indexOf('/' + a.carpeta + '/') === 0);

  return {
    name: 'dos-apps',
    enforce: 'post',

    // npm run dev: las mismas direcciones que en el sitio publicado
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const a = appDe(req.url || '');
        if (!a || !/\/manifest\.webmanifest$/.test((req.url || '').split('?')[0])) return next();
        res.setHeader('Content-Type', 'application/manifest+json');
        res.end(manifiesto(a));
      });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const a = ctx.server && appDe(ctx.originalUrl || '');
        return a ? pagina(a, html) : html;
      },
    },

    // npm run build
    generateBundle(_op, bundle) {
      const index = bundle['index.html'];
      if (!index || index.type !== 'asset') return this.error('No se encontró index.html al generar las apps');
      const html = String(index.source);
      for (const a of apps) {
        this.emitFile({ type: 'asset', fileName: a.carpeta + '/index.html', source: pagina(a, html) });
        this.emitFile({ type: 'asset', fileName: a.carpeta + '/manifest.webmanifest', source: manifiesto(a) });
      }
      // Solo el código principal: la dirección del panel no se escribe en este archivo público
      const base = (html.match(/(?:href|src)="(\.\/assets\/[^"]+)"/g) || []).map((m) => m.split('"')[1]);
      const version = createHash('sha256').update(html).digest('hex').slice(0, 10);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: readFileSync(new URL('./sw.js', import.meta.url), 'utf8')
          .replace('__VERSION__', version)
          .replace("['__ARCHIVOS__']", JSON.stringify(base)),
      });
    },
  };
}

/** Valida la dirección del panel: también es el nombre de una carpeta del sitio publicado */
export function leerRutaAcceso(valor: string | undefined): string {
  const ruta = String(valor || 'acceso-7k4m2q').trim().replace(/^[/#]+|\/+$/g, '');
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(ruta) || /^(assets|iconos|cinepolitos|admin)$/i.test(ruta))
    throw new Error(
      'RUTA_ACCESO no es válida: usa solo letras sin acento, números y guiones (ej. entrada-q7m3x9), y no uses assets, iconos, cinepolitos ni admin.',
    );
  return ruta;
}
