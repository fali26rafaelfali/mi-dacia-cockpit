import { useEffect, useRef, useState } from 'react'
import { Speedometer, Tachometer } from './components/Gauges'
import { Header, QuickActions, SideMenu, Tabs, ToolDialog } from './components/Navigation'
import type { SideMenuSection } from './components/Navigation'
import { DriveHud, EnginePanel, StatusStrip, TripPanel, VehicleStatus } from './components/Panels'
import type { CockpitTab } from './components/cockpit.types'
import { RoutePlanner, type DemoLocation } from './components/RoutePlanner'
import { FoodStopsDialog } from './components/FoodStopsDialog'
import { EmergencyDialog } from './components/EmergencyDialog'
import { ParkingDialog } from './components/ParkingDialog'
import { RestoreDialog } from './components/RestoreDialog'
import { TripHistoryDialog } from './components/TripHistoryDialog'
import { fileStamp, formatKm } from './core/format'
import type { TrackPoint } from './core/types'
import { createBackup } from './features/backup/backup'
import { CockpitMap } from './features/map/CockpitMap'
import { LA_LINEA, SAN_ROQUE } from './features/demo/constants'
import { createFallbackRoute, distanceBetween, fetchDemoRoute } from './features/map/route'
import { rerouteWaitMs } from './features/map/reroute'
import type { Coordinate } from './features/map/types'
import { useDemoDrive } from './features/map/useDemoDrive'
import { useRealDrive } from './features/map/useRealDrive'
import { buildGpx, decodeTrack, gpxFileName } from './features/map/track'
import { getGuidancePresentation, getNavigationInstruction, getRemainingSeconds, getVoiceGuidance, shouldAnnounceGuidance, type VoiceGuidance } from './features/map/navigation'
import { selectFoodStopsAhead } from './features/map/routePlaces'
import { useRouteContext } from './features/map/useRouteContext'
import { useSpeech } from './hooks/useSpeech'
import { useObd } from './hooks/useObd'
import { useWakeLock } from './hooks/useWakeLock'
import './App.css'

function App() {
  const [route, setRoute] = useState(() => createFallbackRoute())
  const [routeReady, setRouteReady] = useState(false)
  const [routeLabels, setRouteLabels] = useState({ from: 'La Línea', to: 'San Roque' })
  const [destination, setDestination] = useState<DemoLocation>({ label: 'San Roque', coordinate: SAN_ROQUE })
  const [rerouting, setRerouting] = useState(false)
  const [rerouteFailed, setRerouteFailed] = useState(false)
  const [routePlannerOpen, setRoutePlannerOpen] = useState(false)
  const [foodDialogOpen, setFoodDialogOpen] = useState(false)
  const [emergencyOpen, setEmergencyOpen] = useState(false)
  const [parkingOpen, setParkingOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [restoreOpen, setRestoreOpen] = useState(false)
  const [driveMode, setDriveMode] = useState<'demo' | 'real'>('demo')
  const demo = useDemoDrive({ route, autoPlay: false })
  const real = useRealDrive({ route, enabled: driveMode === 'real' })
  const drive = driveMode === 'demo' ? demo : real
  const [tab, setTab] = useState<CockpitTab>('drive')
  const [menuOpen, setMenuOpen] = useState(false)
  const [tool, setTool] = useState<{ title: string; text: string } | null>(null)
  const [theme, setTheme] = useState(() => localStorage.getItem('cockpit_theme') ?? 'dark')
  const [wakeWanted, setWakeWanted] = useState(() => localStorage.getItem('cockpit_wake') !== '0')
  const [hudMode, setHudMode] = useState(false)
  const routeRequestRef = useRef<AbortController | null>(null)
  const demoMaxSpeedRef = useRef(0)
  const spokenManeuversRef = useRef(new Map<string, VoiceGuidance['stage']>())
  const spokenMunicipalityRef = useRef('')
  const lastRerouteRef = useRef(0)
  const lastRerouteCoordinateRef = useRef<Coordinate | null>(null)
  const latestGpsCoordinateRef = useRef(real.gpsCoordinate)
  const [clock, setClock] = useState(() => new Date())
  const { speak, stopSpeaking } = useSpeech('es-ES')
  const lastNavigationSpeechRef = useRef(0)
  const obd = useObd()
  const wakeLock = useWakeLock(wakeWanted)
  const routeContext = useRouteContext(route, drive.telemetry.distanceM)
  const foodStopsAhead = selectFoodStopsAhead(routeContext.foodStops, drive.telemetry.distanceM)

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    routeRequestRef.current = controller
    void fetchDemoRoute(LA_LINEA, SAN_ROQUE, controller.signal)
      .then((roadRoute) => setRoute(roadRoute))
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setRouteReady(true)
        if (routeRequestRef.current === controller) routeRequestRef.current = null
      })
    return () => controller.abort()
  }, [])

  const telemetryMode = driveMode === 'demo' ? 'demo' : obd.connected ? 'obd' : 'gps'
  const speed = driveMode === 'real' && obd.data.speedKph !== undefined ? obd.data.speedKph : drive.telemetry.speedKph
  const rpm = driveMode === 'demo' ? speed ? 850 + speed * 31 : 0 : obd.data.rpm ?? 0
  if (driveMode === 'demo') demoMaxSpeedRef.current = Math.max(demoMaxSpeedRef.current, speed)
  const remainingKm = Math.max(0, (route.distanceM - drive.telemetry.distanceM) / 1000)
  const durationMinutes = Math.max(0, Math.round(drive.telemetry.elapsedS / 60))
  const tripKm = (driveMode === 'real' ? real.tripM : drive.telemetry.distanceM) / 1000
  const averageKmh = drive.telemetry.elapsedS > 1 ? tripKm / (drive.telemetry.elapsedS / 3600) : 0
  const averageConsumption = 6.2
  const consumedLiters = tripKm * averageConsumption / 100
  const simulatedFuelPercent = Math.max(0, 72 - consumedLiters / 50 * 100)
  const fuelPercent = driveMode === 'demo' ? simulatedFuelPercent : obd.data.fuelPercent ?? 0
  const coolantC = driveMode === 'demo' ? Math.round(Math.min(89, 62 + drive.telemetry.elapsedS * .18)) : obd.data.coolantC ?? 0
  const oilC = driveMode === 'demo' ? Math.round(Math.min(94, 58 + drive.telemetry.elapsedS * .2)) : obd.data.oilC ?? 0
  const engineLoad = driveMode === 'demo' ? speed ? Math.min(88, 24 + speed * .48) : 0 : obd.data.engineLoadPercent ?? 0
  const throttle = driveMode === 'demo' ? speed ? Math.min(72, 12 + speed * .34) : 0 : obd.data.throttlePercent ?? 0
  const instantConsumption = driveMode === 'demo' && speed ? 4.8 + engineLoad * .035 : 0
  const batteryVoltage = driveMode === 'demo' ? speed ? 14.2 : 12.6 : obd.data.batteryVoltage ?? 0
  const ecoScore = Math.max(55, 100 - Math.max(0, speed - 90) * .45 - throttle * .08)
  const estimatedGear = speed < 2 ? 'N' : speed < 18 ? '1ª' : speed < 32 ? '2ª' : speed < 48 ? '3ª' : speed < 68 ? '4ª' : speed < 88 ? '5ª' : '6ª'
  const navigation = getNavigationInstruction(route, drive.telemetry.distanceM, routeLabels.to)
  const guidance = getGuidancePresentation(navigation, drive.telemetry.roadName, routeLabels.to)
  const remainingSeconds = getRemainingSeconds(route, drive.telemetry.distanceM)
  // Sin saber en qué punto de la ruta está el coche no se puede dar ni la llegada ni indicaciones de giro.
  const onRoute = driveMode === 'demo' || (real.hasFix && !real.offRoute)
  const guidanceNotice = onRoute ? undefined
    : real.offRoute ? { title: 'Fuera de ruta', detail: rerouting ? 'Recalculando ruta…' : rerouteFailed ? 'No se pudo recalcular, reintentando' : 'Se recalculará enseguida' }
    : { title: 'Esperando señal GPS', detail: 'La guía empezará al tener tu posición' }
  const arrivalTime = remainingSeconds === null || !onRoute
    ? '–'
    : new Date(clock.getTime() + remainingSeconds * 1000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  const headerStatus = driveMode === 'demo' ? { label: 'Modo demo', connected: false }
    : obd.connected ? { label: 'Vehículo conectado', connected: true }
    : real.error ? { label: 'Sin GPS', connected: false }
    : real.hasFix ? { label: 'GPS activo · sin OBD', connected: true }
    : { label: 'Buscando GPS…', connected: false }

  useEffect(() => {
    spokenManeuversRef.current.clear()
    spokenMunicipalityRef.current = ''
  }, [route])

  useEffect(() => {
    latestGpsCoordinateRef.current = real.gpsCoordinate
  }, [real.gpsCoordinate])

  useEffect(() => {
    if (!drive.telemetry.isPlaying || !onRoute || !navigation.maneuver) return
    const maneuverId = `${Math.round(navigation.maneuver.distanceM)}-${navigation.maneuver.type}`
    const voice = getVoiceGuidance(navigation, drive.telemetry.roadName, speed)
    if (!voice || !shouldAnnounceGuidance(spokenManeuversRef.current.get(maneuverId), voice.stage)) return
    if (voice.stage !== 'now' && Date.now() - lastNavigationSpeechRef.current < 8_000) return
    if (speak(voice.message)) {
      spokenManeuversRef.current.set(maneuverId, voice.stage)
      lastNavigationSpeechRef.current = Date.now()
    }
  }, [drive.telemetry.isPlaying, drive.telemetry.roadName, navigation, onRoute, speed, speak])

  useEffect(() => {
    if (!drive.telemetry.isPlaying) stopSpeaking()
  }, [drive.telemetry.isPlaying, stopSpeaking])

  useEffect(() => {
    const locality = routeContext.municipality.trim()
    if (!drive.telemetry.isPlaying || !locality || navigation.distanceM <= Math.max(350, speed / 3.6 * 25) || Date.now() - lastNavigationSpeechRef.current < 12_000 || spokenMunicipalityRef.current === locality) return
    if (speak(`Circulas por ${locality}`, false)) spokenMunicipalityRef.current = locality
  }, [drive.telemetry.isPlaying, navigation.distanceM, routeContext.municipality, speed, speak])

  useEffect(() => {
    const offRouteSinceMs = real.offRouteSinceMs
    if (driveMode !== 'real' || !offRouteSinceMs || !real.offRoute) return
    let timer = 0
    let controller: AbortController | null = null
    // Mientras siga fuera de ruta se vuelve a intentar: un fallo de red no puede dejar la guía parada.
    const tryReroute = () => {
      const gpsCoordinate = latestGpsCoordinateRef.current
      const waitMs = rerouteWaitMs({
        nowMs: Date.now(),
        offRouteSinceMs,
        lastAttemptMs: lastRerouteRef.current,
        busy: routeRequestRef.current !== null || !gpsCoordinate,
        movedSinceRerouteM: gpsCoordinate && lastRerouteCoordinateRef.current
          ? distanceBetween(lastRerouteCoordinateRef.current, gpsCoordinate)
          : null,
      })
      if (waitMs > 0 || !gpsCoordinate) { timer = window.setTimeout(tryReroute, waitMs); return }
      lastRerouteRef.current = Date.now()
      const request = new AbortController()
      controller = request
      routeRequestRef.current = request
      setRerouting(true)
      setRouteReady(false)
      void fetchDemoRoute(gpsCoordinate, destination.coordinate, request.signal)
        .then((nextRoute) => {
          if (request.signal.aborted) return
          lastRerouteCoordinateRef.current = gpsCoordinate
          setRerouteFailed(false)
          setRoute(nextRoute)
          setRouteLabels({ from: 'Ubicación actual', to: destination.label })
        })
        .catch(() => {
          if (request.signal.aborted) return
          setRerouteFailed(true)
          timer = window.setTimeout(tryReroute, 1_000)
        })
        .finally(() => {
          if (routeRequestRef.current === request) {
            routeRequestRef.current = null
            setRerouting(false)
            setRouteReady(true)
          }
        })
    }
    tryReroute()
    return () => {
      window.clearTimeout(timer)
      controller?.abort()
      setRerouteFailed(false)
    }
  }, [destination, driveMode, real.offRoute, real.offRouteSinceMs])
  const resetTrip = () => {
    if (driveMode === 'demo') {
      demoMaxSpeedRef.current = 0
      demo.reset()
    } else if (!real.reset()) {
      showTool('No se ha reiniciado', 'No queda sitio en la tablet para guardar este viaje, así que sigue abierto. Descarga y borra alguno en "Historial de viajes" y vuelve a intentarlo.')
      return
    }
    spokenManeuversRef.current.clear()
    stopSpeaking()
    lastNavigationSpeechRef.current = 0
  }
  const toggleObd = async () => {
    if (obd.connected) { obd.disconnect(); return }
    const connected = await obd.connect()
    if (connected) {
      setDriveMode('real')
      setTab('engine')
    }
  }
  const chooseDemoRoute = async (from: DemoLocation, to: DemoLocation) => {
    routeRequestRef.current?.abort()
    lastRerouteCoordinateRef.current = null
    const controller = new AbortController()
    routeRequestRef.current = controller
    setRouteReady(false)
    try {
      const nextRoute = await fetchDemoRoute(from.coordinate, to.coordinate, controller.signal)
      // Solo si hay ruta nueva: un fallo de red no debe tocar el viaje en curso.
      demo.reset()
      demoMaxSpeedRef.current = 0
      if (driveMode === 'real') real.play()
      setRoute(nextRoute)
      setDestination(to)
      setRouteLabels({ from: from.label, to: to.label })
      setRoutePlannerOpen(false)
    } finally {
      if (routeRequestRef.current === controller) {
        routeRequestRef.current = null
        setRouteReady(true)
      }
    }
  }

  const showTool = (title: string, text: string) => setTool({ title, text })
  const obdTool = (title: string) => showTool(title, 'Conecta un adaptador Bluetooth OBD al vehículo para consultar datos reales. La demostración no crea códigos, VIN ni estados de avería inventados.')
  const download = (name: string, content: string, type: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.click()
    URL.revokeObjectURL(url)
  }
  const exportBackup = () => {
    download(`cockpit-backup-${fileStamp(Date.now())}.json`, JSON.stringify(createBackup(), null, 2), 'application/json')
    showTool('Copia de seguridad', 'Copia enviada a las descargas de la tablet. Guárdala también fuera de ella, por si se estropea o se pierde. Incluye tus ajustes y los lugares y horas de tus recorridos, sin contraseña. Para recuperarla usa "Restaurar copia".')
  }
  const reloadSettings = () => {
    setTheme(localStorage.getItem('cockpit_theme') ?? 'dark')
    setWakeWanted(localStorage.getItem('cockpit_wake') !== '0')
  }
  const downloadTrack = (track: TrackPoint[][], tripM: number) => {
    download(gpxFileName(track), buildGpx(track), 'application/gpx+xml')
    showTool('Descargar recorrido', `Recorrido de ${formatKm(tripM)} enviado a las descargas de la tablet. Incluye lugares y horas exactas: tenlo en cuenta antes de compartirlo.`)
  }
  const downloadGpx = () => {
    const track = real.getTrack().filter((points) => points.length > 1)
    if (!track.length) {
      showTool('Descargar recorrido', 'No hay ningún recorrido en curso. Se graba solo mientras conduces con REAL GPS; la demo no se graba. Los viajes terminados están en "Historial de viajes".')
      return
    }
    downloadTrack(track, real.tripM)
  }
  const realTripKm = formatKm(real.tripM)
  const recording = driveMode === 'real' && real.telemetry.isPlaying && real.hasFix && !real.error
  const recordedSince = real.getTrack()[0]?.[0]?.[2]
  const recordedSinceText = recordedSince ? ` desde el ${new Date(recordedSince).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}` : ''
  const recordingInfo = real.saveFailed && real.tripM > 0
    ? { state: 'Sin guardar', text: `Hay ${realTripKm} grabados, pero la tablet no deja guardarlos. Descárgalos antes de cerrar la app o se perderán.` }
    : recording
    ? { state: 'Grabando', text: `Se está grabando tu recorrido real: ${realTripKm}. Deja la app abierta y la pantalla encendida: si cambias de aplicación, ese tramo no se graba.` }
    : real.tripM > 0
      ? { state: 'En pausa', text: `Hay ${realTripKm} guardados en esta tablet${recordedSinceText}. Si conduces con REAL GPS se suman a este recorrido. Para empezar otro pulsa "Reiniciar recorrido": este pasará al historial.` }
      : { state: 'Parada', text: 'La grabación empieza sola al conducir con REAL GPS. La demo no se graba.' }
  const cycleTheme = () => {
    const next = theme === 'dark' ? 'light' : theme === 'light' ? 'system' : 'dark'
    setTheme(next)
    localStorage.setItem('cockpit_theme', next)
  }
  const toggleWakeLock = () => {
    const next = !wakeWanted
    setWakeWanted(next)
    localStorage.setItem('cockpit_wake', next ? '1' : '0')
  }
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await document.documentElement.requestFullscreen()
    } catch { showTool('Pantalla completa', 'Este navegador no permitió activar la pantalla completa.') }
  }
  // Refleja si el bloqueo está concedido de verdad, no solo si se ha pedido.
  const wakeLabel = !wakeWanted ? 'Desactivada' : wakeLock.active ? 'Activada' : wakeLock.supported ? 'No concedida' : 'No compatible'
  const themeLabel = theme === 'dark' ? 'Oscuro' : theme === 'light' ? 'Claro' : 'Automático'
  const menuSections: SideMenuSection[] = [
    { id: 'faults', label: 'Averías', items: [
      { id: 'dtc', label: 'Ver averías', subtitle: 'Códigos de fallo guardados', icon: '⚠', onSelect: () => obdTool('Ver averías') },
      { id: 'dtc-list', label: 'Lista de averías', subtitle: 'Buscar qué significa un código', icon: '⌕', onSelect: () => obdTool('Lista de averías') },
      { id: 'mil', label: 'Estado del testigo', subtitle: 'Luz del motor', icon: '◉', onSelect: () => obdTool('Estado del testigo') },
      { id: 'itv', label: 'Check pre-ITV', subtitle: 'Comprobación mediante OBD', icon: '✓', onSelect: () => obdTool('Check pre-ITV') },
      { id: 'pending', label: 'Códigos pendientes', subtitle: 'Fallos en proceso y permanentes', icon: '◷', onSelect: () => obdTool('Códigos pendientes') },
      { id: 'freeze', label: 'Datos congelados', subtitle: 'Sensores en el momento del fallo', icon: '❄', onSelect: () => obdTool('Datos congelados') },
      { id: 'clear', label: 'Borrar averías', subtitle: 'Requiere conexión y confirmación', icon: '⌫', danger: true, onSelect: () => obdTool('Borrar averías') },
      { id: 'vin', label: 'Ver VIN', subtitle: 'Número de bastidor', icon: '#', onSelect: () => obdTool('Ver VIN') },
      { id: 'diag', label: 'Diagnóstico de datos', subtitle: 'Datos disponibles del vehículo', icon: '⌁', onSelect: () => { setTab('engine'); showTool('Diagnóstico', 'Panel del motor abierto. Conecta OBD para sustituir la demostración por datos reales.') } },
    ] },
    { id: 'journey', label: 'Viaje y mapa', items: [
      { id: 'route-demo', label: 'Elegir ruta demo', subtitle: `${routeLabels.from} → ${routeLabels.to}`, icon: '↗', onSelect: () => setRoutePlannerOpen(true) },
      { id: 'food-route', label: 'Comer en ruta', subtitle: routeContext.foodLoading ? 'Buscando lugares reales…' : `${foodStopsAhead.length} opciones próximas`, icon: '🍴', onSelect: () => setFoodDialogOpen(true) },
      { id: 'history', label: 'Historial de viajes', subtitle: 'Trayectos guardados y total', icon: '↶', onSelect: () => setHistoryOpen(true) },
      { id: 'radars', label: 'Radares', subtitle: 'Avisos mediante GPS', icon: '⌖', onSelect: () => showTool('Radares', 'El servicio de radares está preparado para conectarse al bloque de navegación.') },
      { id: 'parking', label: '¿Dónde aparqué?', subtitle: 'Ver o guardar la posición del coche', icon: 'P', onSelect: () => setParkingOpen(true) },
      { id: 'prices', label: 'Precios de gasolineras', subtitle: 'Combustibles cercanos', icon: '⛽', onSelect: () => showTool('Precios de gasolineras', 'El servicio de precios queda identificado para conectarlo al servidor FastAPI.') },
      { id: 'refuels', label: 'Repostajes', subtitle: 'Consumo y gasto mensual', icon: '◒', onSelect: () => showTool('Repostajes', 'No hay repostajes guardados todavía.') },
      { id: 'gpx', label: 'Grabar ruta', subtitle: 'Se graba sola con REAL GPS', icon: '●', state: recordingInfo.state, onSelect: () => showTool('Grabar ruta', recordingInfo.text) },
      { id: 'gpx-download', label: 'Descargar recorrido GPX', subtitle: 'Por dónde has ido de verdad', icon: '↓', onSelect: downloadGpx },
    ] },
    { id: 'screen', label: 'Pantalla y sistema', items: [
      { id: 'fullscreen', label: 'Pantalla completa', subtitle: 'Ocultar las barras del navegador', icon: '⛶', onSelect: () => { void toggleFullscreen() } },
      { id: 'theme', label: 'Tema', subtitle: 'Claro, oscuro o automático', icon: '☼', state: themeLabel, onSelect: cycleTheme },
      { id: 'wake', label: 'Pantalla siempre encendida', subtitle: 'Evitar el bloqueo de la tablet', icon: '◐', state: wakeLabel, onSelect: toggleWakeLock },
      { id: 'settings', label: 'Ajustes', subtitle: 'Unidades, voz y límites', icon: '⚙', onSelect: () => showTool('Ajustes', `Tema: ${themeLabel}. Pantalla siempre encendida: ${wakeLabel.toLocaleLowerCase('es')}. Los ajustes permanecen guardados en esta tablet.`) },
      { id: 'backup', label: 'Copia de seguridad', subtitle: 'Exportar los datos de la tablet', icon: '⇧', onSelect: exportBackup },
      { id: 'restore', label: 'Restaurar copia', subtitle: 'Recuperar viajes y ajustes', icon: '⇩', onSelect: () => setRestoreOpen(true) },
      { id: 'hud', label: 'Modo HUD', subtitle: 'Reflejar en el parabrisas', icon: '◇', state: hudMode ? 'Activado' : 'Normal', onSelect: () => setHudMode((active) => !active) },
      { id: 'sos', label: 'Emergencia (SOS)', subtitle: 'Mostrar ayuda y posición', icon: 'SOS', danger: true, onSelect: () => setEmergencyOpen(true) },
    ] },
  ]

  return (
    <main className={hudMode ? 'cockpit-shell cockpit-shell--hud' : 'cockpit-shell'} data-theme={theme}>
      <Header time={clock} title="MI DACIA" profileName="Sandero Stepway" connected={headerStatus.connected} statusLabel={headerStatus.label} onMenuClick={() => setMenuOpen(true)} />
      <section className="cockpit-main">
        <aside className="cockpit-left-rail">
          <div className="cockpit-drive-mode" role="group" aria-label="Modo de conducción">
            <button className={driveMode === 'demo' ? 'is-active' : ''} type="button" onClick={() => setDriveMode('demo')}>DEMO</button>
            <button className={driveMode === 'real' ? 'is-active' : ''} type="button" onClick={() => setDriveMode('real')}>REAL GPS</button>
          </div>
          <div className="cockpit-mode"><span className={drive.telemetry.isPlaying && (!('hasFix' in drive) || drive.hasFix) ? 'cockpit-live-dot' : ''} />{
            driveMode === 'demo'
              ? drive.telemetry.isPlaying ? 'DEMO EN VIVO' : 'DEMO LISTO'
              : real.error ? 'GPS SIN CONEXIÓN' : real.hasFix ? `GPS REAL · ±${Math.round(real.accuracyM ?? 0)} M` : 'BUSCANDO GPS…'
          }</div>
          {driveMode === 'real' && real.error && <p className="cockpit-gps-error">{real.error}</p>}
          {driveMode === 'real' && real.offRoute && <p className="cockpit-gps-warning">{rerouting ? 'Recalculando ruta…' : rerouteFailed ? 'Fuera de ruta · no se pudo recalcular, reintentando' : 'Fuera de ruta · se recalculará enseguida'}</p>}
          {/* Sin señal de límite: la app no tiene ninguna fuente fiable de límites reales. */}
          <Speedometer speed={speed} size={230} />
          <Tachometer rpm={rpm} size={188} />
          <button className="cockpit-route-select-button" type="button" onClick={() => setRoutePlannerOpen(true)}>↗ {routeLabels.from} → {routeLabels.to}</button>
          <button className="cockpit-demo-button" type="button" disabled={!routeReady} onClick={drive.telemetry.isPlaying ? drive.pause : drive.play}>
            {!routeReady ? 'Calculando ruta…' : driveMode === 'real' ? drive.telemetry.isPlaying ? 'Pausar GPS' : 'Iniciar GPS real' : drive.telemetry.isPlaying ? 'Pausar demo' : drive.telemetry.progress > 0 ? 'Continuar demo' : 'Probar demo'}
          </button>
          <button className="cockpit-reset-button" type="button" onClick={resetTrip}>Reiniciar recorrido</button>
        </aside>
        <section className="cockpit-center-stage">
          <CockpitMap mode={driveMode} route={route} telemetry={drive.telemetry} liveTelemetry={drive.liveTelemetry} fromLabel={driveMode === 'real' ? 'Ubicación actual' : routeLabels.from} toLabel={routeLabels.to} municipality={routeContext.municipality} />
          <DriveHud notice={guidanceNotice} instruction={guidance.instruction} distanceLabel={navigation.distanceLabel} arrow={guidance.arrow} roadName={guidance.roadName} lanes={navigation.distanceM <= 700 ? navigation.maneuver?.lanes : undefined} destination={routeLabels.to} arrivalTime={arrivalTime} remainingKm={Number(remainingKm.toFixed(1))} heading={`${Math.round(drive.telemetry.bearingDeg)}°`} />
        </section>
        <aside className="cockpit-right-rail">
          <Tabs activeTab={tab} onChange={setTab} />
          <div className="cockpit-tab-content" id={`cockpit-panel-${tab}`} role="tabpanel" aria-labelledby={`cockpit-tab-${tab}`}>
            {tab === 'drive' && <VehicleStatus dataMode={telemetryMode} fuelPercent={driveMode === 'demo' ? fuelPercent : obd.data.fuelPercent} rangeKm={Math.round(fuelPercent / 100 * 675)} batteryVoltage={driveMode === 'demo' ? batteryVoltage : obd.data.batteryVoltage} speedKmh={speed} rpm={driveMode === 'demo' ? rpm : obd.data.rpm} coolantC={driveMode === 'demo' ? coolantC : obd.data.coolantC} tripKm={tripKm} />}
            {tab === 'trip' && <TripPanel dataMode={telemetryMode} onReset={resetTrip} trip={{ distanceKm: tripKm, durationMinutes, durationSeconds: drive.telemetry.elapsedS, averageKmh: Math.round(averageKmh), maxSpeedKmh: driveMode === 'real' ? real.maxSpeedKph : demoMaxSpeedRef.current, consumptionL100Km: driveMode === 'demo' ? averageConsumption : 0, consumedLiters: driveMode === 'demo' ? consumedLiters : 0, costEuro: driveMode === 'demo' ? consumedLiters * 1.72 : 0, gear: driveMode === 'demo' ? estimatedGear : '–', headingDeg: drive.telemetry.bearingDeg, altitudeM: driveMode === 'real' ? real.altitudeM ?? undefined : undefined, ecoScore: driveMode === 'demo' ? ecoScore : undefined }} />}
            {tab === 'engine' && <EnginePanel dataMode={telemetryMode} coolantC={driveMode === 'demo' ? coolantC : obd.data.coolantC} oilC={driveMode === 'demo' ? oilC : obd.data.oilC} instantConsumption={driveMode === 'demo' ? instantConsumption : undefined} averageConsumption={driveMode === 'demo' ? averageConsumption : undefined} ecoScore={driveMode === 'demo' ? ecoScore : undefined} rpm={driveMode === 'demo' ? rpm : obd.data.rpm} speedKmh={speed} batteryVoltage={driveMode === 'demo' ? batteryVoltage : obd.data.batteryVoltage} engineLoadPercent={driveMode === 'demo' ? engineLoad : obd.data.engineLoadPercent} throttlePercent={driveMode === 'demo' ? throttle : obd.data.throttlePercent} intakeC={driveMode === 'demo' ? 21 : obd.data.intakeC} fuelPercent={driveMode === 'demo' ? fuelPercent : obd.data.fuelPercent} runtimeSeconds={driveMode === 'demo' ? drive.telemetry.elapsedS : undefined} onConnect={() => { void toggleObd() }} connectLabel={obd.connecting ? 'Conectando con OBD…' : obd.connected ? `Desconectar ${obd.deviceName}` : 'Conectar OBD Bluetooth'} obdError={obd.error} />}
          </div>
          <StatusStrip items={[{ id: 'gps', label: 'GPS', value: driveMode === 'demo' ? 'Demo' : real.hasFix ? `±${Math.round(real.accuracyM ?? 0)} m` : 'Buscando', icon: '⌖' }, { id: 'range', label: 'Autonomía', value: driveMode === 'demo' ? '486 km' : obd.connected && obd.data.fuelPercent !== undefined ? `${Math.round(obd.data.fuelPercent / 100 * 675)} km` : 'Sin dato', icon: '◒' }, { id: 'obd', label: 'OBD', value: obd.connecting ? 'Conectando' : obd.connected ? 'Conectado' : obd.supported ? 'Disponible' : 'No compatible', icon: '⌁' }]} />
          <QuickActions actions={[{ id: 'route', label: 'Ruta', icon: '↗', active: true, onClick: () => setRoutePlannerOpen(true) }, { id: 'fuel', label: 'Combustible', icon: '◒', onClick: () => setTab('drive') }, { id: 'parking', label: 'Aparcar', icon: 'P', onClick: () => setParkingOpen(true) }, { id: 'food', label: 'Comer', icon: '🍴', onClick: () => setFoodDialogOpen(true) }]} />
        </aside>
      </section>
      <SideMenu open={menuOpen} onClose={() => setMenuOpen(false)} sections={menuSections} vehicleName="Sandero Stepway" />
      {routePlannerOpen && <RoutePlanner fromLabel={driveMode === 'real' ? 'Ubicación actual' : routeLabels.from} toLabel={routeLabels.to} onClose={() => setRoutePlannerOpen(false)} onApply={chooseDemoRoute} />}
      {foodDialogOpen && <FoodStopsDialog stops={foodStopsAhead} currentDistanceM={drive.telemetry.distanceM} loading={routeContext.foodLoading} error={routeContext.foodError} onClose={() => setFoodDialogOpen(false)} />}
      {historyOpen && <TripHistoryDialog onDownload={(trip) => downloadTrack(decodeTrack(trip.track), trip.tripM)} onClose={() => setHistoryOpen(false)} />}
      {restoreOpen && <RestoreDialog onRestored={reloadSettings} onClose={() => setRestoreOpen(false)} />}
      {parkingOpen && <ParkingDialog lastKnown={real.lastFix} onClose={() => setParkingOpen(false)} />}
      {emergencyOpen && <EmergencyDialog lastKnown={real.lastFix} onClose={() => setEmergencyOpen(false)} />}
      {tool && <ToolDialog title={tool.title} text={tool.text} onClose={() => setTool(null)} />}
    </main>
  )
}

export default App
