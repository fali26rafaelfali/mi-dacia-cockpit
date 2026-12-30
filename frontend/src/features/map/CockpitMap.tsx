import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MapLibreMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { DEMO_MAP_INITIAL_VIEW, OPENFREEMAP_LIBERTY } from '../demo/constants'
import type { Coordinate, DriveRoute, DriveTelemetry } from './types'
import { animateDriveMap, createVehicleMarker, type CameraMemory, type DriveCamera } from './animateDriveMap'
import { Icon, type IconName } from '../../components/Icon'
import { installOsmFurniture, loadRealOsmFurniture, routeBounds } from './OsmFurniture'
import { applyMapWeather, installAdaptiveQuality, loadRealWeather } from './MapEnvironment'
import { distanceBetween } from './route'
import { installRouteLayers, showRoute } from './routeLayers'
import { enterGodsEyeView, installGodsEyeLayers, leaveGodsEyeView, loadAircraftNear } from './GodsEyeView'

maplibregl.setWorkerUrl(`${import.meta.env.BASE_URL}assets/maplibre-gl-worker.mjs`)

function MapTool({ label, icon, pressed, disabled, onClick }: { label: string; icon: IconName; pressed: boolean; disabled?: boolean; onClick: () => void }) {
  return <button type="button" aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} size={20} /><span>{label}</span></button>
}

/** Tiempo que se leen los créditos del mapa antes de plegarse en su botón. */
const ATTRIBUTION_VISIBLE_MS = 6_000
const LANDSCAPE_ZOOM = 14.5
/** El tiempo no cambia por recalcular la ruta: solo se vuelve a pedir si se ha ido lejos. */
const WEATHER_AREA_M = 15_000

/** Ruta entera a la vista, antes de salir. */
function showOverview(map: MapLibreMap, route: DriveRoute) {
  const bounds = new maplibregl.LngLatBounds()
  route.points.forEach((point) => bounds.extend([...point.coordinate]))
  map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 })
  map.fitBounds(bounds, { padding: { top: 110, right: 90, bottom: 150, left: 50 }, maxZoom: 15.8, pitch: 35, bearing: 0, duration: 0 })
}

export function CockpitMap({ route, telemetry, liveTelemetry, municipality }: { route: DriveRoute; telemetry: DriveTelemetry; liveTelemetry: { current: DriveTelemetry }; municipality?: string | null }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const vehicleRef = useRef<{ marker: ReturnType<typeof createVehicleMarker>; car: HTMLElement; carViews: HTMLElement[]; ground: HTMLElement; pinCar: HTMLElement } | null>(null)
  const cameraRef = useRef<DriveCamera | null>(null)
  const memoryRef = useRef<CameraMemory>({ follow: false, manualZoom: null, playing: false })
  const weatherAtRef = useRef<Coordinate | null>(null)
  const furnitureAreaRef = useRef<ReturnType<typeof routeBounds> | null>(null)
  const [ready, setReady] = useState(false)
  const [away, setAway] = useState(false)
  const [weather, setWeather] = useState('Tiempo real…')
  const [altitude, setAltitude] = useState<number | null>(null)
  const [landscape, setLandscape] = useState(false)
  const landscapeRef = useRef(false)
  const globalViewRef = useRef(false)
  const globalRefreshRef = useRef<number | null>(null)
  const globalAbortRef = useRef<AbortController | null>(null)
  const previousSatelliteRef = useRef(false)
  const [globalView, setGlobalView] = useState(false)
  const [globalStatus, setGlobalStatus] = useState('Pulsa para ver el entorno desde el aire')
  const toggleLandscape = () => {
    if (globalViewRef.current) return
    const next = !landscapeRef.current
    landscapeRef.current = next
    setLandscape(next)
    cameraRef.current?.follow(next ? LANDSCAPE_ZOOM : null)
  }
  const [satellite, setSatellite] = useState(false)
  const satelliteRef = useRef(false)
  const toggleSatellite = () => {
    const map = mapRef.current
    if (!map) return
    const next = !satelliteRef.current
    satelliteRef.current = next
    setSatellite(next)
    if (map.getLayer('satellite-imagery')) map.setLayoutProperty('satellite-imagery', 'visibility', next ? 'visible' : 'none')
    // Con satélite ya se ve el relieve real, así que apagamos el sombreado sintético.
    if (map.getLayer('terrain-slopes')) map.setLayoutProperty('terrain-slopes', 'visibility', next ? 'none' : 'visible')
  }
  const refreshGlobalContacts = async () => {
    const map = mapRef.current
    if (!map || !globalViewRef.current) return
    globalAbortRef.current?.abort()
    const controller = new AbortController()
    globalAbortRef.current = controller
    setGlobalStatus('Buscando aviones reales cercanos…')
    try {
      const result = await loadAircraftNear(map, liveTelemetry.current.coordinate, controller.signal)
      setGlobalStatus(`${result.count} aviones reales · actualizado ahora`)
    } catch (error) {
      if (!controller.signal.aborted) {
        setGlobalStatus(error instanceof Error ? error.message : 'Datos en vivo no disponibles')
      }
    }
  }
  const toggleGlobalView = () => {
    const map = mapRef.current
    if (!map) return
    const next = !globalViewRef.current
    globalViewRef.current = next
    landscapeRef.current = next
    setGlobalView(next)
    setLandscape(next)
    if (next) {
      previousSatelliteRef.current = satelliteRef.current
      if (map.getLayer('satellite-imagery')) map.setLayoutProperty('satellite-imagery', 'visibility', 'visible')
      cameraRef.current?.release()
      enterGodsEyeView(map, route, liveTelemetry.current.coordinate)
      void refreshGlobalContacts()
      globalRefreshRef.current = window.setInterval(() => void refreshGlobalContacts(), 20_000)
    } else {
      if (globalRefreshRef.current !== null) window.clearInterval(globalRefreshRef.current)
      globalRefreshRef.current = null
      globalAbortRef.current?.abort()
      if (map.getLayer('satellite-imagery')) {
        map.setLayoutProperty('satellite-imagery', 'visibility', previousSatelliteRef.current ? 'visible' : 'none')
      }
      leaveGodsEyeView(map)
      cameraRef.current?.follow(null)
      setGlobalStatus('Pulsa para ver el entorno desde el aire')
    }
  }
  // NIVEL B: edificios foto-realistas de Google (necesita clave en .env.local).
  const google3dKey = import.meta.env.VITE_GOOGLE3D_KEY as string | undefined
  const [photoreal, setPhotoreal] = useState(false)
  const photorealRef = useRef<{ setEnabled(enabled: boolean): void; destroy(): void } | null>(null)
  const togglePhotoreal = async () => {
    const map = mapRef.current
    if (!map || !google3dKey) return
    const next = !photoreal
    setPhotoreal(next)
    if (!photorealRef.current) {
      const { createPhotoreal3D } = await import('./photoreal3d')
      photorealRef.current = createPhotoreal3D(map, google3dKey)
    }
    photorealRef.current.setEnabled(next)
  }

  useEffect(() => {
    if (!hostRef.current || mapRef.current) return
    let stopAdaptiveQuality: () => void = () => undefined
    const markerNode = document.createElement('div')
    markerNode.className = 'cockpit-vehicle-pin'
    const markerBubble = document.createElement('div')
    markerBubble.className = 'cockpit-vehicle-pin__bubble'
    const markerCar = document.createElement('img')
    markerCar.src = `${import.meta.env.BASE_URL}dacia-stepway-top.webp`
    markerCar.alt = ''
    markerBubble.appendChild(markerCar)
    const markerTip = document.createElement('span')
    markerTip.className = 'cockpit-vehicle-pin__tip'
    const closeCar = document.createElement('div')
    closeCar.className = 'cockpit-vehicle-pin__close-car'
    const ground = document.createElement('div')
    ground.className = 'cockpit-vehicle-pin__ground'
    for (const part of ['shadow', 'beam']) ground.appendChild(document.createElement('div')).className = `cockpit-vehicle-pin__${part}`
    const carBody = document.createElement('div')
    carBody.className = 'cockpit-vehicle-pin__body'
    const carViews = [0, 1].map(() => {
      const view = document.createElement('div')
      view.className = 'cockpit-vehicle-pin__sprite'
      return view
    })
    carBody.append(...carViews)
    closeCar.append(ground, carBody)
    markerNode.append(markerBubble, markerTip, closeCar)
    const map = new maplibregl.Map({
      container: hostRef.current,
      style: OPENFREEMAP_LIBERTY,
      center: [...DEMO_MAP_INITIAL_VIEW.center],
      zoom: DEMO_MAP_INITIAL_VIEW.zoom,
      pitch: DEMO_MAP_INITIAL_VIEW.pitch,
      bearing: DEMO_MAP_INITIAL_VIEW.bearing,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
      maxTileCacheSize: 96,
      maxZoom: 21,
      maxPitch: 75,
      attributionControl: false,
      // Con dos dedos solo se acerca o se aleja: el mapa se giraba y se inclinaba sin querer.
      dragRotate: false,
      touchPitch: false,
      doubleClickZoom: false,
      bearingSnap: 0,
      locale: { 'AttributionControl.ToggleAttribution': 'Créditos del mapa', 'Map.Title': 'Mapa' },
    })
    map.setMissingStyleImageResolver((imageId) => {
      if (!map.hasImage(imageId)) {
        map.addImage(imageId, { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) })
      }
    })
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()
    mapRef.current = map
    const marker = createVehicleMarker(map, markerNode, DEMO_MAP_INITIAL_VIEW.center)
    vehicleRef.current = { marker, car: closeCar, carViews, ground, pinCar: markerCar }
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right')
    const foldAttribution = window.setTimeout(() => {
      const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib')
      credits?.classList.remove('maplibregl-compact-show')
      credits?.removeAttribute('open')
    }, ATTRIBUTION_VISIBLE_MS)
    map.on('load', () => {
      map.setLight({ anchor: 'map', color: '#fff1d5', intensity: 0.72, position: [1.25, 205, 48] })
      try {
        map.addSource('terrain-dem', {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          tileSize: 256,
          minzoom: 0,
          maxzoom: 15,
          encoding: 'terrarium',
          attribution: 'Terrain Tiles: AWS Open Data',
        })
        map.setTerrain({ source: 'terrain-dem', exaggeration: 1 })
        // Una fuente separada para sombras evita compartir los cálculos del relieve.
        map.addSource('terrain-shading-dem', {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          tileSize: 256, minzoom: 0, maxzoom: 15, encoding: 'terrarium',
        })
        const firstRoad = map.getStyle().layers?.find((layer) => layer.type === 'line' || layer.type === 'symbol' || layer.type === 'fill-extrusion')?.id
        map.addLayer({
          id: 'terrain-slopes', type: 'hillshade', source: 'terrain-shading-dem',
          paint: {
            'hillshade-exaggeration': .45,
            'hillshade-shadow-color': '#384435',
            'hillshade-highlight-color': '#fff3d5',
            'hillshade-accent-color': '#68765c',
            'hillshade-illumination-anchor': 'map',
          },
        }, firstRoad)
        // Imágenes reales de satélite (Esri World Imagery, sin clave). Ocultas por defecto:
        // se activan con el botón "Satélite". Se dibujan sobre los rellenos del estilo
        // (tierra, agua, usos) pero por debajo de calles y edificios 3D.
        map.addSource('satellite-imagery', {
          type: 'raster',
          tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
          tileSize: 256,
          maxzoom: 19,
          attribution: 'Imágenes: Esri, Maxar, Earthstar Geographics',
        })
        map.addLayer({
          id: 'satellite-imagery', type: 'raster', source: 'satellite-imagery',
          layout: { visibility: 'none' },
          paint: { 'raster-opacity': 1 },
        }, firstRoad)
        map.setSky({ 'sky-color': '#80b7d9', 'horizon-color': '#d9e8ed', 'fog-color': '#d9e8ed', 'horizon-fog-blend': .15 })
      } catch (error) {
        console.warn('[Relieve real]', error)
      }
      if (map.getLayer('building-3d')) {
        map.setPaintProperty('building-3d', 'fill-extrusion-color', [
          'interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 8],
          0, '#ddd8cf', 18, '#d0c7ba', 55, '#b8afa4', 140, '#9b958f',
        ])
        map.setPaintProperty('building-3d', 'fill-extrusion-vertical-gradient', true)
      }
      installOsmFurniture(map)
      stopAdaptiveQuality = installAdaptiveQuality(map)
      installRouteLayers(map)
      installGodsEyeLayers(map)
      setReady(true)
    })
    return () => {
      setReady(false)
      weatherAtRef.current = null
      furnitureAreaRef.current = null
      window.clearTimeout(foldAttribution)
      if (globalRefreshRef.current !== null) window.clearInterval(globalRefreshRef.current)
      globalRefreshRef.current = null
      globalAbortRef.current?.abort()
      stopAdaptiveQuality()
      photorealRef.current?.destroy()
      photorealRef.current = null
      marker.remove()
      vehicleRef.current = null
      map.remove()
      mapRef.current = null
    }
  }, [])

  // Coche y cámara: no esperan a que termine de cargar el mapa, que en redes lentas tarda.
  useEffect(() => {
    const map = mapRef.current
    const vehicle = vehicleRef.current
    if (!map || !vehicle) return
    const camera = animateDriveMap({
      map, ...vehicle, route, live: liveTelemetry, memory: memoryRef.current, landscape: landscapeRef, overview: globalViewRef,
      onElevation: (metres) => setAltitude(Math.round(metres)), onAwayChange: setAway,
    })
    cameraRef.current = camera
    return () => {
      camera.stop()
      cameraRef.current = null
    }
  }, [route, liveTelemetry])

  // Una ruta nueva cambia sus dibujos, no el mapa: al recalcular conduciendo la vista sigue igual.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    showRoute(map, route)
    // En el fotograma siguiente ya se sabe si se está circulando con esta ruta o solo mirándola.
    const frame = requestAnimationFrame(() => {
      if (liveTelemetry.current.isPlaying || globalViewRef.current) return
      cameraRef.current?.release()
      showOverview(map, route)
    })
    const controller = new AbortController()
    const start = route.points[0].coordinate
    if (!weatherAtRef.current || distanceBetween(weatherAtRef.current, start) > WEATHER_AREA_M) {
      loadRealWeather(start, controller.signal).then((current) => {
        weatherAtRef.current = start
        if (wrapRef.current) applyMapWeather(map, wrapRef.current, current)
        setWeather(`${current.label} · ${Math.round(current.temperatureC)} °C`)
      }).catch(() => {
        if (!controller.signal.aborted) setWeather('Tiempo no disponible')
      })
    }
    const area = furnitureAreaRef.current
    const [south, west, north, east] = routeBounds(route, 0)
    if (!area || south < area[0] || west < area[1] || north > area[2] || east > area[3]) {
      loadRealOsmFurniture(map, route, controller.signal).then(() => {
        furnitureAreaRef.current = routeBounds(route)
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) console.warn('[Mobiliario OSM]', error)
      })
    }
    return () => {
      cancelAnimationFrame(frame)
      controller.abort()
    }
  }, [route, ready, liveTelemetry])

  return (
    <div className={`cockpit-map-wrap${globalView ? ' cockpit-map-wrap--global' : ''}`} ref={wrapRef}>
      <div className="cockpit-map" ref={hostRef} />
      <div className="cockpit-map-tools" role="group" aria-label="Vistas del mapa">
        <MapTool label="Satélite" icon="layers" pressed={satellite && !globalView} disabled={globalView} onClick={toggleSatellite} />
        <MapTool label="Paisaje" icon="mountain" pressed={landscape && !globalView} disabled={globalView} onClick={toggleLandscape} />
        <MapTool label="Global" icon="globe" pressed={globalView} onClick={toggleGlobalView} />
        {/* Sin clave de Google no puede funcionar: no se enseña un botón que no hace nada. */}
        {google3dKey && <MapTool label="3D real" icon="building" pressed={photoreal} onClick={() => { void togglePhotoreal() }} />}
      </div>
      <div className="cockpit-map-tools cockpit-map-tools--zoom" role="group" aria-label="Zoom del mapa">
        <button type="button" aria-label="Acercar" onClick={() => cameraRef.current?.zoomBy(1)}><Icon name="plus" size={24} /></button>
        <button type="button" aria-label="Alejar" onClick={() => cameraRef.current?.zoomBy(-1)}><Icon name="minus" size={24} /></button>
      </div>
      {away && !globalView && <button type="button" className="cockpit-map-recenter" onClick={() => cameraRef.current?.follow(landscapeRef.current ? LANDSCAPE_ZOOM : null)}><Icon name="locate" size={22} />Centrar</button>}
      <div className="cockpit-map-place">
        <span className="cockpit-map-place__street"><Icon name="pin" size={18} /><span><strong>{telemetry.roadName || 'Vía sin nombre'}</strong><small>{municipality === null ? 'Localidad no disponible' : municipality || 'Buscando localidad…'}</small></span></span>
        <span><Icon name="cloud" size={16} />{weather}</span>
        {altitude !== null && <span><Icon name="mountain" size={16} />{altitude} m</span>}
      </div>
      {globalView && (
        <aside className="cockpit-global-panel" aria-label="Datos de la vista global">
          <strong><span className="cockpit-dot cockpit-dot--ok" />Vista regional 3D</strong>
          <p>{globalStatus}</p>
          <small><Icon name="plane" size={14} />Posiciones ADS-B reales</small>
          <small><Icon name="anchor" size={14} />Barcos AIS: necesita clave privada</small>
          <button type="button" className="cockpit-chip-button" onClick={() => void refreshGlobalContacts()}><Icon name="reset" size={16} />Actualizar</button>
          <button type="button" className="cockpit-chip-button" onClick={toggleGlobalView}><Icon name="close" size={16} />Volver a navegación</button>
        </aside>
      )}
    </div>
  )
}
