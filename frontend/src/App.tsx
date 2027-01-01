import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { Speedometer, Tachometer, TripDial } from './components/Gauges'
import { Header, MovingActions, PhoneDrive, QuickActions, SideMenu, Tabs, ToolDialog } from './components/Navigation'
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
import { TripDialog, type TollsAhead } from './components/TripDialog'
import { TripNotice } from './components/TripNotice'
import { VoiceDestination } from './components/VoiceDestination'
import { CARS, rangeKm } from './core/cars'
import { fileStamp, formatKm, formatShortDistance } from './core/format'
import { cockpitStorage } from './core/storage'
import type { CockpitSettings, Destination, FuelStation, Places, TrackPoint, UnfinishedTrip } from './core/types'
import { useRoadAlerts, ZONE_AHEAD_M } from './features/alerts/useRoadAlerts'
import { describeZone } from './features/alerts/zones'
import { createBackup, overdueBackupDays } from './features/backup/backup'
import { FUELS } from './features/fuel/fuelPrices'
import { byDate, refuelStats } from './features/fuel/refuels'
import { maintenanceAlerts } from './features/maintenance/maintenance'
import { CockpitMap } from './features/map/CockpitMap'
import type { Business } from './features/map/businessSigns'
import { LA_LINEA, SAN_ROQUE } from './features/demo/constants'
import { stationPlace } from './features/fuel/stationsAhead'
import { createFallbackRoute, distanceBetween, fetchDemoRoute } from './features/map/route'
import type { RainAhead } from './features/map/routeWeather'
import type { ShownWeather } from './features/map/weatherDrive'
import { describeTolls, tollLengthM, tollsAhead } from './features/map/tolls'
import { useTolls } from './features/map/useTolls'
import { findRoute } from './features/offline/findRoute'
import { estimatePackBytes } from './features/offline/routePack'
import { useRoutePack } from './features/offline/useRoutePack'
import { assertFar, findPosition, Notice } from './features/places/goThere'
import { addStop, MAX_STOPS, orderStops, pendingStops, stopDistances } from './features/trip/stops'
import { arrivalMessage } from './features/trip/shareArrival'
import { useAutoParking } from './features/trip/useAutoParking'
import { rerouteWaitMs } from './features/map/reroute'
import type { Coordinate } from './features/map/types'
import { useDemoDrive } from './features/map/useDemoDrive'
import { NEW_TRIP_AFTER_MS, useRealDrive } from './features/map/useRealDrive'
import { buildGpx, decodeTrack, gpxFileName } from './features/map/track'
import { carriedStage, getGuidancePresentation, getNavigationInstruction, getRemainingSeconds, getThenInstruction, getVoiceGuidance, shouldAnnounceGuidance, type SpokenGuidance, type VoiceGuidance } from './features/map/navigation'
import { selectFoodStopsAhead } from './features/map/routePlaces'
import { isSamePlace, rememberDestination } from './features/places/places'
import { useRouteContext } from './features/map/useRouteContext'
import { loadTrafficKey, saveTrafficKey } from './features/traffic/trafficKey'
import { useTraffic } from './features/traffic/useTraffic'
import { rainPhrase, TOLL_PHRASE, townPhrase, TRAFFIC_NAMES, VOICE_TEST } from './features/voice/phrases'
import { useDrivingLock } from './hooks/useDrivingLock'
import { useSpeech } from './hooks/useSpeech'
import { useSpeedWarning } from './hooks/useSpeedWarning'
import { useObd } from './hooks/useObd'
import { usePhone } from './hooks/usePhone'
import { useResolvedTheme } from './hooks/useResolvedTheme'
import { useWakeLock } from './hooks/useWakeLock'
import { ARROW_ICONS } from './components/arrowIcons'
import './App.css'

type Dialog = 'route' | 'stop' | 'trip' | 'fuel' | 'food' | 'parking' | 'history' | 'refuels' | 'maintenance' | 'faults' | 'settings' | 'backup' | 'restore' | 'sos' | 'resume'

/** El de la demo: no es un sitio al que se haya pedido ir. */
const DEMO_DESTINATION: Destination = { label: 'San Roque', coordinate: SAN_ROQUE }
/** Más cerca que esto se da por llegado: casi nunca se aparca en la puerta. */
const ARRIVED_M = 150
const SAVE_DESTINATION_EVERY_MS = 60_000
/** Si la app se cerró hace menos, es el mismo viaje: se sigue sin preguntar. Hay que contar el minuto que tarda en apuntarse. */
const AUTO_RESUME_MS = 5 * 60_000
/** Un peaje de menos metros es el final del que ya se está pasando. */
const SHORTEST_TOLL_M = 1_000
/** La previsión cambia: no se repite el aviso cada vez que la lluvia va y viene. */
const RAIN_AGAIN_MS = 20 * 60_000
/** Lo que tarda en decirse un radar, una zona o la pregunta del destino: hasta entonces solo lo corta un giro que ya está encima. */
const ALERT_SPOKEN_MS = 5_000
/** Lo que se puede tocar en marcha. De las ventanas solo queda la de emergencia. */
const ON_THE_MOVE = '[data-on-the-move],.cockpit-dialog,.cockpit-map-tools,.cockpit-map-actions'

/** El destino que quedó a medias al cerrarse la app, si no ha pasado tanto tiempo que ya sea otro viaje. */
function loadUnfinished(): UnfinishedTrip | null {
  const saved = cockpitStorage.loadActiveDestination()
  return saved && Date.now() - saved.at < NEW_TRIP_AFTER_MS ? saved : null
}

function App() {
  const [route, setRoute] = useState(() => createFallbackRoute())
  const [unfinished] = useState(loadUnfinished)
  const [auto] = useState(() => unfinished !== null && Date.now() - unfinished.at < AUTO_RESUME_MS)
  const [routeReady, setRouteReady] = useState(auto)
  const [routeLabels, setRouteLabels] = useState({ from: 'La Línea', to: 'San Roque' })
  const [destination, setDestination] = useState<Destination>(auto ? unfinished! : DEMO_DESTINATION)
  /** Las que faltan antes del destino, en orden. */
  const [stops, setStops] = useState<Destination[]>(auto ? unfinished!.stops : [])
  /** Se ha retomado el viaje y todavía no ha llegado la ruta desde donde está el coche. */
  const [resuming, setResuming] = useState(auto)
  /** Avisos sobre el mapa: se ha seguido solo, y se ha guardado el aparcamiento. */
  const [resumedNotice, setResumedNotice] = useState(auto)
  const [parkedNotice, setParkedNotice] = useState(false)
  /** Ya se ha arrancado alguna vez: lo de seguir solo no hace falta contarlo más. */
  const [underway, setUnderway] = useState(false)
  /** La ruta que se mira sale de otro sitio, y si aún se avisa de ello: el coche no está allí. */
  const [planned, setPlanned] = useState<{ from: Destination; notice: boolean } | null>(null)
  /** Se acaba de poner una parada, o de elegir destino con alguna puesta: se dice dónde queda. */
  const [stopNotice, setStopNotice] = useState<{ title: string; detail: string } | null>(null)
  /** El destino del que ya se ha avisado de sus peajes. */
  const [tollsSeenFor, setTollsSeenFor] = useState<Destination | null>(null)
  /** La zona de bajas emisiones de la que ya se ha avisado para este viaje. */
  const [zoneSeen, setZoneSeen] = useState('')
  const [rain, setRain] = useState<RainAhead | null>(null)
  const [altitudeM, setAltitudeM] = useState<number | null>(null)
  const [weather, setWeather] = useState<ShownWeather | null>(null)
  const [rerouting, setRerouting] = useState(false)
  const [rerouteFailed, setRerouteFailed] = useState(false)
  const [dialog, setDialog] = useState<Dialog | null>(unfinished && !auto ? 'resume' : null)
  const [settings, setSettings] = useState(() => cockpitStorage.loadSettings())
  const [trafficKey, setTrafficKey] = useState(loadTrafficKey)
  const [refuels, setRefuels] = useState(() => cockpitStorage.loadRefuels())
  const [maintenance, setMaintenance] = useState(() => cockpitStorage.loadMaintenance())
  const [places, setPlaces] = useState(() => cockpitStorage.loadPlaces())
  const [lastBackupAt, setLastBackupAt] = useState(() => cockpitStorage.loadLastBackup())
  const [driveMode, setDriveMode] = useState<'demo' | 'real'>(auto ? 'real' : 'demo')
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
  const { speak: say, stopSpeaking, synthesisSupported, recordedVoice, isBlocked } = useSpeech('es-ES', settings.recordedVoice)
  /** Con el micrófono abierto se oiría a sí misma. Lo que no se dice ahora se dice después. */
  const listeningRef = useRef(false)
  const speak = useCallback((text: string, interrupt?: boolean, recorded?: string) => voiceEnabled && !listeningRef.current && say(text, interrupt, recorded), [say, voiceEnabled])
  const spokenAlertRef = useRef(Number.NEGATIVE_INFINITY)
  const speakAlert = useCallback((text: string, interrupt?: boolean) => {
    const spoken = speak(text, interrupt)
    if (spoken) spokenAlertRef.current = Date.now()
    return spoken
  }, [speak])
  const lastGuidanceRef = useRef<SpokenGuidance | null>(null)
  const spokenTollsRef = useRef<Destination | null>(null)
  const spokenRainRef = useRef(Number.NEGATIVE_INFINITY)
  const obd = useObd()
  const wakeLock = useWakeLock(wakeWanted)
  const routeContext = useRouteContext(route, drive.telemetry.distanceM)
  const foodStopsAhead = selectFoodStopsAhead(routeContext.foodStops, drive.telemetry.distanceM)

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  const loadDemoRoute = useCallback(() => {
    routeRequestRef.current?.abort()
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
  // Al seguir solo un viaje la única ruta que hace falta es la suya.
  useEffect(() => auto ? undefined : loadDemoRoute(), [auto, loadDemoRoute])

  /** Hay adaptador y además el coche contesta. */
  const carTalks = obd.connected && obd.car === 'live'
  const telemetryMode = driveMode === 'demo' ? 'demo' : carTalks ? 'obd' : 'gps'
  const speed = driveMode === 'real' && obd.data.speedKph !== undefined ? obd.data.speedKph : drive.telemetry.speedKph
  useSpeedWarning(speed, settings.speedWarningKph, speak)
  const { locked, unlockForPassenger } = useDrivingLock(driveMode === 'real' && real.telemetry.isPlaying && settings.lockWhileMoving, speed)
  const [voiceOpen, setVoiceOpen] = useState(false)
  /** Se ha tocado algo que en marcha no se puede. */
  const [lockNotice, setLockNotice] = useState(false)
  // Al arrancar se cierra lo que hubiera abierto, y en marcha no se abre nada más que la emergencia.
  if (locked && ((dialog && dialog !== 'sos') || menuOpen || business || tool)) {
    if (dialog !== 'sos') setDialog(null)
    setMenuOpen(false)
    setBusiness(null)
    setTool(null)
    setLockNotice(true)
  }
  if (!locked && lockNotice) setLockNotice(false)
  if (voiceOpen && (dialog || menuOpen || driveMode === 'demo')) setVoiceOpen(false)
  const guardTouch = (event: MouseEvent) => {
    if (!locked || !(event.target instanceof Element) || !event.target.closest('button,a,summary') || event.target.closest(ON_THE_MOVE)) return
    event.preventDefault()
    event.stopPropagation()
    setLockNotice(true)
  }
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
  /** Se ha elegido a dónde ir: no es la ruta de prueba. */
  const chosen = destination !== DEMO_DESTINATION
  // Sin saber en qué punto de la ruta está el coche no se puede dar ni la llegada ni indicaciones de giro.
  const onRoute = driveMode === 'demo' || (real.hasFix && !real.offRoute && !resuming)
  const traffic = useTraffic({
    apiKey: settings.trafficEnabled ? trafficKey : '', route, distanceM: drive.telemetry.distanceM, onRoute: driveMode === 'real' && onRoute,
    driving: driveMode === 'real' && chosen && real.telemetry.isPlaying, speedKph: speed, speak: speakAlert,
  })
  const freeSeconds = getRemainingSeconds(route, drive.telemetry.distanceM)
  const remainingSeconds = freeSeconds === null ? null : freeSeconds + traffic.delayS
  const arrived = driveMode === 'real' && real.gpsCoordinate !== null &&
    (distanceBetween(real.gpsCoordinate, destination.coordinate) < ARRIVED_M || (onRoute && remainingM < ARRIVED_M))
  const guidanceNotice = onRoute ? undefined
    : awaitingRoute && real.hasFix ? { title: `Hacia ${destination.label}`, detail: rerouteFailed ? 'No se pudo calcular la ruta, reintentando' : 'Calculando la ruta desde aquí…' }
    : real.offRoute ? { title: 'Fuera de ruta', detail: rerouting ? 'Recalculando ruta…' : rerouteFailed ? 'No se pudo recalcular, reintentando' : 'Se recalculará enseguida' }
    : { title: 'Esperando señal GPS', detail: 'La guía empezará al tener tu posición' }
  const distanceLabel = !navigation.maneuver ? 'Fin de la ruta' : `${guidance.approachingTurn ? 'En' : 'Durante'} ${navigation.distanceLabel}`
  const rangeLeftKm = rangeKm(settings.car, settings.fuelType, fuelPercent)
  /** Hay un viaje al que añadirle paradas. En la demo vale también la ruta de prueba. */
  const hasTrip = chosen || driveMode === 'demo'
  const phone = usePhone()
  /** En el móvil, mientras se navega, solo el mapa. Sin destino no, hasta arrancar: habrá que poder elegirlo. Si falla el GPS antes de empezar tampoco: el aviso no se vería. */
  const mapOnly = phone && !insideCar && drive.telemetry.isPlaying && (driveMode === 'demo' || ((chosen || underway) && (real.hasFix || !real.error)))
  const pack = useRoutePack()
  const tolls = useTolls(route, chosen && !awaitingRoute)
  const pendingTolls = tolls.state === 'known' ? tollsAhead(tolls.stretches, drive.telemetry.distanceM) : []
  const hasTolls = tollLengthM(pendingTolls) > SHORTEST_TOLL_M
  const shownTolls: TollsAhead = tolls.state === 'known' ? hasTolls ? pendingTolls : [] : tolls.state
  useAutoParking({
    enabled: driveMode === 'real' && chosen && settings.autoParking, playing: real.telemetry.isPlaying,
    arrived, destination, speedKph: speed, lastFix: real.lastFix, onSaved: () => setParkedNotice(true),
  })
  const arrivalTime = remainingSeconds === null || !onRoute
    ? '–'
    : new Date(clock.getTime() + remainingSeconds * 1000).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
  const headerStatus = driveMode === 'demo' ? { label: 'Modo demo', connected: false }
    : carTalks ? { label: 'Vehículo conectado', connected: true }
    : real.error ? { label: 'Sin GPS', connected: false }
    : obd.connected ? { label: obd.car === 'silent' ? 'El coche no contesta' : 'Buscando el coche…', connected: false }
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
    if (voice.stage !== 'now' && (now - (lastGuidanceRef.current?.atMs ?? 0) < 8_000 || now - spokenAlertRef.current < ALERT_SPOKEN_MS)) return
    if (speak(voice.message, true, voice.recorded)) {
      spoken.set(maneuverId, voice.stage)
      lastGuidanceRef.current = { maneuver: navigation.maneuver, stage: voice.stage, atMs: now }
    }
  }, [drive.telemetry.isPlaying, drive.telemetry.roadName, navigation, onRoute, speed, speak])

  const roadAlerts = useRoadAlerts({
    enabled: settings.radarAlertsEnabled, route, distanceM: drive.telemetry.distanceM, onRoute, playing: drive.telemetry.isPlaying, speedKph: speed,
    tripM: tripKm * 1000, elapsedS: drive.telemetry.elapsedS,
    here: driveMode === 'real' ? real.gpsCoordinate : null, courseDeg: driveMode === 'real' ? real.courseDeg : null,
    label: settings.labels[settings.car], speak: speakAlert,
  })
  const { camera, section, zone } = roadAlerts
  const { shown: incident } = traffic
  const incidentM = incident ? incident.fromM - drive.telemetry.distanceM : 0
  const trafficMinutes = Math.round(traffic.delayS / 60)
  const roadAlert = section ? { icon: 'camera' as const, title: section.averageKph === null ? 'Radar de tramo' : `Tu media: ${Math.round(section.averageKph)} km/h`, detail: `${section.averageKph === null ? 'Quedan' : 'Radar de tramo, quedan'} ${formatShortDistance(section.remainingM)}` }
    : camera ? { icon: 'camera' as const, title: `Radar ${camera.section ? 'de tramo' : 'fijo'} a ${formatShortDistance(camera.distanceM)}`, detail: camera.sure ? camera.road : 'Puede ser del otro sentido' }
    : incident ? { icon: incident.kind === 'jam' ? 'car' as const : 'alert' as const, title: incidentM > 0 ? `${TRAFFIC_NAMES[incident.kind]} a ${formatShortDistance(incidentM)}` : TRAFFIC_NAMES[incident.kind],
      detail: incidentM > 0 ? [incident.road, incident.delayS >= 60 && `+${Math.round(incident.delayS / 60)} min`].filter(Boolean).join(' · ') : `Quedan ${formatShortDistance(incident.toM - drive.telemetry.distanceM)}` }
    : zone && zone.distanceM <= ZONE_AHEAD_M ? { icon: 'leaf' as const, title: `Bajas emisiones a ${formatShortDistance(zone.distanceM)}`, detail: zone.zone.name } : null
  const zoneKey = zone ? `${destination.label}|${zone.zone.name}` : ''
  // Conduciendo no salen tarjetas sobre el mapa: lo que dirían queda en la barra de llegada, y en el primer semáforo no aparecen de golpe.
  if (locked) {
    if (!underway) setUnderway(true)
    if (stopNotice) setStopNotice(null)
    if (hasTolls && onRoute && tollsSeenFor !== destination) setTollsSeenFor(destination)
    if (zone && zoneSeen !== zoneKey) setZoneSeen(zoneKey)
  }

  useEffect(() => {
    if (!drive.telemetry.isPlaying) stopSpeaking()
  }, [drive.telemetry.isPlaying, stopSpeaking])

  // Al seguir solo nadie ha tocado la pantalla, y sin eso el navegador puede no dejar sonar nada: al tocarla se repite lo que toque.
  useEffect(() => {
    if (!auto) return
    const repeat = () => {
      if (!isBlocked()) return
      spokenManeuversRef.current.clear()
      lastGuidanceRef.current = null
    }
    window.addEventListener('pointerup', repeat, { once: true })
    return () => window.removeEventListener('pointerup', repeat)
  }, [auto, isBlocked])

  // Lo que no es un giro se dice en los ratos tranquilos, y de una cosa en una.
  const rainText = rain && onRoute ? rainPhrase(rain) : null
  useEffect(() => {
    if (!drive.telemetry.isPlaying || navigation.distanceM <= Math.max(350, speed / 3.6 * 25) || Date.now() - (lastGuidanceRef.current?.atMs ?? 0) < 12_000) return
    if (hasTolls && onRoute && spokenTollsRef.current !== destination) {
      if (speak(TOLL_PHRASE, false)) spokenTollsRef.current = destination
      return
    }
    if (rainText && Date.now() - spokenRainRef.current > RAIN_AGAIN_MS) {
      if (speak(rainText, false)) spokenRainRef.current = Date.now()
      return
    }
    const locality = (routeContext.municipality ?? '').trim()
    if (locality && spokenMunicipalityRef.current !== locality && speak(townPhrase(locality), false)) spokenMunicipalityRef.current = locality
  }, [destination, drive.telemetry.isPlaying, hasTolls, navigation.distanceM, onRoute, rainText, routeContext.municipality, speed, speak])

  // Las paradas se van quitando al pasar por ellas.
  const checkedRouteRef = useRef(route)
  useEffect(() => {
    // Con la ruta recién cambiada los metros todavía son los de la anterior.
    if (checkedRouteRef.current !== route) { checkedRouteRef.current = route; return }
    if (awaitingRoute || !drive.telemetry.isPlaying) return
    const pending = pendingStops(stops, route, { distanceM: onRoute ? drive.telemetry.distanceM : null, here: driveMode === 'real' ? real.gpsCoordinate : null, speedKph: speed })
    if (pending !== stops) setStops(pending)
  }, [awaitingRoute, drive.telemetry.distanceM, drive.telemetry.isPlaying, driveMode, onRoute, real.gpsCoordinate, route, speed, stops])

  /** Lo que hay que saber al recalcular sin volver a empezar la cuenta cuando cambia. */
  const planRef = useRef({ stops, avoidTolls: settings.avoidTolls, saved: pack.saved })
  useEffect(() => { planRef.current = { stops, avoidTolls: settings.avoidTolls, saved: pack.saved } })

  // Android puede cerrar la app a mitad de viaje: el destino queda apuntado hasta que se llega.
  useEffect(() => {
    if (driveMode !== 'real' || destination === DEMO_DESTINATION) return
    if (arrived) { cockpitStorage.saveActiveDestination(null); return }
    if (!real.telemetry.isPlaying) return
    const save = () => { cockpitStorage.saveActiveDestination({ ...destination, stops, at: Date.now() }) }
    save()
    const timer = window.setInterval(save, SAVE_DESTINATION_EVERY_MS)
    return () => window.clearInterval(timer)
  }, [arrived, destination, driveMode, real.telemetry.isPlaying, stops])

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
      void findRoute({ from: gpsCoordinate, to: destination, ...planRef.current, headingDeg: latestCourseRef.current, signal: request.signal })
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
    if (obd.connecting) return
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
  /** `apply` se llama solo si hay ruta nueva: un fallo de red no debe tocar el viaje en curso. */
  const requestRoute = async (plan: { from: Coordinate; to: Destination; stops: Destination[]; headingDeg?: number | null; avoidTolls?: boolean }, apply: () => void) => {
    routeRequestRef.current?.abort()
    lastRerouteCoordinateRef.current = null
    const controller = new AbortController()
    routeRequestRef.current = controller
    setRouteReady(false)
    try {
      const nextRoute = await findRoute({ avoidTolls: settings.avoidTolls, ...plan, saved: pack.saved, signal: controller.signal })
      setRoute(nextRoute)
      setStops(plan.stops)
      setResuming(false)
      setRerouteFailed(false)
      apply()
    } finally {
      if (routeRequestRef.current === controller) {
        routeRequestRef.current = null
        setRouteReady(true)
      }
    }
  }

  /** `through`: las paradas que ya estaban puestas en la ventana de la ruta. */
  const chooseRoute = (from: Destination, to: Destination, mode: 'demo' | 'real', through: Destination[] = []) => {
    const via = orderStops(from.coordinate, through.filter((place) => !isSamePlace(place, from) && !isSamePlace(place, to)), to.coordinate)
    return requestRoute({ from: from.coordinate, to, stops: via }, () => {
      demo.reset()
      demoMaxSpeedRef.current = 0
      if (driveMode === 'real' && mode === 'real') real.play()
      setDriveMode(mode)
      setPlanned(mode === 'demo' ? { from, notice: true } : null)
      setStopNotice(null)
      setDestination(to)
      setRouteLabels({ from: from.label, to: to.label })
      savePlaces(rememberDestination(places, to, Date.now()))
      setResumedNotice(false)
      setDialog(null)
    })
  }

  /** Una ruta nueva deja la demo parada en la salida: si estaba en marcha, sigue. */
  const replayDemoRef = useRef(false)
  useEffect(() => {
    if (!replayDemoRef.current) return
    replayDemoRef.current = false
    demo.play()
  // Solo al cambiar de ruta: play cambia con ella.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route])

  /** El mismo viaje desde donde está el coche, con otras paradas o evitando peajes. */
  const replan = async (nextStops: Destination[], avoidTolls = settings.avoidTolls) => {
    // Al retomar todavía no se sabe dónde está el coche: la ruta que se pida al saberlo ya irá así.
    if (awaitingRoute) { setStops(nextStops); return }
    const inDemo = driveMode === 'demo'
    const from = inDemo ? demo.telemetry.coordinate : (await findPosition(real.lastFix)).coordinate
    const playing = demo.telemetry.isPlaying
    await requestRoute({ from, to: destination, stops: nextStops, avoidTolls, headingDeg: inDemo ? null : real.courseDeg }, () => {
      if (inDemo) replayDemoRef.current = playing
      else setRouteLabels({ from: 'Ubicación actual', to: destination.label })
    })
  }
  const assertNewStop = (place: Destination) => {
    if (stops.length >= MAX_STOPS) throw new Notice(`Ya hay ${MAX_STOPS} paradas: quita alguna antes de poner otra.`)
    if (stops.some((other) => isSamePlace(other, place))) throw new Notice('Esa parada ya está puesta.')
  }
  const addStopHere = async (place: Destination) => {
    assertNewStop(place)
    if (isSamePlace(place, destination)) throw new Notice('Ese sitio ya es tu destino.')
    if (driveMode === 'real' && real.gpsCoordinate) assertFar(real.gpsCoordinate, place)
    await replan(awaitingRoute ? [...stops, place] : addStop(stops, place, route, drive.telemetry.distanceM))
    setStopNotice({ title: `Parada añadida: ${place.label}`, detail: `Pasas por ahí antes de llegar a ${destination.label}` })
    setDialog(null)
  }
  /** Las paradas van en la ruta que hay. Sin destino elegido quedan apuntadas y entran en la que se elija. */
  const stopsInRoute = chosen || (driveMode === 'demo' && Boolean(route.stops?.length))
  const addPlannedStop = async (place: Destination) => {
    if (stopsInRoute) { await addStopHere(place); return }
    assertNewStop(place)
    setStops([...stops, place])
  }
  const removeStop = async (index: number) => {
    const left = stops.toSpliced(index, 1)
    setStopNotice(null)
    if (stopsInRoute) await replan(left)
    else setStops(left)
  }
  const onStop = hasTrip ? addStopHere : undefined
  const changeAvoidTolls = async (avoidTolls: boolean) => {
    updateSettings({ avoidTolls })
    if (chosen) await replan(stops, avoidTolls)
  }
  /** Devuelve si ha salido. */
  const quietlyAvoidTolls = (avoidTolls: boolean) => changeAvoidTolls(avoidTolls).then(() => true, () => {
    showTool('Evitar peajes', 'El ajuste está guardado, pero ahora no se ha podido calcular otra ruta: sigues por la de antes.', 'toll')
    return false
  })

  /** Salir de donde está el coche es ponerse a conducir. */
  const goFromHere = (here: Coordinate, to: Destination, through?: Destination[]) => chooseRoute({ label: 'Ubicación actual', coordinate: here }, to, 'real', through)
  /** Desde otra salida la ruta es para verla: con el GPS, al no estar allí, se cambiaba sola por otra desde el coche. */
  const planRoute = (from: Destination, to: Destination) => chooseRoute(from, to, 'demo', stops)
  /** Del plan a la carretera: al mismo destino, desde donde está el coche. */
  const startPlanned = () => {
    setPlanned(null)
    setResuming(true)
    setDriveMode('real')
  }
  /** Sigue hacia donde se iba. El GPS arranca ya, para no perder kilómetros, y la ruta se pide en cuanto dé la posición. */
  const resumeTrip = ({ stops: pending, at: _at, ...to }: UnfinishedTrip) => {
    // La de la demo, si aún se estaba pidiendo.
    routeRequestRef.current?.abort()
    routeRequestRef.current = null
    setRouteReady(true)
    setDestination(to)
    setStops(pending)
    setResuming(true)
    setPlanned(null)
    setDriveMode('real')
    setDialog(null)
  }
  const forgetTrip = () => {
    cockpitStorage.saveActiveDestination(null)
    setDialog(null)
  }
  /** Vuelve a la ruta de prueba, sin destino. */
  const leaveTrip = () => {
    forgetTrip()
    setResumedNotice(false)
    setResuming(false)
    setPlanned(null)
    setStopNotice(null)
    setStops([])
    setDestination(DEMO_DESTINATION)
    setRouteLabels({ from: 'La Línea', to: 'San Roque' })
    setDriveMode('demo')
    setRouteReady(false)
    setRoute(createFallbackRoute())
    loadDemoRoute()
  }
  const goToStation = (from: Coordinate, station: FuelStation) => goFromHere(from, stationPlace(station))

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
  const distances = stopDistances(route, stops)
  const message = driveMode === 'real' && chosen && onRoute && !arrived && remainingSeconds !== null
    ? arrivalMessage({ destination: destination.label, arrivalTime, remainingKm: remainingM / 1000, stops: stops.length }) : null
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
  const car = CARS[settings.car]
  const closeDialog = () => setDialog(null)
  const noteListening = (listening: boolean) => { listeningRef.current = listening; if (listening) stopSpeaking() }
  const stopsText = stops.length && stopsInRoute ? stops.length === 1 ? '1 parada' : `${stops.length} paradas` : undefined
  /** Lo que hay por el camino, junto al destino. */
  const onTheWay = [trafficMinutes > 0 && `tráfico +${trafficMinutes} min`, stopsText, hasTolls && onRoute && 'peaje', chosen && zone && 'bajas emisiones'].filter(Boolean).join(' · ') || undefined
  const packBytes = useMemo(() => dialog === 'trip' ? estimatePackBytes(route) : 0, [dialog, route])
  const open = (name: Dialog) => () => setDialog(name)
  const alertCount = alerts.length === 1 ? '1 aviso' : `${alerts.length} avisos`
  const menuSections: SideMenuSection[] = [
    { id: 'journey', label: 'Viaje', items: [
      { id: 'route', label: 'Elegir ruta', subtitle: `${shownLabels.from} → ${shownLabels.to}`, icon: 'route', onSelect: open('route') },
      { id: 'trip', label: 'Este viaje', subtitle: 'Paradas, peajes, hora de llegada y sin cobertura', icon: 'flag', state: stopsText, onSelect: open('trip') },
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
      { id: 'settings', label: 'Ajustes', subtitle: 'Coche, voz, velocidad y combustible', icon: 'sliders', state: voiceEnabled ? undefined : 'Sin voz', onSelect: open('settings') },
      { id: 'backup', label: 'Copia de seguridad', subtitle: 'Guardar o restaurar tus datos', icon: 'backup', state: backupDays === null ? undefined : 'Pendiente', onSelect: open('backup') },
      { id: 'sos', label: 'Emergencia (SOS)', subtitle: 'Mostrar ayuda y posición', icon: 'phone', danger: true, onSelect: open('sos') },
    ] },
  ]

  return (
    <main className={`cockpit-shell${hudMode ? ' cockpit-shell--hud' : ''}${locked ? ' cockpit-shell--locked' : ''}${phone ? ' cockpit-shell--phone' : ''}${mapOnly ? ' cockpit-shell--map-only' : ''}`} data-theme={resolvedTheme} onClickCapture={guardTouch}>
      <Header time={clock} title={`Mi ${car.brand}`} profileName={car.model} connected={headerStatus.connected} statusLabel={headerStatus.label} weather={awaitingRoute ? null : weather} onMenuClick={() => setMenuOpen(true)}>
        <div className="cockpit-segmented cockpit-drive-mode" role="group" aria-label="Modo de conducción">
          <button className={driveMode === 'demo' ? 'is-active' : ''} type="button" aria-pressed={driveMode === 'demo'} onClick={() => setDriveMode('demo')}>DEMO</button>
          <button className={driveMode === 'real' ? 'is-active' : ''} type="button" aria-pressed={driveMode === 'real'} onClick={planned ? startPlanned : () => setDriveMode('real')}>REAL GPS</button>
        </div>
        <StatusStrip items={[
          ...(driveMode === 'real' ? [{ id: 'gps', label: 'GPS', value: real.hasFix ? `±${Math.round(real.accuracyM ?? 0)} m` : 'Buscando', icon: 'locate' as const }] : []),
          ...(driveMode === 'demo' || (carTalks && obd.data.fuelPercent !== undefined) ? [{ id: 'range', label: 'Autonomía', value: `${rangeLeftKm} km`, icon: 'fuel' as const }] : []),
          { id: 'obd', label: 'OBD', value: obd.connecting ? 'Conectando' : carTalks ? 'Conectado' : obd.connected ? obd.car === 'silent' ? 'No contesta' : 'Buscando' : obd.supported ? 'Disponible' : 'No compatible', icon: 'plug', repeated: obd.connected },
        ]} />
      </Header>
      <section className={insideCar ? 'cockpit-main cockpit-main--inside' : 'cockpit-main'}>
        <aside className="cockpit-left-rail">
          <button className="cockpit-route-select-button" type="button" onClick={() => setDialog('route')}><Icon name="route" size={20} /><span>{shownLabels.from} → {shownLabels.to}</span></button>
          {driveMode === 'real' && real.error && <p className="cockpit-gps-error">{real.error}</p>}
          {/* Sin señal de límite: la app no tiene ninguna fuente fiable de límites reales. */}
          <div className="cockpit-gauges">
            <Speedometer speed={speed} warningKph={settings.speedWarningKph ?? undefined} />
            {telemetryMode === 'gps'
              ? <TripDial seconds={onRoute ? remainingSeconds : null} remainingKm={onRoute ? remainingKm : null} progress={drive.telemetry.progress} />
              : <Tachometer rpm={rpm} />}
          </div>
          <div className="cockpit-drive-actions">
            <button className="cockpit-button" type="button" data-on-the-move disabled={!routeReady} onClick={drive.telemetry.isPlaying ? drive.pause : drive.play}>
              <Icon name={drive.telemetry.isPlaying ? 'pause' : 'play'} size={18} />
              {!routeReady ? 'Calculando ruta…' : driveMode === 'real' ? drive.telemetry.isPlaying ? 'Pausar GPS' : 'Iniciar GPS real' : drive.telemetry.isPlaying ? 'Pausar demo' : drive.telemetry.progress > 0 ? 'Continuar demo' : 'Probar demo'}
            </button>
            <button className="cockpit-icon-button" type="button" aria-label="Reiniciar recorrido" title="Reiniciar recorrido" onClick={resetTrip}><Icon name="reset" /></button>
          </div>
        </aside>
        <section className="cockpit-center-stage">
          <CockpitMap carId={settings.car} route={route} traffic={traffic.incidents} telemetry={drive.telemetry} liveTelemetry={drive.liveTelemetry} municipality={routeContext.municipality} inside={insideCar} onEnter={() => setInsideCar(true)} businessId={business?.id} onBusiness={setBusiness} onRainAhead={setRain} onAltitude={setAltitudeM} onWeather={setWeather}
            dash={{ speedKph: speed, rpm, arrow: guidanceNotice ? 'alert' : ARROW_ICONS[guidance.arrow] ?? 'straight', distance: guidanceNotice ? '' : navigation.maneuver ? navigation.distanceLabel : 'Fin', arrivalTime, remainingKm }} />
          <DriveHud notice={guidanceNotice} instruction={guidance.instruction} distanceLabel={distanceLabel} arrow={guidance.arrow} then={guidance.approachingTurn ? getThenInstruction(route, navigation) : null} roadAlert={roadAlert} lanes={navigation.distanceM <= 700 ? navigation.maneuver?.lanes : undefined} destination={shownLabels.to} onTheWay={onTheWay} onTripClick={() => setDialog('trip')} arrivalTime={arrivalTime} remainingKm={remainingKm} />
          {voiceOpen ? <VoiceDestination places={places} near={drive.telemetry.coordinate} lastKnown={real.lastFix} onGo={(here, to) => goFromHere(here, to, stops)} onListening={noteListening} speak={speakAlert} onClose={() => setVoiceOpen(false)} />
            : lockNotice ? <TripNotice key="locked" icon="shield" title="En marcha no se toca" detail="Son 200 € y 3 puntos. El destino, por voz" seconds={6} action={{ label: 'Soy el pasajero', onClick: unlockForPassenger }} onDismiss={() => setLockNotice(false)} />
            : stopNotice ? <TripNotice key={stopNotice.title} icon="pin" {...stopNotice} seconds={10} action={locked ? undefined : { label: 'Ver paradas', onClick: () => { setStopNotice(null); setDialog('trip') } }} onDismiss={() => setStopNotice(null)} />
            : underway && resumedNotice && voiceEnabled && isBlocked() ? <TripNotice key="muted" icon="volume" title="La voz no suena" detail="Cuando pares, toca la pantalla una vez" seconds={20} onDismiss={() => setResumedNotice(false)} />
            : !underway && resumedNotice && chosen ? <TripNotice key="resumed" icon="route" title={`Seguimos hacia ${destination.label}`} detail="Si no oyes la voz, toca la pantalla una vez" seconds={15} action={locked ? undefined : { label: 'Dejar el viaje', onClick: leaveTrip }} onDismiss={() => setResumedNotice(false)} />
            : planned?.notice ? <TripNotice key="planned" icon="route" title={`Así es la ruta desde ${routeLabels.from}`} detail="Es para verla antes de ir: tú no estás allí" seconds={15} action={{ label: 'Salir de donde estoy', onClick: startPlanned }} onDismiss={() => setPlanned({ ...planned, notice: false })} />
            : hasTolls && onRoute && tollsSeenFor !== destination ? <TripNotice key="tolls" icon="toll" title={settings.avoidTolls ? 'Esta ruta sigue teniendo peaje' : 'Esta ruta tiene peaje'} detail={describeTolls(pendingTolls)} seconds={25} action={settings.avoidTolls || locked ? undefined : { label: 'Evitar peajes', onClick: () => {
              setTollsSeenFor(destination)
              // Si la ruta nueva también tiene, hay que decirlo.
              void quietlyAvoidTolls(true).then((changed) => { if (changed) setTollsSeenFor(null) })
            } }} onDismiss={() => setTollsSeenFor(destination)} />
            : chosen && zone && zoneSeen !== zoneKey ? <TripNotice key={zoneKey} icon="leaf" title="Zona de bajas emisiones" detail={`${zone.zone.name}. ${describeZone(zone)}`} seconds={15} action={settings.labels[settings.car] || locked ? undefined : { label: 'Etiqueta', onClick: () => { setZoneSeen(zoneKey); setDialog('settings') } }} onDismiss={() => setZoneSeen(zoneKey)} />
            : parkedNotice && <TripNotice key="parked" icon="parking" title="Aparcamiento guardado" detail="Está en «¿Dónde aparqué?»" seconds={10} onDismiss={() => setParkedNotice(false)} />}
          {mapOnly && <PhoneDrive speed={speed} warningKph={settings.speedWarningKph ?? undefined} error={driveMode === 'real' ? real.error : null} locked={locked} onPause={drive.pause} onVoice={() => setVoiceOpen(true)} onSos={() => setDialog('sos')} />}
          {insideCar && <div className="cockpit-seat-actions" data-on-the-move>
            <button type="button" className="cockpit-button" onClick={() => setInsideCar(false)}><Icon name="close" size={20} />Salir del coche</button>
            <button type="button" className="cockpit-icon-button" disabled={!routeReady} aria-label={drive.telemetry.isPlaying ? 'Pausar' : 'Continuar'} onClick={drive.telemetry.isPlaying ? drive.pause : drive.play}><Icon name={drive.telemetry.isPlaying ? 'pause' : 'play'} size={20} /></button>
            {locked && <button type="button" className="cockpit-button" onClick={() => setVoiceOpen(true)}><Icon name="mic" size={20} />Decir destino</button>}
            {locked && <button type="button" className="cockpit-icon-button" aria-label="SOS" onClick={() => setDialog('sos')}><Icon name="phone" size={20} /></button>}
          </div>}
        </section>
        <aside className="cockpit-right-rail">
          <Tabs activeTab={tab} onChange={setTab} />
          <div className="cockpit-tab-content" id={`cockpit-panel-${tab}`} role="tabpanel" aria-labelledby={`cockpit-tab-${tab}`}>
            {tab === 'drive' && <VehicleStatus car={settings.car} driving={locked} journey={{ destination: shownLabels.to, remainingKm: onRoute ? remainingKm : null, progress: drive.telemetry.progress, elapsedS: drive.telemetry.elapsedS, averageKmh, altitudeM }} dataMode={telemetryMode} fuelPercent={driveMode === 'demo' ? fuelPercent : obd.data.fuelPercent} rangeKm={rangeLeftKm} batteryVoltage={driveMode === 'demo' ? batteryVoltage : obd.data.batteryVoltage} coolantC={driveMode === 'demo' ? coolantC : obd.data.coolantC} tripKm={tripKm} alerts={alerts.map(({ kind, label, text, level }) => ({ id: kind, title: label, description: text, level: level === 'overdue' ? 'critical' : 'warning' }))} onAlertsClick={() => setDialog('maintenance')} backupDays={backupDays} onBackupClick={() => setDialog('backup')} />}
            {tab === 'trip' && <TripPanel dataMode={telemetryMode} onReset={resetTrip} trip={{ distanceKm: tripKm, durationMinutes, durationSeconds: drive.telemetry.elapsedS, averageKmh: Math.round(averageKmh), maxSpeedKmh: driveMode === 'real' ? real.maxSpeedKph : demoMaxSpeedRef.current, consumptionL100Km: driveMode === 'demo' ? averageConsumption : measuredConsumption ?? 0, consumedLiters: driveMode === 'demo' ? consumedLiters : 0, costEuro: driveMode === 'demo' ? consumedLiters * 1.72 : tripKm * (measuredConsumption ?? 0) / 100 * lastFuelPrice, gear: driveMode === 'demo' ? estimatedGear : '–', headingDeg: drive.telemetry.bearingDeg, altitudeM: driveMode === 'real' ? altitudeM ?? undefined : undefined, ecoScore: driveMode === 'demo' ? ecoScore : undefined }} />}
            {tab === 'engine' && <EnginePanel dataMode={telemetryMode} coolantC={driveMode === 'demo' ? coolantC : obd.data.coolantC} oilC={driveMode === 'demo' ? oilC : obd.data.oilC} instantConsumption={driveMode === 'demo' ? instantConsumption : undefined} averageConsumption={driveMode === 'demo' ? averageConsumption : undefined} ecoScore={driveMode === 'demo' ? ecoScore : undefined} batteryVoltage={driveMode === 'demo' ? batteryVoltage : obd.data.batteryVoltage} engineLoadPercent={driveMode === 'demo' ? engineLoad : obd.data.engineLoadPercent} throttlePercent={driveMode === 'demo' ? throttle : obd.data.throttlePercent} intakeC={driveMode === 'demo' ? 21 : obd.data.intakeC} runtimeSeconds={driveMode === 'demo' ? drive.telemetry.elapsedS : undefined} onConnect={() => { void toggleObd() }} connectLabel={obd.connecting ? 'Conectando con OBD…' : obd.connected ? `Desconectar ${obd.deviceName}` : 'Conectar OBD Bluetooth'} obdError={obd.error} waitingCar={obd.connected && obd.car !== 'live' ? obd.car : undefined} />}
          </div>
          {locked ? <MovingActions onVoice={() => setVoiceOpen(true)} onSos={() => setDialog('sos')} /> : <QuickActions actions={[{ id: 'route', label: 'Ruta', icon: 'route', onClick: () => setDialog('route') }, { id: 'fuel', label: 'Combustible', icon: 'fuel', onClick: () => setDialog('fuel') }, { id: 'parking', label: 'Aparcar', icon: 'parking', onClick: () => setDialog('parking') }, { id: 'food', label: 'Comer', icon: 'food', onClick: () => setDialog('food') }]} />}
        </aside>
        {business && <BusinessCard key={business.id} business={business} from={driveMode === 'demo' || real.hasFix ? drive.telemetry.coordinate : null} lastKnown={driveMode === 'real' ? real.lastFix : null} onGo={goFromHere} onStop={onStop} onClose={() => setBusiness(null)} />}
      </section>
      <SideMenu open={menuOpen} onClose={() => setMenuOpen(false)} sections={menuSections} vehicleName={`${car.brand} ${car.model}`} />
      {dialog === 'resume' && unfinished && <ResumeDialog destination={unfinished} onResume={() => resumeTrip(unfinished)} onDiscard={forgetTrip} />}
      {(dialog === 'route' || dialog === 'stop') && <RoutePlanner key={dialog} initialView={dialog === 'stop' ? 'stop' : 'go'} trip={chosen ? { from: planned?.from ?? null, to: destination } : null} stops={stops} onStop={dialog === 'stop' ? addStopHere : addPlannedStop} onRemoveStop={removeStop} onListening={noteListening} places={places} onPlacesChange={savePlaces} lastKnown={driveMode === 'real' ? real.lastFix : null} near={drive.telemetry.coordinate} onGoFromHere={(here, to) => goFromHere(here, to, stops)} onRoute={planRoute} onClose={closeDialog} />}
      {dialog === 'trip' && <TripDialog chosen={chosen} destination={destination} arrivalTime={arrivalTime} remainingKm={onRoute ? remainingKm : null}
        stops={stops.map((place, index) => ({ place, distanceM: onRoute && distances[index] !== undefined ? Math.max(0, distances[index] - drive.telemetry.distanceM) : null }))} onAddStop={open('stop')} onRemoveStop={removeStop}
        tolls={shownTolls} avoidTolls={settings.avoidTolls} onAvoidTolls={changeAvoidTolls} message={message}
        pack={pack} packBytes={packBytes} onDownload={route.raw && !awaitingRoute ? () => pack.download(route, destination, stops) : undefined}
        onChooseRoute={open('route')} onLeave={driveMode === 'real' && chosen ? leaveTrip : undefined} onClose={closeDialog} />}
      {dialog === 'fuel' && <FuelPricesDialog onStop={onStop} way={hasTrip && !awaitingRoute ? { route, distanceM: drive.telemetry.distanceM, chosen } : null} lastKnown={real.lastFix} destination={destination} fuel={settings.fuelType} onFuelChange={(fuelType) => updateSettings({ fuelType })} onGo={goToStation} onClose={closeDialog} />}
      {dialog === 'food' && <FoodStopsDialog onStop={onStop} stops={foodStopsAhead} currentDistanceM={drive.telemetry.distanceM} loading={routeContext.foodLoading} error={routeContext.foodError} onClose={closeDialog} />}
      {dialog === 'parking' && <ParkingDialog lastKnown={real.lastFix} onClose={closeDialog} />}
      {dialog === 'history' && <TripHistoryDialog current={recordingInfo} currentTrip={recordedSince && real.tripM > 0 ? { startedAt: recordedSince, tripM: real.tripM, elapsedS: real.telemetry.elapsedS } : null} refuels={refuels} now={clock.getTime()} onDownloadCurrent={currentTrack().length ? () => downloadTrack(currentTrack(), real.tripM) : undefined} onDownload={(trip) => downloadTrack(decodeTrack(trip.track), trip.tripM)} onClose={closeDialog} />}
      {dialog === 'refuels' && <RefuelsDialog fuel={settings.fuelType} onChange={setRefuels} onClose={closeDialog} />}
      {dialog === 'maintenance' && <MaintenanceDialog refuels={refuels} onChange={setMaintenance} onClose={closeDialog} />}
      {dialog === 'faults' && <FaultCodesDialog car={settings.car} onClose={closeDialog} />}
      {dialog === 'settings' && <SettingsDialog settings={settings} onChange={updateSettings} onAvoidTolls={(avoid) => { void quietlyAvoidTolls(avoid) }} voiceSupported={synthesisSupported || recordedVoice !== null} recordedVoice={recordedVoice} onTestVoice={() => { say(VOICE_TEST) }} wakeWanted={wakeWanted} wakeLabel={wakeLabel} onToggleWake={toggleWakeLock} trafficKey={trafficKey} onTrafficKey={(key) => { setTrafficKey(key); return saveTrafficKey(key) }} trafficStatus={traffic.status} onClose={closeDialog} />}
      {dialog === 'backup' && <BackupDialog lastBackupAt={lastBackupAt} onSave={exportBackup} onRestore={() => setDialog('restore')} onClose={closeDialog} />}
      {dialog === 'restore' && <RestoreDialog onRestored={reloadSaved} onClose={closeDialog} />}
      {dialog === 'sos' && <EmergencyDialog lastKnown={real.lastFix} onClose={closeDialog} />}
      {tool && <ToolDialog title={tool.title} text={tool.text} icon={tool.icon} onClose={() => setTool(null)} />}
    </main>
  )
}

export default App
