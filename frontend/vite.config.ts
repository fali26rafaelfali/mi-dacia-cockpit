import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const repositoryName = process.env.GITHUB_REPOSITORY?.split('/')[1]
const publicBase = process.env.GITHUB_ACTIONS && repositoryName ? `/${repositoryName}/` : '/'

/**
 * El mapa de la ruta guardada para ir sin cobertura (src/features/offline/routePack.ts). Sus teselas valen siempre;
 * lo demás, solo si no hay red. Se copia tal cual en el service worker: no puede usar nada de fuera.
 */
declare const caches: { keys(): Promise<string[]>; match(address: string, options: { cacheName: string }): Promise<Response | undefined> }
const fromSavedRoute = async ({ request, cachedResponse, error }: { request: Request; cachedResponse?: Response; error?: Error }) => {
  if (cachedResponse) return cachedResponse
  const { pathname } = new URL(request.url)
  const tile = /^\/planet\/[^/]+\/(\d+\/\d+\/\d+\.pbf)$/.exec(pathname)
  if (!tile && !error) return undefined
  const address = 'https://tiles.openfreemap.org/sin-conexion' + (tile ? '/planet/' + tile[1] : pathname)
  for (const name of await caches.keys()) {
    const found = name.startsWith('ruta-') ? await caches.match(address, { cacheName: name }) : undefined
    if (found) return found
  }
  return undefined
}

/** Las imágenes de todos los coches: al cambiar de uno a otro puede no haber cobertura, y cada uno son unos 2 MB. */
const CAR_IMAGES = [
  ...['dacia-stepway', 'kia-sportage', 'seat-leon'].flatMap((car) => ['3d', '3d-paisaje', 'near', 'near-paisaje', 'height', 'height-paisaje', 'top'].map((view) => `${car}-${view}.webp`)),
  'dacia-sandero-stepway-render.webp', 'cabina.webp', 'volante.webp', 'capo.webp',
  'kia-sportage-render.webp', 'cabina-sportage.webp', 'volante-sportage.webp', 'capo-sportage.webp',
  'seat-leon-render.webp', 'cabina-leon.webp', 'volante-leon.webp', 'capo-leon.webp',
]

export default defineConfig({
  base: publicBase,
  plugins: [
    react(),
    {
      name: 'maplibre-worker',
      generateBundle() {
        for (const fileName of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
          const sourcePath = fileURLToPath(
            new URL(`./node_modules/maplibre-gl/dist/${fileName}`, import.meta.url),
          )
          this.emitFile({
            type: 'asset',
            fileName: `assets/${fileName}`,
            source: readFileSync(sourcePath),
          })
        }
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      // El coche del mapa tiene que salir también sin cobertura.
      includeAssets: [...CAR_IMAGES, 'arboles.webp', 'campo-plantas.webp', 'campo-relieve.webp', 'edificios-luz.webp', 'edificios-tipo.webp', 'edificios-sombra.webp', 'edificios-detalle.webp', 'edificios-piezas.webp', 'voz.json', 'voz.bin'],
      manifest: {
        name: 'Mi Dacia Cockpit',
        short_name: 'Dacia',
        description: 'Cockpit de conducción y navegación para Dacia Sandero',
        theme_color: '#0b0e12',
        background_color: '#0b0e12',
        display: 'standalone',
        orientation: 'landscape',
        start_url: publicBase,
        icons: [
          {
            src: `${publicBase}favicon.svg`,
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any maskable',
          },
        ],
      },
      workbox: {
        // La voz grabada pasa de los 2 MB que se admiten si no se dice nada.
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: `${publicBase}index.html`,
        runtimeCaching: [
          {
            // Lo que se baja para ir sin cobertura ya tiene su sitio: aquí echaría a lo demás.
            urlPattern: ({ url, request }) => url.origin === 'https://tiles.openfreemap.org' && request.cache !== 'no-store',
            handler: 'CacheFirst',
            options: {
              cacheName: 'openfreemap-tiles',
              expiration: { maxEntries: 350, maxAgeSeconds: 7 * 24 * 60 * 60 },
              // Detrás de la caducidad, que si no hay nada guardado contesta que no.
              plugins: [{ cachedResponseWillBeUsed: fromSavedRoute, handlerDidError: fromSavedRoute }],
            },
          },
          {
            urlPattern: /^https:\/\/tile\.openstreetmap\.org\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'openstreetmap-tiles',
              expiration: { maxEntries: 350, maxAgeSeconds: 7 * 24 * 60 * 60 },
            },
          },
        ],
      },
    }),
  ],
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      '/dgt-incidencias': 'http://127.0.0.1:8000',
      '/osm-overpass': 'http://127.0.0.1:8000',
    },
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    sourcemap: true,
  },
})
