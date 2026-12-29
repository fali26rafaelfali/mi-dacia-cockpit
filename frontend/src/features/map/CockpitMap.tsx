import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MapLibreMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { DEMO_MAP_INITIAL_VIEW, OPENFREEMAP_LIBERTY } from '../demo/constants'
import type { DriveRoute, DriveTelemetry } from './types'
import { animateDriveMap, createVehicleMarker } from './animateDriveMap'
import { Icon, type IconName } from '../../components/Icon'
import { installOsmFurniture, loadRealOsmFurniture } from './OsmFurniture'
import { applyMapWeather, installAdaptiveQuality, loadRealWeather } from './MapEnvironment'
import { installManeuverPreview } from './Maneuvers3D'
import { enterGodsEyeView, installGodsEyeLayers, leaveGodsEyeView, loadAircraftNear } from './GodsEyeView'

maplibregl.setWorkerUrl(`${import.meta.env.BASE_URL}assets/maplibre-gl-worker.mjs`)

function addRouteArrow(map: MapLibreMap) {
  const canvas = document.createElement('canvas')
  canvas.width = 24
  canvas.height = 40
  const context = canvas.getContext('2d')
  if (!context) return
  context.fillStyle = 'rgba(255,255,255,.92)'
  context.beginPath()
  context.moveTo(12, 2)
  context.lineTo(22, 15)
  context.lineTo(16, 15)
  context.lineTo(16, 36)
  context.lineTo(8, 36)
  context.lineTo(8, 15)
  context.lineTo(2, 15)
  context.closePath()
  context.fill()
  map.addImage('route-direction-arrow', context.getImageData(0, 0, 24, 40), { pixelRatio: 2 })
}

function createFixedRouteArrows(route: DriveRoute) {
  let nextArrowM = 60
  const features = []
  for (const point of route.points) {
    if (point.distanceM < nextArrowM) continue
    features.push({
      type: 'Feature' as const,
      properties: { bearing: point.bearingDeg },
      geometry: { type: 'Point' as const, coordinates: [...point.coordinate] },
    })
    nextArrowM = point.distanceM + 140
  }
  return { type: 'FeatureCollection' as const, features }
}

function MapTool({ label, icon, pressed, disabled, onClick }: { label: string; icon: IconName; pressed: boolean; disabled?: boolean; onClick: () => void }) {
  return <button type="button" aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} size={20} /><span>{label}</span></button>
}

/** Tiempo que se leen los créditos del mapa antes de plegarse en su botón. */
const ATTRIBUTION_VISIBLE_MS = 6_000

export function CockpitMap({ route, telemetry, liveTelemetry, municipality }: { route: DriveRoute; telemetry: DriveTelemetry; liveTelemetry: { current: DriveTelemetry }; municipality?: string | null }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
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
    mapRef.current?.easeTo({ center: [...liveTelemetry.current.coordinate], zoom: next ? 14.5 : 18.25, pitch: next ? 72 : 69, duration: 800 })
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
    // Edificios algo translúcidos sobre el satélite para no tapar la calle real.
    if (map.getLayer('building-3d')) map.setPaintProperty('building-3d', 'fill-extrusion-opacity', next ? 0.82 : 0.94)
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
      leaveGodsEyeView(map, liveTelemetry.current.coordinate, liveTelemetry.current.bearingDeg)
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
    const furnitureController = new AbortController()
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
    const closeCar = document.createElement('img')
    closeCar.className = 'cockpit-vehicle-pin__close-car'
    closeCar.src = `${import.meta.env.BASE_URL}dacia-stepway-rear-map.webp`
    closeCar.alt = ''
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
      locale: { 'NavigationControl.ZoomIn': 'Acercar', 'NavigationControl.ZoomOut': 'Alejar', 'AttributionControl.ToggleAttribution': 'Créditos del mapa', 'Map.Title': 'Mapa' },
    })
    map.setMissingStyleImageResolver((imageId) => {
      if (!map.hasImage(imageId)) {
        map.addImage(imageId, { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) })
      }
    })
    mapRef.current = map
    const marker = createVehicleMarker(map, markerNode, liveTelemetry.current.coordinate)
    const stopAnimation = animateDriveMap(map, marker, closeCar, route, liveTelemetry, (meters) => setAltitude(Math.round(meters)), landscapeRef, globalViewRef)
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right')
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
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
        map.setPaintProperty('building-3d', 'fill-extrusion-opacity', 0.94)
        map.setPaintProperty('building-3d', 'fill-extrusion-vertical-gradient', true)
      }
      installOsmFurniture(map)
      stopAdaptiveQuality = installAdaptiveQuality(map)
      void loadRealWeather(route.points[0].coordinate, furnitureController.signal).then((current) => {
        if (wrapRef.current) applyMapWeather(map, wrapRef.current, current)
        setWeather(`${current.label} · ${Math.round(current.temperatureC)} °C`)
      }).catch(() => {
        if (!furnitureController.signal.aborted) setWeather('Tiempo no disponible')
      })
      void loadRealOsmFurniture(map, route, furnitureController.signal).catch((error: unknown) => {
        if (!furnitureController.signal.aborted) console.warn('[Mobiliario OSM]', error)
      })
      const routeData = { type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: route.points.map((point) => [...point.coordinate]) } }
      map.addSource('demo-route', { type: 'geojson', data: routeData })
      // El coche y todas las partes del carril crecen juntos al acercar el mapa.
      const laneWidth = ['interpolate', ['linear'], ['zoom'], 13, 7, 16, 11, 17.8, 16, 19.5, 29, 21, 46] as maplibregl.ExpressionSpecification
      const routeWidth = ['interpolate', ['linear'], ['zoom'], 13, 3, 16, 6, 17.8, 10, 19.5, 18, 21, 28] as maplibregl.ExpressionSpecification
      const shadowWidth = ['interpolate', ['linear'], ['zoom'], 13, 12, 16, 16, 17.8, 21, 19.5, 37, 21, 58] as maplibregl.ExpressionSpecification
      const edgeOffset = ['interpolate', ['linear'], ['zoom'], 13, 3, 17.8, 6, 19.5, 11, 21, 17] as maplibregl.ExpressionSpecification
      const leftEdgeOffset = ['interpolate', ['linear'], ['zoom'], 13, -3, 17.8, -6, 19.5, -11, 21, -17] as maplibregl.ExpressionSpecification
      map.addLayer({ id: 'demo-route-shadow', type: 'line', source: 'demo-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#06101a', 'line-width': shadowWidth, 'line-opacity': .58, 'line-blur': 1.2 } })
      map.addLayer({ id: 'demo-route-lane', type: 'line', source: 'demo-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#183551', 'line-width': laneWidth, 'line-opacity': .94 } })
      map.addLayer({ id: 'demo-route-line', type: 'line', source: 'demo-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#167ee8', 'line-width': routeWidth } })
      map.addLayer({ id: 'demo-route-highlight', type: 'line', source: 'demo-route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#79c9ff', 'line-width': 1.5, 'line-opacity': .9 } })
      map.addLayer({ id: 'demo-route-edge-left', type: 'line', source: 'demo-route', paint: { 'line-color': '#e6f4ff', 'line-width': 1.1, 'line-offset': leftEdgeOffset, 'line-dasharray': [3, 3], 'line-opacity': .78 } })
      map.addLayer({ id: 'demo-route-edge-right', type: 'line', source: 'demo-route', paint: { 'line-color': '#e6f4ff', 'line-width': 1.1, 'line-offset': edgeOffset, 'line-dasharray': [3, 3], 'line-opacity': .78 } })
      addRouteArrow(map)
      installManeuverPreview(map)
      map.addSource('route-arrows', { type: 'geojson', data: createFixedRouteArrows(route) })
      map.addLayer({ id: 'demo-route-arrows', type: 'symbol', source: 'route-arrows', layout: { 'symbol-placement': 'point', 'icon-image': 'route-direction-arrow', 'icon-anchor': 'center', 'icon-offset': [0, 0], 'icon-rotate': ['get', 'bearing'], 'icon-size': ['interpolate', ['linear'], ['zoom'], 13, .55, 17.8, .82, 19.5, 1.45, 21, 2], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map' } })
      map.addSource('route-travelled', { type: 'geojson', data: { ...routeData, geometry: { ...routeData.geometry, coordinates: [routeData.geometry.coordinates[0], routeData.geometry.coordinates[0]] } } })
      map.addLayer({ id: 'route-travelled-line', type: 'line', source: 'route-travelled', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#65beff', 'line-width': routeWidth, 'line-opacity': .72 } })
      installGodsEyeLayers(map)
      // Los escudos de carretera del estilo base deben quedar sobre el carril azul.
      // El estilo repite CA-34 cada 200 px; damos más espacio para evitar la fila de carteles.
      if (map.getLayer('highway-shield-non-us')) {
        map.setLayoutProperty('highway-shield-non-us', 'symbol-spacing', 650)
        map.moveLayer('highway-shield-non-us')
      }
      map.moveLayer('demo-route-arrows')
      const bounds = new maplibregl.LngLatBounds()
      route.points.forEach((point) => bounds.extend([...point.coordinate]))
      map.fitBounds(bounds, { padding: { top: 110, right: 90, bottom: 150, left: 50 }, maxZoom: 15.8, duration: 0 })
      map.setPitch(58)
    })
    return () => {
      furnitureController.abort()
      window.clearTimeout(foldAttribution)
      if (globalRefreshRef.current !== null) window.clearInterval(globalRefreshRef.current)
      globalRefreshRef.current = null
      globalAbortRef.current?.abort()
      stopAdaptiveQuality()
      stopAnimation()
      photorealRef.current?.destroy()
      photorealRef.current = null
      marker.remove()
      map.remove()
      mapRef.current = null
    }
  }, [route, liveTelemetry])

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
