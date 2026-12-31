import type { ReactNode } from 'react'

/** Juego de iconos propio: rejilla de 24, trazo redondo y color del texto que los rodea. */
const ICONS = {
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  chevron: <path d="M9 5.5l6.5 6.5L9 18.5" />,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.5h.01" /></>,
  alert: <path d="M12 4L2.8 19.5h18.4L12 4zM12 10v4.2M12 16.8h.01" />,
  car: <path d="M5 11l1.6-4.4A2.4 2.4 0 0 1 8.9 5h6.2a2.4 2.4 0 0 1 2.3 1.6L19 11M4 11h16a1 1 0 0 1 1 1v5H3v-5a1 1 0 0 1 1-1zM5.5 17v2.2M18.5 17v2.2M7 14h.01M17 14h.01" />,

  // Indicaciones de giro
  straight: <path d="M12 20.5V4.5M5.5 11L12 4.5l6.5 6.5" />,
  left: <path d="M18.5 20.5V14a4 4 0 0 0-4-4H4.5M10 4.5L4.5 10l5.5 5.5" />,
  right: <path d="M5.5 20.5V14a4 4 0 0 1 4-4h10M14 4.5l5.5 5.5-5.5 5.5" />,
  slightLeft: <path d="M16.5 20.5v-5a4 4 0 0 0-1.2-2.8L6.5 4M6.5 11V4h7" />,
  slightRight: <path d="M7.5 20.5v-5a4 4 0 0 1 1.2-2.8L17.5 4M17.5 11V4h-7" />,
  uturn: <path d="M17.5 20.5v-11a5 5 0 0 0-10 0v6M3.5 11.5l4 4 4-4" />,
  roundabout: <><circle cx="9.5" cy="10" r="4.5" /><path d="M9.5 20.5v-6M14 10h7M17.8 6.8L21 10l-3.2 3.2" /></>,
  flag: <path d="M6 21V4.5c4-2.5 7.5 2.5 12.5 0v9c-5 2.5-8.5-2.5-12.5 0" />,

  // Mapa y ruta
  route: <><circle cx="6" cy="18.5" r="2.5" /><circle cx="18" cy="5.5" r="2.5" /><path d="M8.5 18.5h6.75a3.25 3.25 0 0 0 0-6.5h-6.5a3.25 3.25 0 0 1 0-6.5h6.75" /></>,
  pin: <><path d="M12 21.5s7-6.2 7-11.5a7 7 0 0 0-14 0c0 5.3 7 11.5 7 11.5z" /><circle cx="12" cy="10" r="2.5" /></>,
  locate: <><circle cx="12" cy="12" r="6.5" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M12 12h.01" /></>,
  wholeRoute: <><path d="M4 8.5V5a1 1 0 0 1 1-1h3.5M15.5 4H19a1 1 0 0 1 1 1v3.5M20 15.5V19a1 1 0 0 1-1 1h-3.5M8.5 20H5a1 1 0 0 1-1-1v-3.5" /><path d="M8.5 16c0-4.5 7-3.5 7-8M8.5 16h.01M15.5 8h.01" /></>,
  toll: <path d="M4 20.5v-9h5v9M4 14.5h5M9 13L20.5 8M12.2 11.6l.7 1.6M16 10l.7 1.6M2.5 20.5h9M5.2 11.5V8h2.6v3.5" />,
  mountain: <path d="M2.5 19L9 7l4 7 2.2-3.2L21.5 19h-19z" />,
  building: <path d="M5 21V5a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v16M14 10h4a1 1 0 0 1 1 1v10M3 21h18M8 8h3M8 12h3M8 16h3" />,
  compass: <><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5 5-2z" /></>,
  cloud: <path d="M7 18.5a4.2 4.2 0 0 1-.4-8.4 5.6 5.6 0 0 1 10.8-.6 4.5 4.5 0 0 1-.4 9H7z" />,
  rain: <path d="M7 14.5a4.2 4.2 0 0 1-.4-8.4 5.6 5.6 0 0 1 10.8-.6 4.5 4.5 0 0 1-.4 9H7zM8.6 17.8l-1 2.7M12.6 17.8l-1 2.7M16.6 17.8l-1 2.7" />,
  snow: <path d="M7 14.5a4.2 4.2 0 0 1-.4-8.4 5.6 5.6 0 0 1 10.8-.6 4.5 4.5 0 0 1-.4 9H7zM8 18.3h.01M12 20.3h.01M16 18.3h.01" />,
  moon: <path d="M19.5 14.2A8 8 0 1 1 9.8 4.5a6.3 6.3 0 0 0 9.7 9.7z" />,
  home: <path d="M3.5 11.5L12 4l8.5 7.5M6 9.5V20h12V9.5M10 20v-5.5h4V20" />,
  briefcase: <path d="M4.5 8h15a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM9 8V5.5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1V8M3.5 13h17M12 12v2" />,

  // Coche y motor
  fuel: <path d="M4 21V5a1.5 1.5 0 0 1 1.5-1.5h7A1.5 1.5 0 0 1 14 5v16M3 21h12M4 10.5h10M14 13h1.2a1.6 1.6 0 0 1 1.6 1.6v2.6a1.85 1.85 0 0 0 3.7 0V9.4L17 6" />,
  battery: <path d="M4 8h16a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zM6 8V5.5h3V8M15 8V5.5h3V8M6.5 13.5h4M13.5 13.5h4M15.5 11.5v4" />,
  tire: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="3.6" /><path d="M12 3v5.4M12 15.6V21M3 12h5.4M15.6 12H21" /></>,
  thermometer: <path d="M14 14.2V5.5a2.5 2.5 0 0 0-5 0v8.7a4.5 4.5 0 1 0 5 0zM11.5 9.5V18" />,
  oil: <path d="M12 3.5s6.5 6.7 6.5 11a6.5 6.5 0 0 1-13 0c0-4.3 6.5-11 6.5-11zM9 15a3 3 0 0 0 2.6 2.8" />,
  gauge: <path d="M4.4 18.5a9 9 0 1 1 15.2 0M12 14l4.2-4.8M12 14h.01" />,
  road: <path d="M6.5 20L10 4M17.5 20L14 4M12 5v2.5M12 11v2.5M12 17v2.5" />,
  engine: <path d="M7 9h8l2.5 2.5H20V10h1.5v8H20v-1.5h-2l-2 2.5H9.2l-2.4-2.5H5V12h2V9zM11 9V6M8 6h6M2.5 11v6.5M2.5 14.2H5" />,
  air: <path d="M3 9h11a2.5 2.5 0 1 0-2.5-2.5M3 13h15a2.5 2.5 0 1 1-2.5 2.5M3 17h6.5A2 2 0 1 1 7.5 19" />,
  gear: <path d="M6 5v14M12 5v14M18 5v7H6" />,
  slope: <path d="M3 19h18V7.5L3 19z" />,
  leaf: <path d="M5.5 18.5C3 11 9 5 20 5c0 10.5-6 16-14.5 13.5zM4 21c1-5 4.5-8.5 10-10.5" />,
  euro: <path d="M17.5 6.5a7 7 0 1 0 0 11M4 10.3h9.5M4 13.7h9.5" />,
  plug: <path d="M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0V8zM12 17v4" />,
  activity: <path d="M3 12h4l3-8 4.5 16 3-8H21" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.5 2" /></>,

  // Acciones
  play: <path d="M8 5.2v13.6a.7.7 0 0 0 1 .6l10.7-6.8a.7.7 0 0 0 0-1.2L9 4.6a.7.7 0 0 0-1 .6z" fill="currentColor" />,
  pause: <path d="M8.5 5.5v13M15.5 5.5v13" strokeWidth="3.4" />,
  reset: <path d="M4.5 4.5v5h5M4.9 9.5A8 8 0 1 1 4 13.5" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  swap: <path d="M7.5 4.5V19M4 15.5L7.5 19l3.5-3.5M16.5 19.5V5M13 8.5L16.5 5 20 8.5" />,
  download: <path d="M12 4v11.5M7.5 11l4.5 4.5 4.5-4.5M4.5 20h15" />,
  trash: <path d="M4 6.5h16M9 6.5v-2h6v2M6 6.5l1 13a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-13M10 10.5v6M14 10.5v6" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></>,
  send: <path d="M20.5 3.5L3.5 10.2l6.6 3.7 3.7 6.6 6.7-17zM10.1 13.9l4.4-4.4" />,
  file: <path d="M14 3.5H7a1 1 0 0 0-1 1v15a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1v-12l-4-4zM14 3.5v4h4" />,
  parking: <><rect x="4" y="4" width="16" height="16" rx="3.5" /><path d="M10 16.5v-9h2.8a2.8 2.8 0 0 1 0 5.6H10" /></>,
  food: <path d="M7 3v18M4.5 3v4.5a2.5 2.5 0 0 0 5 0V3M17 21v-7M17 14h-3V8.5c0-3 1.2-5 3-5.5v11z" />,
  phone: <path d="M6.5 3.5h3l1.5 4.5-2 1.6a12 12 0 0 0 5.4 5.4l1.6-2 4.5 1.5v3a2 2 0 0 1-2.2 2A17 17 0 0 1 4.5 5.7a2 2 0 0 1 2-2.2z" />,

  // Menú
  shield: <path d="M12 3l7.5 2.8v5.4c0 4.6-3.1 8-7.5 9.8-4.4-1.8-7.5-5.2-7.5-9.8V5.8L12 3zM8.8 11.8l2.3 2.3 4.2-4.4" />,
  wrench: <path d="M14.6 6.4a4.5 4.5 0 0 1 5.6-1.1l-3 3 .3 2.2 2.2.3 3-3a4.5 4.5 0 0 1-6 5.7L8.4 21.8a2.2 2.2 0 0 1-3.2-3.1l8.4-8.2a4.5 4.5 0 0 1 1-4.1z" transform="translate(-1.6 -1)" />,
  volume: <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4zM15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11" />,
  plus: <path d="M12 5v14M5 12h14" />,
  minus: <path d="M5 12h14" />,
  list: <path d="M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01" />,
  checklist: <path d="M8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2M9 3.5h6v3H9zM9 14l2 2 4-4.5" />,
  snowflake: <path d="M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5" />,
  eraser: <path d="M8.5 20l-5-5a1.4 1.4 0 0 1 0-2L13 3.5a1.4 1.4 0 0 1 2 0l5.5 5.5a1.4 1.4 0 0 1 0 2l-9 9h-3zM8 8.5l7.5 7.5M11.5 20H20" />,
  hash: <path d="M9.5 4l-2 16M16.5 4l-2 16M4.5 9h16M3.5 15h16" />,
  history: <path d="M4 4.5V9h4.5M4.4 9A8.2 8.2 0 1 1 4 13M12 8v4.5l3 1.8" />,
  camera: <><path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13.2" r="3.4" /></>,
  receipt: <path d="M5.5 3.5v17l2.2-1.5 2.1 1.5 2.2-1.5 2.2 1.5 2.1-1.5 2.2 1.5v-17zM9 8.5h6M9 12.5h6" />,
  record: <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="3.2" fill="currentColor" /></>,
  fullscreen: <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v1.8M12 19.2V21M3 12h1.8M19.2 12H21M5.6 5.6l1.3 1.3M17.1 17.1l1.3 1.3M5.6 18.4l1.3-1.3M17.1 6.9l1.3-1.3" /></>,
  screen: <><rect x="3" y="4.5" width="18" height="12.5" rx="2" /><path d="M8.5 20.5h7M12 17v3.5" /></>,
  sliders: <><circle cx="15" cy="7.5" r="2.3" /><circle cx="9" cy="16.5" r="2.3" /><path d="M4 7.5h8.7M17.3 7.5H20M4 16.5h2.7M11.3 16.5H20" /></>,
  backup: <path d="M4 9.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9.5M3 4.5h18v5H3zM12 12v5M9.7 14.8L12 17l2.3-2.2" />,
  restore: <path d="M4 9.5V19a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1V9.5M3 4.5h18v5H3zM12 17v-5M9.7 14.2L12 12l2.3 2.2" />,
  wheel: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="2.4" /><path d="M3.2 11h6.6M14.2 11h6.6M12 14.4V21" /></>,
  windshield: <path d="M5.5 6.5h13L21 16c-5.8-1.8-12.2-1.8-18 0L5.5 6.5zM8.5 10.8h7M12 20v-2" />,
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  return (
    <svg className="cockpit-icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICONS[name]}
    </svg>
  )
}
