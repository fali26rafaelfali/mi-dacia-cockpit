import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Speedometer, Tachometer } from './components/Gauges'
import { Header, QuickActions, SideMenu, Tabs, ToolDialog } from './components/Navigation'
import type { SideMenuSection } from './components/Navigation'
import { DriveHud, EnginePanel, StatusStrip, TripPanel, VehicleStatus } from './components/Panels'
import { Icon, type IconName } from './components/Icon'
import type { CockpitTab } from './components/cockpit.types'
import { RoutePlanner } from './components/RoutePlanner'
import { BusinessCard } from './components/BusinessCard'
import { FoodStopsDialog } from './components/FoodStopsDialog'
import { EmergencyDialog } from './components/EmergencyDialog'
import { ParkingDialog } from './components/ParkingDialog'
import { RestoreDialog } from './components/RestoreDialog'
import { ResumeDialog } from './components/ResumeDialog'
import { TripHistoryDialog } from './components/TripHistoryDialog'
import { BackupDialog } from './components/BackupDialog'
import { FaultCodesDialog } from './components/FaultCodesDialog'
import { FuelPricesDialog } from './components/FuelPricesDialog'
import { MaintenanceDialog } from './components/MaintenanceDialog'
import { RefuelsDialog } from './components/RefuelsDialog'
import { SettingsDialog } from './components/SettingsDialog'
import { fileStamp, formatKm } from './core/format'
import { cockpitStorage } from './core/storage'
import type { CockpitSettings, Destination, FuelStation, Places, SavedPlace, TrackPoint } from './core/types'
import { createBackup, overdueBackupDays } from './features/backup/backup'
import { FUELS } from './features/fuel/fuelPrices'
import { byDate, refuelStats } from './features/fuel/refuels'
import { maintenanceAlerts } from './features/maintenance/maintenance'
import { CockpitMap } from './features/map/CockpitMap'
import type { Business } from './features/map/businessSigns'
import { LA_LINEA, SAN_ROQUE } from './features/demo/constants'
import { createFallbackRoute, distanceBetween, fetchDemoRoute } from './features/map/route'
import { rerouteWaitMs } from './features/map/reroute'
import type { Coordinate } from './features/map/types'
import { useDemoDrive } from './features/map/useDemoDrive'
import { NEW_TRIP_AFTER_MS, useRealDrive } from './features/map/useRealDrive'
import { buildGpx, decodeTrack, gpxFileName } from './features/map/track'
import { carriedStage, getGuidancePresentation, getNavigationInstruction, getRemainingSeconds, getThenInstruction, getVoiceGuidance, shouldAnnounceGuidance, type SpokenGuidance, type VoiceGuidance } from './features/map/navigation'
import { selectFoodStopsAhead } from './features/map/routePlaces'
import { rememberDestination } from './features/places/places'
import { useRouteContext } from './features/map/useRouteContext'
import { townPhrase, VOICE_TEST } from './features/voice/phrases'
import { useSpeech } from './hooks/useSpeech'
import { useSpeedWarning } from './hooks/useSpeedWarning'
import { useObd } from './hooks/useObd'
import { useResolvedTheme } from './hooks/useResolvedTheme'
import { useWakeLock } from './hooks/useWakeLock'
import { ARROW_ICONS } from './components/arrowIcons'
import './App.css'

type Dialog = 'route' | 'fuel' | 'food' | 'parking' | 'history' | 'refuels' | 'maintenance' | 'faults' | 'settings' | 'backup' | 'restore' | 'sos' | 'resume'

/** El de la demo: no es un sitio al que se haya pedido ir. */
const DEMO_DESTINATION: Destination = { label: 'San Roque', coordinate: SAN_ROQUE }
/** Más cerca que esto se da por llegado: casi nunca se aparca en la puerta. */
const ARRIVED_M = 150
const SAVE_DESTINATION_EVERY_MS = 60_000

/** El destino que quedó a medias al cerrarse la app, si no ha pasado tanto tiempo que ya sea otro viaje. */
function loadUnfinished(): SavedPlace | null {
  const saved = cockpitStorage.loadActiveDestination()
  return saved && Date.now() - saved.at < NEW_TRIP_AFTER_MS ? saved : null
}

function App() {
  const [route, setRoute] = useState(() => createFallbackRoute())
  const [routeReady, setRouteReady] = useState(false)
  const [routeLabels, setRouteLabels] = useState({ from: 'La Línea', to: 'San Roque' })
  const [destination, setDestination] = useState(DEMO_DESTINATION)
  const [unfinished] = useState(loadUnfinished)
  /** Se ha retomado el viaje y todavía no ha llegado la ruta desde donde está el coche. */
  const [resuming, setResuming] = useState(false)
  const [rerouting, setRerouting] = useState(false)
  const [rerouteFailed, setRerouteFailed] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(unfinished ? 'resume' : null)
  const [settings, setSettings] = useState(() => cockpitStorage.loadSettings())
  const [refuels, setRefuels] = useState(() => cockpitStorage.loadRefuels())
  const [maintenance, setMaintenance] = useState(() => cockpitStorage.loadMaintenance())
  const [places, setPlaces] = useState(() => cockpitStorage.loadPlaces())
  const [lastBackupAt, setLastBackupAt] = useState(() => cockpitStorage.loadLastBackup())
  const [driveMode, setDriveMode] = useState<'demo' | 'real'>('demo')
  const demo = useDemoDrive({ route, autoPlay: false })
  const real = useRealDrive({ route, enabled: driveMode === 'real' })
  const drive = driveMode === 'demo' ? demo : real
  const [tab, setTab] = useState<CockpitTab>('drive')
  const [menuOpen, setMenuOpen] = useState(false)
  const [tool, setTool] = useState<{ title: string; text: string; icon?: IconName } | null>(null)
  const [theme, setTheme] = useState(() => localStorage.getItem('cockpit_theme') ?? 'dark')
  const resolvedTheme = useResolvedTheme(theme)
  const [wakeWanted, setWakeWanted] = useState(() => localStorage.getItem('cockpit_wake') !== '0')
  const [hudMode, setHudMode] = useState(false)
  const [insideCar, setInsideCar] = useState(false)
  /** El negocio que se ha tocado en el mapa. */
  const [business, setBusiness] = useState<Business | null>(null)
  if (business && (dialog || menuOpen)) setBusiness(null)
  const routeRequestRef = useRef<AbortController | null>(null)
  const demoMaxSpeedRef = useRef(0)
  const spokenManeuversRef = useRef(new Map<string, VoiceGuidance['stage']>())
  const spokenMunicipalityRef = useRef('')
  const lastRerouteRef = useRef(0)
  const lastRerouteCoordinateRef = useRef<Coordinate | null>(null)
  const latestGpsCoordinateRef = useRef(real.gpsCoordinate)
  const latestCourseRef = useRef(real.courseDeg)
  const [clock, setClock] = useState(() => new Date())
  const { voiceEnabled } = settings
  const { speak: say, stopSpeaking, synthesisSupported, recordedVoice } = useSpeech('es-ES', settings.recordedVoice)
  const speak = useCallback((text: string, interrupt?: boolean, recorded?: string) => voiceEnabled && say(text, interrupt, recorded), [say, voiceEnabled])
  const lastGuidanceRef = useRef<SpokenGuidance | null>(null)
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
  useSpeedWarning(speed, settings.speedWarningKph, speak)
  const rpm = driveMode === 'demo' ? speed ? 850 + speed * 31 : 0 : telemetryMode === 'obd' ? obd.data.rpm : undefined
  if (driveMode === 'demo') demoMaxSpeedRef.current = Math.max(demoMaxSpeedRef.current, speed)
  const remainingM = Math.max(0, route.distanceM - drive.telemetry.distanceM)
  /** La ruta que hay en pantalla aún es la de la demo: nada de lo que diga vale para este viaje. */
  const awaitingRoute = driveMode === 'real' && resuming
  const remainingKm = awaitingRoute ? null : remainingM / 1000
  const shownLabels = awaitingRoute ? { from: 'Ubicación actual', to: destination.label } : routeLabels
  const durationMinutes = Math.max(0, Math.round(drive.telemetry.elapsedS / 60))
  const tripKm = (driveMode === 'real' ? real.tripM : drive.telemetry.distanceM) / 1000
  const averageKmh = drive.telemetry.elapsedS > 1 ? tripKm / (drive.telemetry.elapsedS / 3600) : 0
  // El consumo real solo se sabe por los repostajes apuntados: el GPS no lo mide.
  const measuredConsumption = refuelStats(refuels, clock.getTime()).averageL100Km
  const lastFuelPrice = byDate(refuels).at(-1)?.pricePerLiter ?? 0
  const alerts = maintenanceAlerts(maintenance, refuels, clock.getTime())
  // Una vez por hora basta: hay que leer todo el historial.
  const hour = Math.floor(clock.getTime() / 3_600_000)
  const backupDays = useMemo(() => overdueBackupDays(
    [...cockpitStorage.loadTripHistory().map(({ endedAt }) => endedAt), ...refuels.map(({ date }) => date), maintenance.updatedAt],
    lastBackupAt, hour * 3_600_000,
  ), [hour, lastBackupAt, maintenance, refuels])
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
  const onRoute = driveMode === 'demo' || (real.hasFix && !real.offRoute && !resuming)
  const arrived = driveMode === 'real' && real.gpsCoordinate !== null &&
    (distanceBetween(real.gpsCoordinate, destination.coordinate) < ARRIVED_M || (onRoute && remainingM < ARRIVED_M))
  const guidanceNotice = onRoute ? undefined
    : awaitingRoute && real.hasFix ? { title: `Hacia ${destination.label}`, detail: rerouteFailed ? 'No se pudo calcular la ruta, reintentando' : 'Calculando la ruta desde aquí…' }
    : real.offRoute ? { title: 'Fuera de ruta', detail: rerouting ? 'Recalculando ruta…' : rerouteFailed ? 'No se pudo recalcular, reintentando' : 'Se recalculará enseguida' }
    : { title: 'Esperando señal GPS', detail: 'La guía empezará al tener tu posición' }
  const distanceLabel = !navigation.maneuver ? 'Fin de la ruta' : `${guidance.approachingTurn ? 'En' : 'Durante'} ${navigation.distanceLabel}`
  const rangeKm = Math.round(fuelPercent / 100 * 675)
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
  }, [route])

  useEffect(() => {
    latestGpsCoordinateRef.current = real.gpsCoordinate
    latestCourseRef.current = real.courseDeg
  }, [real.gpsCoordinate, real.courseDeg])

  useEffect(() => {
    if (!drive.telemetry.isPlaying || !onRoute || !navigation.maneuver) return
    const maneuverId = `${Math.round(navigation.maneuver.distanceM)}-${navigation.maneuver.type}`
    const voice = getVoiceGuidance(navigation, drive.telemetry.roadName, speed)
    if (!voice) return
    const spoken = spokenManeuversRef.current
    const now = Date.now()
    const carried = spoken.has(maneuverId) ? undefined : carriedStage(lastGuidanceRef.current, navigation.maneuver, voice.stage, now)
    if (carried) spoken.set(maneuverId, carried)
    if (!shouldAnnounceGuidance(spoken.get(maneuverId), voice.stage)) return
    if (voice.stage !== 'now' && now - (lastGuidanceRef.current?.atMs ?? 0) < 8_000) return
    if (speak(voice.message, true, voice.recorded)) {
      spoken.set(maneuverId, voice.stage)
      lastGuidanceRef.current = { maneuver: navigation.maneuver, stage: voice.stage, atMs: now }
    }
  }, [drive.telemetry.isPlaying, drive.telemetry.roadName, navigation, onRoute, speed, speak])

  useEffect(() => {
    if (!drive.telemetry.isPlaying) stopSpeaking()
  }, [drive.telemetry.isPlaying, stopSpeaking])

  useEffect(() => {
    const locality = (routeContext.municipality ?? '').trim()
    if (!drive.telemetry.isPlaying || !locality || navigation.distanceM <= Math.max(350, speed / 3.6 * 25) || Date.now() - (lastGuidanceRef.current?.atMs ?? 0) < 12_000 || spokenMunicipalityRef.current === locality) return
    if (speak(townPhrase(locality), false)) spokenMunicipalityRef.current = locality
  }, [drive.telemetry.isPlaying, navigation.distanceM, routeContext.municipality, speed, speak])

  // Android puede cerrar la app a mitad de viaje: el destino queda apuntado hasta que se llega.
  useEffect(() => {
    if (driveMode !== 'real' || destination === DEMO_DESTINATION) return
    if (arrived) { cockpitStorage.saveActiveDestination(null); return }
    if (!real.telemetry.isPlaying) return
    const save = () => { cockpitStorage.saveActiveDestination({ ...destination, at: Date.now() }) }
    save()
    const timer = window.setInterval(save, SAVE_DESTINATION_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [arrived, destination, driveMode, real.telemetry.isPlaying])

  // Al retomar un viaje la ruta se pide igual que al salirse de ella, pero sin esperar.
  const needsRouteSinceMs = resuming ? 0 : real.offRoute ? real.offRouteSinceMs : null
  useEffect(() => {
    if (driveMode !== 'real' || needsRouteSinceMs === null) return
    let stopped = false
    let timer = 0
    let controller: AbortController | null = null
    // Mientras siga fuera de ruta se vuelve a intentar: un fallo de red no puede dejar la guía parada.
    const tryReroute = () => {
      const gpsCoordinate = latestGpsCoordinateRef.current
      const waitMs = rerouteWaitMs({
        nowMs: Date.now(),
        offRouteSinceMs: needsRouteSinceMs,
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
      void fetchDemoRoute(gpsCoordinate, destination.coordinate, request.signal, latestCourseRef.current)
        .then((nextRoute) => {
          if (request.signal.aborted) return
          lastRerouteCoordinateRef.current = gpsCoordinate
          setRerouteFailed(false)
          setRoute(nextRoute)
          setRouteLabels({ from: 'Ubicación actual', to: destination.label })
          setResuming(false)
        })
        .catch(() => {
          if (stopped) return
          // Si la canceló quien estaba eligiendo otra ruta, se sigue por si esa no sale.
          if (!request.signal.aborted) setRerouteFailed(true)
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
      stopped = true
      window.clearTimeout(timer)
      controller?.abort()
      setRerouteFailed(false)
    }
  }, [destination, driveMode, needsRouteSinceMs])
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
    lastGuidanceRef.current = null
  }
  const toggleObd = async () => {
    if (obd.connected) { obd.disconnect(); return }
    const connected = await obd.connect()
    if (connected) {
      setDriveMode('real')
      setTab('engine')
    }
  }
  const savePlaces = (next: Places) => {
    setPlaces(next)
    return cockpitStorage.savePlaces(next)
  }
  const chooseRoute = async (from: Destination, to: Destination) => {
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
      setResuming(false)
      setDestination(to)
      setRouteLabels({ from: from.label, to: to.label })
      savePlaces(rememberDestination(places, to, Date.now()))
      setDialog(null)
    } finally {
      if (routeRequestRef.current === controller) {
        routeRequestRef.current = null
        setRouteReady(true)
      }
    }
  }

  /** Salir de donde está el coche es ponerse a conducir: la demo solo se queda si se elige otra salida. */
  const goFromHere = async (here: Coordinate, to: Destination) => {
    await chooseRoute({ label: 'Ubicación actual', coordinate: here }, to)
    setDriveMode('real')
  }
  /** Sigue hacia donde se iba. El GPS arranca ya, para no perder kilómetros, y la ruta se pide en cuanto dé la posición. */
  const resumeTrip = (to: Destination) => {
    // La de la demo, si aún se estaba pidiendo.
    routeRequestRef.current?.abort()
    routeRequestRef.current = null
    setRouteReady(true)
    setDestination(to)
    setResuming(true)
    setDriveMode('real')
    setDialog(null)
  }
  const forgetTrip = () => {
    cockpitStorage.saveActiveDestination(null)
    setDialog(null)
  }
  const goToStation = (from: Coordinate, station: FuelStation) =>
    goFromHere(from, { label: station.name, address: [station.address, station.municipality].filter(Boolean).join(' · '), coordinate: [station.longitude, station.latitude] })

  const updateSettings = (patch: Partial<CockpitSettings>) => {
    const next = { ...settings, ...patch }
    setSettings(next)
    if (!next.voiceEnabled) stopSpeaking()
    if (!cockpitStorage.saveSettings(next)) showTool('Ajustes', 'La tablet no deja guardar este cambio: se perderá al cerrar la app.', 'sliders')
  }

  const showTool = (title: string, text: string, icon?: IconName) => setTool({ title, text, icon })
  const download = (name: string, content: string, type: string) => {
    const url = URL.createObjectURL(new Blob([content], { type }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = name
    anchor.click()
    URL.revokeObjectURL(url)
  }
  const exportBackup = () => {
    const now = Date.now()
    download(`cockpit-backup-${fileStamp(now)}.json`, JSON.stringify(createBackup(), null, 2), 'application/json')
    cockpitStorage.saveLastBackup(now)
    setLastBackupAt(now)
  }
  const reloadSaved = () => {
    setSettings(cockpitStorage.loadSettings())
    setRefuels(cockpitStorage.loadRefuels())
    setMaintenance(cockpitStorage.loadMaintenance())
    setPlaces(cockpitStorage.loadPlaces())
    setTheme(localStorage.getItem('cockpit_theme') ?? 'dark')
    setWakeWanted(localStorage.getItem('cockpit_wake') !== '0')
  }
  const downloadTrack = (track: TrackPoint[][], tripM: number) => {
    download(gpxFileName(track), buildGpx(track), 'application/gpx+xml')
    showTool('Descargar recorrido', `Recorrido de ${formatKm(tripM)} enviado a las descargas de la tablet. Incluye lugares y horas exactas: tenlo en cuenta antes de compartirlo.`)
  }
  const currentTrack = () => real.getTrack().filter((points) => points.length > 1)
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
      : { state: 'Sin empezar', text: 'La grabación empieza sola al conducir con REAL GPS. La demo no se graba.' }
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
  const closeDialog = () => setDialog(null)
  const open = (name: Dialog) => () => setDialog(name)
  const alertCount = alerts.length === 1 ? '1 aviso' : `${alerts.length} avisos`
  const menuSections: SideMenuSection[] = [
    { id: 'journey', label: 'Viaje', items: [
      { id: 'route', label: 'Elegir ruta', subtitle: `${shownLabels.from} → ${shownLabels.to}`, icon: 'route', onSelect: open('route') },
      { id: 'fuel', label: 'Gasolineras', subtitle: `Precios oficiales de ${FUELS[settings.fuelType].label}`, icon: 'fuel', onSelect: open('fuel') },
      { id: 'food', label: 'Comer en ruta', subtitle: routeContext.foodLoading ? 'Buscando lugares reales…' : routeContext.foodError ? 'El buscador no responde ahora' : `${foodStopsAhead.length} opciones próximas`, icon: 'food', onSelect: open('food') },
      { id: 'parking', label: '¿Dónde aparqué?', subtitle: 'Ver o guardar la posición del coche', icon: 'parking', onSelect: open('parking') },
      { id: 'history', label: 'Historial de viajes', subtitle: 'Viaje actual, anteriores y descargas', icon: 'history', state: recordingInfo.state === 'Sin empezar' ? undefined : recordingInfo.state, onSelect: open('history') },
    ] },
    { id: 'car', label: 'Coche', items: [
      { id: 'refuels', label: 'Repostajes', subtitle: 'Consumo real y gasto', icon: 'receipt', onSelect: open('refuels') },
      { id: 'maintenance', label: 'Mantenimiento', subtitle: 'ITV, seguro, aceite y neumáticos', icon: 'wrench', state: alerts.length ? alertCount : undefined, onSelect: open('maintenance') },
      { id: 'faults', label: 'Códigos de avería', subtitle: 'Buscar qué significa un código', icon: 'alert', onSelect: open('faults') },
    ] },
    { id: 'screen', label: 'Pantalla', items: [
      { id: 'theme', label: 'Tema', subtitle: 'Claro, oscuro o automático', icon: 'sun', state: themeLabel, onSelect: cycleTheme },
      { id: 'fullscreen', label: 'Pantalla completa', subtitle: 'Ocultar las barras del navegador', icon: 'fullscreen', onSelect: () => { void toggleFullscreen() } },
      { id: 'hud', label: 'Modo HUD', subtitle: 'Reflejar en el parabrisas', icon: 'windshield', state: hudMode ? 'Activado' : 'Normal', onSelect: () => setHudMode((active) => !active) },
    ] },
    { id: 'system', label: 'Sistema', items: [
      { id: 'settings', label: 'Ajustes', subtitle: 'Voz, velocidad y combustible', icon: 'sliders', state: voiceEnabled ? undefined : 'Sin voz', onSelect: open('settings') },
      { id: 'backup', label: 'Copia de seguridad', subtitle: 'Guardar o restaurar tus datos', icon: 'backup', state: backupDays === null ? undefined : 'Pendiente', onSelect: open('backup') },
      { id: 'sos', label: 'Emergencia (SOS)', subtitle: 'Mostrar ayuda y posición', icon: 'phone', danger: true, onSelect: open('sos') },
    ] },
  ]

  return (
    <main className={hudMode ? 'cockpit-shell cockpit-shell--hud' : 'cockpit-shell'} data-theme={resolvedTheme}>
      <Header time={clock} title="Mi Dacia" profileName="Sandero Stepway" connected={headerStatus.connected} statusLabel={headerStatus.label} onMenuClick={() => setMenuOpen(true)}>
        <div className="cockpit-segmented cockpit-drive-mode" role="group" aria-label="Modo de conducción">
          <button className={driveMode === 'demo' ? 'is-active' : ''} type="button" aria-pressed={driveMode === 'demo'} onClick={() => setDriveMode('demo')}>DEMO</button>
          <button className={driveMode === 'real' ? 'is-active' : ''} type="button" aria-pressed={driveMode === 'real'} onClick={() => setDriveMode('real')}>REAL GPS</button>
        </div>
        <StatusStrip items={[
          ...(driveMode === 'real' ? [{ id: 'gps', label: 'GPS', value: real.hasFix ? `±${Math.round(real.accuracyM ?? 0)} m` : 'Buscando', icon: 'locate' as const }] : []),
          { id: 'range', label: 'Autonomía', value: driveMode === 'demo' || (obd.connected && obd.data.fuelPercent !== undefined) ? `${rangeKm} km` : 'Sin dato', icon: 'fuel' },
          { id: 'obd', label: 'OBD', value: obd.connecting ? 'Conectando' : obd.connected ? 'Conectado' : obd.supported ? 'Disponible' : 'No compatible', icon: 'plug' },
        ]} />
      </Header>
      <section className={insideCar ? 'cockpit-main cockpit-main--inside' : 'cockpit-main'}>
        <aside className="cockpit-left-rail">
          <button className="cockpit-route-select-button" type="button" onClick={() => setDialog('route')}><Icon name="route" size={20} /><span>{shownLabels.from} → {shownLabels.to}</span></button>
          {driveMode === 'real' && real.error && <p className="cockpit-gps-error">{real.error}</p>}
          {/* Sin señal de límite: la app no tiene ninguna fuente fiable de límites reales. */}
          <div className="cockpit-gauges">
            <Speedometer speed={speed} warningKph={settings.speedWarningKph ?? undefined} />
            <Tachometer rpm={rpm} />
          </div>
          <div className="cockpit-drive-actions">
            <button className="cockpit-button" type="button" disabled={!routeReady} onClick={drive.telemetry.isPlaying ? drive.pause : drive.play}>
              <Icon name={drive.telemetry.isPlaying ? 'pause' : 'play'} size={18} />
              {!routeReady ? 'Calculando ruta…' : driveMode === 'real' ? drive.telemetry.isPlaying ? 'Pausar GPS' : 'Iniciar GPS real' : drive.telemetry.isPlaying ? 'Pausar demo' : drive.telemetry.progress > 0 ? 'Continuar demo' : 'Probar demo'}
            </button>
            <button className="cockpit-icon-button" type="button" aria-label="Reiniciar recorrido" title="Reiniciar recorrido" onClick={resetTrip}><Icon name="reset" /></button>
          </div>
        </aside>
        <section className="cockpit-center-stage">
          <CockpitMap route={route} telemetry={drive.telemetry} liveTelemetry={drive.liveTelemetry} municipality={routeContext.municipality} inside={insideCar} onEnter={() => setInsideCar(true)} businessId={business?.id} onBusiness={setBusiness}
            dash={{ speedKph: speed, rpm, arrow: guidanceNotice ? 'alert' : ARROW_ICONS[guidance.arrow] ?? 'straight', distance: guidanceNotice ? '' : navigation.maneuver ? navigation.distanceLabel : 'Fin', arrivalTime, remainingKm }} />
          <DriveHud notice={guidanceNotice} instruction={guidance.instruction} distanceLabel={distanceLabel} arrow={guidance.arrow} then={guidance.approachingTurn ? getThenInstruction(route, navigation) : null} lanes={navigation.distanceM <= 700 ? navigation.maneuver?.lanes : undefined} destination={shownLabels.to} arrivalTime={arrivalTime} remainingKm={remainingKm} headingDeg={drive.telemetry.bearingDeg} />
          {insideCar && <div className="cockpit-seat-actions">
            <button type="button" className="cockpit-button" onClick={() => setInsideCar(false)}><Icon name="close" size={20} />Salir del coche</button>
            <button type="button" className="cockpit-icon-button" disabled={!routeReady} aria-label={drive.telemetry.isPlaying ? 'Pausar' : 'Continuar'} onClick={drive.telemetry.isPlaying ? drive.pause : drive.play}><Icon name={drive.telemetry.isPlaying ? 'pause' : 'play'} size={20} /></button>
          </div>}
        </section>
        <aside className="cockpit-right-rail">
          <Tabs activeTab={tab} onChange={setTab} />
          <div className="cockpit-tab-content" id={`cockpit-panel-${tab}`} role="tabpanel" aria-labelledby={`cockpit-tab-${tab}`}>
            {tab === 'drive' && <VehicleStatus dataMode={telemetryMode} fuelPercent={driveMode === 'demo' ? fuelPercent : obd.data.fuelPercent} rangeKm={rangeKm} batteryVoltage={driveMode === 'demo' ? batteryVoltage : obd.data.batteryVoltage} coolantC={driveMode === 'demo' ? coolantC : obd.data.coolantC} tripKm={tripKm} alerts={alerts.map(({ kind, label, text, level }) => ({ id: kind, title: label, description: text, level: level === 'overdue' ? 'critical' : 'warning' }))} onAlertsClick={() => setDialog('maintenance')} backupDays={backupDays} onBackupClick={() => setDialog('backup')} />}
            {tab === 'trip' && <TripPanel dataMode={telemetryMode} onReset={resetTrip} trip={{ distanceKm: tripKm, durationMinutes, durationSeconds: drive.telemetry.elapsedS, averageKmh: Math.round(averageKmh), maxSpeedKmh: driveMode === 'real' ? real.maxSpeedKph : demoMaxSpeedRef.current, consumptionL100Km: driveMode === 'demo' ? averageConsumption : measuredConsumption ?? 0, consumedLiters: driveMode === 'demo' ? consumedLiters : 0, costEuro: driveMode === 'demo' ? consumedLiters * 1.72 : tripKm * (measuredConsumption ?? 0) / 100 * lastFuelPrice, gear: driveMode === 'demo' ? estimatedGear : '–', headingDeg: drive.telemetry.bearingDeg, altitudeM: driveMode === 'real' ? real.altitudeM ?? undefined : undefined, ecoScore: driveMode === 'demo' ? ecoScore : undefined }} />}
            {tab === 'engine' && <EnginePanel dataMode={telemetryMode} coolantC={driveMode === 'demo' ? coolantC : obd.data.coolantC} oilC={driveMode === 'demo' ? oilC : obd.data.oilC} instantConsumption={driveMode === 'demo' ? instantConsumption : undefined} averageConsumption={driveMode === 'demo' ? averageConsumption : undefined} ecoScore={driveMode === 'demo' ? ecoScore : undefined} batteryVoltage={driveMode === 'demo' ? batteryVoltage : obd.data.batteryVoltage} engineLoadPercent={driveMode === 'demo' ? engineLoad : obd.data.engineLoadPercent} throttlePercent={driveMode === 'demo' ? throttle : obd.data.throttlePercent} intakeC={driveMode === 'demo' ? 21 : obd.data.intakeC} runtimeSeconds={driveMode === 'demo' ? drive.telemetry.elapsedS : undefined} onConnect={() => { void toggleObd() }} connectLabel={obd.connecting ? 'Conectando con OBD…' : obd.connected ? `Desconectar ${obd.deviceName}` : 'Conectar OBD Bluetooth'} obdError={obd.error} />}
          </div>
          <QuickActions actions={[{ id: 'route', label: 'Ruta', icon: 'route', onClick: () => setDialog('route') }, { id: 'fuel', label: 'Combustible', icon: 'fuel', onClick: () => setDialog('fuel') }, { id: 'parking', label: 'Aparcar', icon: 'parking', onClick: () => setDialog('parking') }, { id: 'food', label: 'Comer', icon: 'food', onClick: () => setDialog('food') }]} />
        </aside>
        {business && <BusinessCard key={business.id} business={business} from={driveMode === 'demo' || real.hasFix ? drive.telemetry.coordinate : null} lastKnown={driveMode === 'real' ? real.lastFix : null} onGo={goFromHere} onClose={() => setBusiness(null)} />}
      </section>
      <SideMenu open={menuOpen} onClose={() => setMenuOpen(false)} sections={menuSections} vehicleName="Sandero Stepway" />
      {dialog === 'resume' && unfinished && <ResumeDialog destination={unfinished} onResume={() => resumeTrip(unfinished)} onDiscard={forgetTrip} />}
      {dialog === 'route' && <RoutePlanner places={places} onPlacesChange={savePlaces} lastKnown={driveMode === 'real' ? real.lastFix : null} near={drive.telemetry.coordinate} onGoFromHere={goFromHere} onRoute={chooseRoute} onClose={closeDialog} />}
      {dialog === 'fuel' && <FuelPricesDialog lastKnown={real.lastFix} destination={destination} fuel={settings.fuelType} onFuelChange={(fuelType) => updateSettings({ fuelType })} onGo={goToStation} onClose={closeDialog} />}
      {dialog === 'food' && <FoodStopsDialog stops={foodStopsAhead} currentDistanceM={drive.telemetry.distanceM} loading={routeContext.foodLoading} error={routeContext.foodError} onClose={closeDialog} />}
      {dialog === 'parking' && <ParkingDialog lastKnown={real.lastFix} onClose={closeDialog} />}
      {dialog === 'history' && <TripHistoryDialog current={recordingInfo} onDownloadCurrent={currentTrack().length ? () => downloadTrack(currentTrack(), real.tripM) : undefined} onDownload={(trip) => downloadTrack(decodeTrack(trip.track), trip.tripM)} onClose={closeDialog} />}
      {dialog === 'refuels' && <RefuelsDialog fuel={settings.fuelType} onChange={setRefuels} onClose={closeDialog} />}
      {dialog === 'maintenance' && <MaintenanceDialog refuels={refuels} onChange={setMaintenance} onClose={closeDialog} />}
      {dialog === 'faults' && <FaultCodesDialog onClose={closeDialog} />}
      {dialog === 'settings' && <SettingsDialog settings={settings} onChange={updateSettings} voiceSupported={synthesisSupported || recordedVoice !== null} recordedVoice={recordedVoice} onTestVoice={() => { say(VOICE_TEST) }} wakeWanted={wakeWanted} wakeLabel={wakeLabel} onToggleWake={toggleWakeLock} onClose={closeDialog} />}
      {dialog === 'backup' && <BackupDialog lastBackupAt={lastBackupAt} onSave={exportBackup} onRestore={() => setDialog('restore')} onClose={closeDialog} />}
      {dialog === 'restore' && <RestoreDialog onRestored={reloadSaved} onClose={closeDialog} />}
      {dialog === 'sos' && <EmergencyDialog lastKnown={real.lastFix} onClose={closeDialog} />}
      {tool && <ToolDialog title={tool.title} text={tool.text} icon={tool.icon} onClose={() => setTool(null)} />}
    </main>
  )
}

export default App
