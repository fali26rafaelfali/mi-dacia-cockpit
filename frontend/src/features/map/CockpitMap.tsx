import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import type { Map as MapLibreMap } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import { DEMO_MAP_INITIAL_VIEW, OPENFREEMAP_LIBERTY } from '../demo/constants'
import type { DriveRoute, DriveTelemetry } from './types'
import { animateDriveMap, createVehicleMarker, type CameraMemory, type DriveCamera } from './animateDriveMap'
import { Cabin, type DashReadings } from './Cabin'
import { createCarCanvas, type CarCanvas } from './carView'
import { Icon, type IconName } from '../../components/Icon'
import { installOsmFurniture, loadRealOsmFurniture } from './OsmFurniture'
import { installLandscape, keepRouteClear, putNamesOnGround, relight, showPhoto } from './landscape'
import { installBusinessSigns, type Business, type BusinessSigns } from './businessSigns'
import { installAdaptiveQuality } from './MapEnvironment'
import { COVERED, pitchForZoom } from './followCamera'
import { labelInSpanish } from './mapLabels'
import { installRouteLayers, scaleRoute, showRoute } from './routeLayers'
import { cabinLayout, enterSeat, leaveSeat, preloadCabin, type CabinLayout } from './seatView'
import { enterGodsEyeView, installGodsEyeLayers, leaveGodsEyeView, loadAircraftNear } from './GodsEyeView'
import { followWeather, type ShownWeather } from './weatherDrive'

maplibregl.setWorkerUrl(`${import.meta.env.BASE_URL}assets/maplibre-gl-worker.mjs`)

function MapTool({ label, icon, pressed, disabled, onClick }: { label: string; icon: IconName; pressed: boolean; disabled?: boolean; onClick: () => void }) {
  return <button type="button" aria-pressed={pressed} disabled={disabled} onClick={onClick}><Icon name={icon} size={20} /><span>{label}</span></button>
}

/** Tiempo que se leen los créditos del mapa antes de plegarse en su botón. */
const ATTRIBUTION_VISIBLE_MS = 6_000
/** Una casa de diez metros mide así unos 7 píxeles y un bloque de pisos 20. A 14,5 era la mitad y no se distinguían. */
const LANDSCAPE_ZOOM = 15.5

/** Ruta entera a la vista, antes de salir. */
function showOverview(map: MapLibreMap, route: DriveRoute) {
  const bounds = new maplibregl.LngLatBounds()
  route.points.forEach((point) => bounds.extend([...point.coordinate]))
  map.setPadding({ top: 0, right: 0, bottom: 0, left: 0 })
  const camera = { padding: COVERED, maxZoom: 15.8, bearing: 0 }
  // Un viaje largo se ve entero desde arriba; tumbado, lo lejano saldría deformado.
  map.fitBounds(bounds, { ...camera, pitch: Math.min(35, pitchForZoom(map.cameraForBounds(bounds, camera)?.zoom ?? 14)), duration: 0 })
}

interface CockpitMapProps {
  route: DriveRoute
  telemetry: DriveTelemetry
  liveTelemetry: { current: DriveTelemetry }
  municipality?: string | null
  /** Se ve desde el asiento del conductor. */
  inside: boolean
  onEnter: () => void
  dash: DashReadings
  /** El negocio que tiene la tarjeta abierta. */
  businessId?: number | null
  /** Se ha tocado un cartel, o el mapa donde no hay ninguno. */
  onBusiness?: (business: Business | null) => void
}

export function CockpitMap({ route, telemetry, liveTelemetry, municipality, inside, onEnter, dash, businessId = null, onBusiness }: CockpitMapProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const vehicleRef = useRef<{ marker: ReturnType<typeof createVehicleMarker>; car: HTMLElement; carCanvas: CarCanvas; ground: HTMLElement; pinCar: HTMLElement } | null>(null)
  const cameraRef = useRef<DriveCamera | null>(null)
  const memoryRef = useRef<CameraMemory>({ follow: false, manualZoom: null, playing: false })
  const weatherRef = useRef<ReturnType<typeof followWeather> | null>(null)
  const signsRef = useRef<BusinessSigns | null>(null)
  /** El mapa se crea una sola vez, y al pasar de la demo al GPS cambian. */
  const signsInputRef = useRef({ liveTelemetry, onBusiness })
  useEffect(() => { signsInputRef.current = { liveTelemetry, onBusiness } })
  const [ready, setReady] = useState(false)
  const [away, setAway] = useState(false)
  const [close, setClose] = useState(false)
  const [cabin, setCabin] = useState<CabinLayout | null>(null)
  /** Cada vez que se entra o se sale, un fundido. */
  const [fades, setFades] = useState(0)
  const steeringRef = useRef<HTMLImageElement>(null)
  const insideRef = useRef(false)
  const steer = useCallback((degrees: number) => { if (steeringRef.current) steeringRef.current.style.transform = `rotate(${degrees.toFixed(2)}deg)` }, [])
  /** El de donde va el coche, y si va a llover más adelante. */
  const [{ weather, failed: weatherFailed, notice }, setWeather] = useState<ShownWeather>({ weather: null, failed: false, notice: null })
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
    if (next) onBusiness?.(null)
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
      relight(map)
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
    const carBody = document.createElement('canvas')
    carBody.className = 'cockpit-vehicle-pin__body'
    const carCanvas = createCarCanvas(carBody)
    closeCar.append(ground, carBody)
    markerNode.append(markerBubble, markerTip, closeCar)
    const map = new maplibregl.Map({
      container: hostRef.current,
      center: [...DEMO_MAP_INITIAL_VIEW.center],
      zoom: DEMO_MAP_INITIAL_VIEW.zoom,
      pitch: DEMO_MAP_INITIAL_VIEW.pitch,
      bearing: DEMO_MAP_INITIAL_VIEW.bearing,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
      maxTileCacheSize: 96,
      maxZoom: 21,
      // De cerca parte las calles en trozos de zoom 16, con 15 m de margen: en los de 17 la autovía no cabía y se veía el corte.
      zoomLevelsToOverscale: 5,
      maxPitch: 75,
      attributionControl: false,
      // Con dos dedos solo se acerca o se aleja: el mapa se giraba y se inclinaba sin querer.
      dragRotate: false,
      touchPitch: false,
      doubleClickZoom: false,
      bearingSnap: 0,
      locale: { 'AttributionControl.ToggleAttribution': 'Créditos del mapa', 'Map.Title': 'Mapa' },
    })
    // Los cambios de color y de ancho, de una vez: MapLibre guarda ya dibujado el suelo de cada tesela, y con su
    // transición de 0,3 s algunas se quedaban a medio cambiar, con la carretera marrón o la ruta de otro ancho.
    map.setStyle(OPENFREEMAP_LIBERTY, { transformStyle: (_before, style) => ({ ...style, transition: { duration: 0, delay: 0 } }) })
    map.setMissingStyleImageResolver((imageId) => {
      if (!map.hasImage(imageId)) {
        map.addImage(imageId, { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 0]) })
      }
    })
    map.touchZoomRotate.disableRotation()
    map.keyboard.disableRotation()
    mapRef.current = map
    const marker = createVehicleMarker(map, markerNode, DEMO_MAP_INITIAL_VIEW.center)
    vehicleRef.current = { marker, car: closeCar, carCanvas, ground, pinCar: markerCar }
    map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right')
    const foldAttribution = window.setTimeout(() => {
      const credits = map.getContainer().querySelector('.maplibregl-ctrl-attrib')
      credits?.classList.remove('maplibregl-compact-show')
      credits?.removeAttribute('open')
    }, ATTRIBUTION_VISIBLE_MS)
    map.on('load', () => {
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
      } catch (error) {
        console.warn('[Relieve real]', error)
      }
      installLandscape(map)
      labelInSpanish(map)
      installOsmFurniture(map)
      stopAdaptiveQuality = installAdaptiveQuality(map)
      installRouteLayers(map)
      installGodsEyeLayers(map)
      try {
        signsRef.current = installBusinessSigns(map, {
          live: () => signsInputRef.current.liveTelemetry.current,
          following: () => memoryRef.current.follow,
          onPick: (business) => signsInputRef.current.onBusiness?.(business),
        })
      } catch (error) {
        console.warn('[Negocios]', error)
      }
      setReady(true)
    })
    return () => {
      setReady(false)
      weatherRef.current?.stop()
      weatherRef.current = null
      window.clearTimeout(foldAttribution)
      if (globalRefreshRef.current !== null) window.clearInterval(globalRefreshRef.current)
      globalRefreshRef.current = null
      globalAbortRef.current?.abort()
      stopAdaptiveQuality()
      signsRef.current?.stop()
      signsRef.current = null
      photorealRef.current?.destroy()
      photorealRef.current = null
      marker.remove()
      carCanvas.remove()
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
      onElevation: (metres) => setAltitude(metres === null ? null : Math.round(metres)), onAwayChange: setAway, onCloseChange: setClose,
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
    if (insideRef.current) scaleRoute(map, route, true)
    keepRouteClear(map, route)
    signsRef.current?.setRoute(route)
    // En el fotograma siguiente ya se sabe si se está circulando con esta ruta o solo mirándola.
    const frame = requestAnimationFrame(() => {
      if (liveTelemetry.current.isPlaying || globalViewRef.current || insideRef.current) return
      cameraRef.current?.release()
      showOverview(map, route)
    })
    const controller = new AbortController()
    weatherRef.current ??= followWeather({ map, live: liveTelemetry, isAway: () => globalViewRef.current, onChange: setWeather })
    weatherRef.current.setRoute(route)
    loadRealOsmFurniture(map, route, controller.signal).catch((error: unknown) => {
      if (!controller.signal.aborted) console.warn('[Mobiliario OSM]', error)
    })
    return () => {
      cancelAnimationFrame(frame)
      controller.abort()
    }
  }, [route, ready, liveTelemetry])

  useEffect(() => {
    if (ready && mapRef.current) putNamesOnGround(mapRef.current, landscape && !globalView)
  }, [ready, landscape, globalView])

  useEffect(() => {
    const map = mapRef.current
    if (!ready || !map) return
    // Desde el asiento la foto solo se vería como un suelo borroso, y sin fachadas no hay calle.
    const photo = globalView || (satellite && !inside)
    showPhoto(map, photo)
    if (satellite && map.getLayer('satellite-imagery')) map.setLayoutProperty('satellite-imagery', 'visibility', photo ? 'visible' : 'none')
  }, [ready, satellite, globalView, inside])

  const night = weather ? !weather.isDay : false
  useEffect(() => {
    const signs = signsRef.current
    if (!ready || !signs) return
    signs.setNight(night)
    signs.setHidden(globalView)
    signs.setInside(inside)
    signs.select(businessId)
  }, [ready, night, globalView, inside, businessId])

  useEffect(() => { if (close) preloadCabin() }, [close])

  // Antes de pintar: el mapa se coloca detrás del parabrisas a la vez que cambia la distribución de la pantalla.
  const routeRef = useRef(route)
  useEffect(() => { routeRef.current = route }, [route])
  useLayoutEffect(() => {
    const map = mapRef.current
    const wrap = wrapRef.current
    if (!ready || !map || !wrap) return
    if (!inside) {
      // Al salir se mide aquí y no al deshacer: entonces la pantalla todavía tenía el ancho de dentro.
      map.resize()
      return
    }
    insideRef.current = true
    enterSeat(map, routeRef.current)
    setFades((count) => count + 1)
    const host = map.getContainer()
    const arrange = () => {
      const { clientWidth, clientHeight } = wrap
      if (!clientWidth || !clientHeight) return
      const layout = cabinLayout(clientWidth, clientHeight)
      const { left, top, width, height } = layout.map
      Object.assign(host.style, { inset: 'auto', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` })
      wrap.style.setProperty('--glass-right', `${left + width - clientWidth}px`)
      wrap.style.setProperty('--glass-bottom', `${top + height - clientHeight}px`)
      map.resize()
      map.setVerticalFieldOfView(layout.fovDeg)
      cameraRef.current?.sit({ fovDeg: layout.fovDeg, heightPx: height, onSteer: steer })
      setCabin(layout)
    }
    arrange()
    const observer = new ResizeObserver(arrange)
    observer.observe(wrap)
    return () => {
      observer.disconnect()
      insideRef.current = false
      setCabin(null)
      setFades((count) => count + 1)
      host.removeAttribute('style')
      if (mapRef.current !== map) return
      leaveSeat(map, routeRef.current)
      cameraRef.current?.sit(null)
    }
  }, [inside, ready, steer])

  const className = ['cockpit-map-wrap', globalView && 'cockpit-map-wrap--global', cabin && 'cockpit-map-wrap--inside',
    weather && !weather.isDay && 'cockpit-map-wrap--night', weather?.fog && 'cockpit-map-wrap--fog'].filter(Boolean).join(' ')
  return (
    <div className={className} ref={wrapRef}>
      <div className="cockpit-map" ref={hostRef} />
      {cabin && <Cabin layout={cabin} wheelRef={steeringRef} dash={dash} />}
      {fades > 0 && <div className="cockpit-map-fade" key={fades} />}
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
      <div className="cockpit-map-actions">
        {close && ready && !globalView && <button type="button" className="cockpit-map-enter" aria-label="Entrar en el coche" onClick={onEnter}><Icon name="wheel" size={24} />Entrar</button>}
        {away && !globalView && <button type="button" className="cockpit-map-recenter" onClick={() => cameraRef.current?.follow(landscapeRef.current ? LANDSCAPE_ZOOM : null)}><Icon name="locate" size={22} />Centrar</button>}
      </div>
      <div className="cockpit-map-place">
        <span className="cockpit-map-place__street"><Icon name="pin" size={18} /><span><strong>{telemetry.roadName || 'Vía sin nombre'}</strong><small>{municipality === null ? 'Localidad no disponible' : municipality || 'Buscando localidad…'}</small></span></span>
        <span><Icon name="cloud" size={16} />{weatherFailed ? 'Tiempo no disponible' : weather ? [weather.label, `${Math.round(weather.temperatureC)} °C`, notice].filter(Boolean).join(' · ') : 'Tiempo real…'}</span>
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
