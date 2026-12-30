/** Qué es cada negocio del mapa, cómo se llama en español y cuánto le sirve a quien conduce. */

export type GlyphName = 'pump' | 'bolt' | 'parking' | 'cross' | 'hospital' | 'tooth' | 'wrench' | 'car' | 'cart' | 'bag' | 'basket' | 'fork' | 'burger'
  | 'cup' | 'glass' | 'bed' | 'tent' | 'columns' | 'euro' | 'cap' | 'book' | 'dumbbell' | 'bus' | 'train' | 'anchor' | 'plane' | 'shield' | 'townhall'
  | 'envelope' | 'tree' | 'church' | 'star' | 'scissors' | 'paw' | 'office'

/**
 * 1: lo que busca un conductor. 2: útil, pero no en marcha. 3: el resto del comercio. 4: oficinas y paradas, que
 * son muchas y solo interesan con el mapa encima.
 */
export type Tier = 1 | 2 | 3 | 4

export interface BusinessKind {
  /** Cuántos hay de lo mismo a la vista: así no salen cinco restaurantes y ninguna gasolinera. */
  group: string
  label: string
  glyph: GlyphName
  colour: string
  tier: Tier
  /** Dentro de lo mismo, qué va antes. */
  weight: number
  /** Se entiende sin nombre: si no lo tiene, en el cartel se pone lo que es. */
  named?: true
  /** Se anuncia al pie de la carretera, aunque en OpenStreetMap el punto esté en mitad del recinto. */
  roadside?: true
}

type Family = Pick<BusinessKind, 'group' | 'glyph' | 'colour' | 'tier' | 'weight' | 'roadside'>

/** El blanco del dibujo se lee sobre todos: contraste de 3,4 como mínimo. */
const FAMILY = {
  fuel: { group: 'fuel', glyph: 'pump', colour: '#d4500c', tier: 1, weight: 100, roadside: true },
  charging: { group: 'charging', glyph: 'bolt', colour: '#0b7f77', tier: 1, weight: 52, roadside: true },
  parking: { group: 'parking', glyph: 'parking', colour: '#1565c0', tier: 1, weight: 66 },
  pharmacy: { group: 'pharmacy', glyph: 'cross', colour: '#0b8a4a', tier: 1, weight: 80 },
  hospital: { group: 'hospital', glyph: 'hospital', colour: '#cf2438', tier: 1, weight: 90 },
  health: { group: 'health', glyph: 'cross', colour: '#cf2438', tier: 2, weight: 60 },
  workshop: { group: 'workshop', glyph: 'wrench', colour: '#51606f', tier: 1, weight: 58 },
  cars: { group: 'cars', glyph: 'car', colour: '#51606f', tier: 3, weight: 30 },
  supermarket: { group: 'supermarket', glyph: 'cart', colour: '#7446c4', tier: 1, weight: 62 },
  grocery: { group: 'shop', glyph: 'basket', colour: '#7446c4', tier: 3, weight: 40 },
  shop: { group: 'shop', glyph: 'bag', colour: '#4a5fcf', tier: 3, weight: 32 },
  food: { group: 'food', glyph: 'fork', colour: '#a03c12', tier: 1, weight: 50 },
  cafe: { group: 'cafe', glyph: 'cup', colour: '#87552b', tier: 2, weight: 44 },
  hotel: { group: 'hotel', glyph: 'bed', colour: '#b02d78', tier: 1, weight: 56 },
  bank: { group: 'bank', glyph: 'euro', colour: '#1f6f78', tier: 2, weight: 46 },
  school: { group: 'school', glyph: 'cap', colour: '#9c6a0c', tier: 3, weight: 36 },
  culture: { group: 'culture', glyph: 'columns', colour: '#80419a', tier: 2, weight: 42 },
  sport: { group: 'sport', glyph: 'dumbbell', colour: '#2b7d57', tier: 3, weight: 34 },
  transport: { group: 'transport', glyph: 'bus', colour: '#1a6b9f', tier: 2, weight: 48 },
  police: { group: 'police', glyph: 'shield', colour: '#27466b', tier: 2, weight: 50 },
  public: { group: 'public', glyph: 'townhall', colour: '#54636f', tier: 2, weight: 40 },
  park: { group: 'park', glyph: 'tree', colour: '#3b8339', tier: 3, weight: 30 },
  other: { group: 'other', glyph: 'star', colour: '#5f6872', tier: 3, weight: 24 },
  office: { group: 'office', glyph: 'office', colour: '#5f6872', tier: 4, weight: 12 },
} satisfies Record<string, Family>

const kind = (family: keyof typeof FAMILY, label: string, extra: Partial<BusinessKind> = {}): BusinessKind => ({ ...FAMILY[family], label, ...extra })

/** Por `subclass`, que en estas teselas es la etiqueta de OpenStreetMap. */
const BY_SUBCLASS: Record<string, BusinessKind> = {
  fuel: kind('fuel', 'Gasolinera', { named: true }),
  charging_station: kind('charging', 'Punto de recarga eléctrica'),
  parking: kind('parking', 'Aparcamiento'),
  pharmacy: kind('pharmacy', 'Farmacia', { named: true }),
  hospital: kind('hospital', 'Hospital', { named: true }),
  clinic: kind('hospital', 'Centro médico', { glyph: 'cross', weight: 74 }),
  doctors: kind('health', 'Consulta médica'),
  nursing_home: kind('health', 'Residencia', { tier: 3 }),
  dentist: kind('health', 'Dentista', { glyph: 'tooth', tier: 3 }),
  veterinary: kind('health', 'Veterinario', { glyph: 'paw', tier: 3 }),
  car_repair: kind('workshop', 'Taller mecánico'),
  tyres: kind('workshop', 'Neumáticos'),
  car_parts: kind('workshop', 'Recambios', { tier: 2, weight: 40 }),
  car: kind('cars', 'Venta de coches'),
  motorcycle: kind('cars', 'Motos'),
  car_wash: kind('cars', 'Lavado de coches', { tier: 2, weight: 44 }),
  car_rental: kind('cars', 'Alquiler de coches', { tier: 2 }),
  supermarket: kind('supermarket', 'Supermercado', { named: true }),
  mall: kind('supermarket', 'Centro comercial', { glyph: 'bag', weight: 54 }),
  department_store: kind('shop', 'Grandes almacenes', { tier: 2, weight: 44 }),
  convenience: kind('grocery', 'Tienda de alimentación'),
  greengrocer: kind('grocery', 'Frutería'),
  butcher: kind('grocery', 'Carnicería'),
  marketplace: kind('grocery', 'Mercado', { tier: 2 }),
  bakery: kind('grocery', 'Panadería', { tier: 2, weight: 38 }),
  frozen_food: kind('grocery', 'Congelados'),
  deli: kind('grocery', 'Productos selectos'),
  restaurant: kind('food', 'Restaurante'),
  fast_food: kind('food', 'Comida rápida', { glyph: 'burger', weight: 47 }),
  food_court: kind('food', 'Zona de restaurantes'),
  cafe: kind('cafe', 'Cafetería'),
  bar: kind('cafe', 'Bar', { glyph: 'glass' }),
  pub: kind('cafe', 'Pub', { glyph: 'glass', weight: 36 }),
  biergarten: kind('cafe', 'Cervecería', { glyph: 'glass' }),
  nightclub: kind('cafe', 'Discoteca', { glyph: 'glass', tier: 3 }),
  ice_cream: kind('cafe', 'Heladería', { weight: 38 }),
  hotel: kind('hotel', 'Hotel', { named: true }),
  motel: kind('hotel', 'Motel'),
  hostel: kind('hotel', 'Albergue', { weight: 50 }),
  guest_house: kind('hotel', 'Casa de huéspedes', { weight: 48 }),
  bed_and_breakfast: kind('hotel', 'Alojamiento con desayuno', { weight: 48 }),
  chalet: kind('hotel', 'Casa de vacaciones', { tier: 3, weight: 28 }),
  camp_site: kind('hotel', 'Camping', { glyph: 'tent' }),
  caravan_site: kind('hotel', 'Área de autocaravanas', { glyph: 'tent' }),
  bank: kind('bank', 'Banco'),
  atm: kind('bank', 'Cajero automático', { weight: 40 }),
  school: kind('school', 'Colegio'),
  kindergarten: kind('school', 'Escuela infantil', { weight: 30 }),
  college: kind('school', 'Centro de formación'),
  university: kind('school', 'Universidad', { tier: 2 }),
  library: kind('culture', 'Biblioteca', { glyph: 'book' }),
  books: kind('shop', 'Librería', { glyph: 'book' }),
  museum: kind('culture', 'Museo'),
  gallery: kind('culture', 'Galería de arte', { tier: 3 }),
  arts_centre: kind('culture', 'Centro cultural'),
  theatre: kind('culture', 'Teatro'),
  cinema: kind('culture', 'Cine', { glyph: 'star' }),
  castle: kind('culture', 'Castillo'),
  monument: kind('culture', 'Monumento', { tier: 3 }),
  attraction: kind('culture', 'Lugar de interés', { glyph: 'star' }),
  viewpoint: kind('culture', 'Mirador', { glyph: 'star' }),
  zoo: kind('culture', 'Zoológico', { glyph: 'paw' }),
  theme_park: kind('culture', 'Parque de atracciones', { glyph: 'star' }),
  sports_centre: kind('sport', 'Centro deportivo'),
  fitness_centre: kind('sport', 'Gimnasio'),
  stadium: kind('sport', 'Estadio', { tier: 2 }),
  golf: kind('sport', 'Campo de golf', { glyph: 'star', tier: 2 }),
  golf_course: kind('sport', 'Campo de golf', { glyph: 'star', tier: 2 }),
  bus_station: kind('transport', 'Estación de autobuses'),
  station: kind('transport', 'Estación de tren', { glyph: 'train', weight: 54 }),
  halt: kind('transport', 'Apeadero de tren', { glyph: 'train' }),
  ferry_terminal: kind('transport', 'Terminal de ferry', { glyph: 'anchor', weight: 54 }),
  aerodrome: kind('transport', 'Aeropuerto', { glyph: 'plane', weight: 54 }),
  marina: kind('transport', 'Puerto deportivo', { glyph: 'anchor' }),
  taxi: kind('transport', 'Parada de taxis', { glyph: 'car', tier: 3, weight: 36 }),
  bus_stop: kind('transport', 'Parada de autobús', { tier: 4, weight: 14 }),
  border_control: kind('police', 'Frontera', { weight: 60 }),
  police: kind('police', 'Policía', { named: true }),
  fire_station: kind('police', 'Bomberos', { glyph: 'star', colour: '#cf2438', weight: 44 }),
  townhall: kind('public', 'Ayuntamiento'),
  courthouse: kind('public', 'Juzgado', { tier: 3 }),
  community_centre: kind('public', 'Centro social', { tier: 3, weight: 26 }),
  government: kind('public', 'Oficina pública', { tier: 3, weight: 28 }),
  post_office: kind('public', 'Correos', { glyph: 'envelope' }),
  office: kind('public', 'Oficina de turismo', { glyph: 'star' }),
  park: kind('park', 'Parque'),
  cemetery: kind('other', 'Cementerio', { glyph: 'church' }),
  christian: kind('other', 'Iglesia', { glyph: 'church' }),
  muslim: kind('other', 'Mezquita', { glyph: 'townhall' }),
  jewish: kind('other', 'Sinagoga', { glyph: 'townhall' }),
  hairdresser: kind('shop', 'Peluquería', { glyph: 'scissors', weight: 26 }),
  beauty: kind('shop', 'Centro de belleza', { weight: 24 }),
  laundry: kind('shop', 'Lavandería', { weight: 24 }),
  dry_cleaning: kind('shop', 'Tintorería', { weight: 24 }),
  clothes: kind('shop', 'Tienda de ropa'),
  shoes: kind('shop', 'Zapatería'),
  hardware: kind('shop', 'Ferretería', { glyph: 'wrench' }),
  doityourself: kind('shop', 'Bricolaje', { glyph: 'wrench', tier: 2 }),
  florist: kind('shop', 'Floristería'),
  furniture: kind('shop', 'Muebles'),
  interior_decoration: kind('shop', 'Decoración'),
  electronics: kind('shop', 'Electrónica'),
  mobile_phone: kind('shop', 'Tienda de móviles'),
  computer: kind('shop', 'Informática'),
  optician: kind('shop', 'Óptica'),
  jewelry: kind('shop', 'Joyería'),
  kiosk: kind('shop', 'Quiosco', { weight: 26 }),
  stationery: kind('shop', 'Papelería'),
  tobacco: kind('shop', 'Estanco'),
  toys: kind('shop', 'Juguetería'),
  pet: kind('shop', 'Tienda de animales', { glyph: 'paw' }),
  perfumery: kind('shop', 'Perfumería'),
  cosmetics: kind('shop', 'Perfumería'),
  chemist: kind('shop', 'Droguería'),
  paint: kind('shop', 'Pinturas'),
  sports: kind('shop', 'Tienda de deportes', { glyph: 'dumbbell' }),
  bicycle: kind('shop', 'Bicicletas'),
  garden_centre: kind('shop', 'Vivero', { glyph: 'tree' }),
  locksmith: kind('shop', 'Cerrajería'),
  travel_agency: kind('shop', 'Agencia de viajes', { glyph: 'plane', weight: 24 }),
  tattoo: kind('shop', 'Estudio de tatuajes', { weight: 20 }),
}

/** Lo que no está arriba, por el grupo que le ponen las teselas. */
const BY_CLASS: Record<string, BusinessKind> = {
  shop: kind('shop', 'Tienda', { weight: 28 }),
  clothing_store: kind('shop', 'Tienda de ropa'),
  alcohol_shop: kind('shop', 'Tienda de bebidas', { glyph: 'glass' }),
  grocery: kind('grocery', 'Tienda de alimentación'),
  lodging: kind('hotel', 'Alojamiento', { tier: 2 }),
  hospital: kind('health', 'Centro de salud'),
  college: kind('school', 'Centro de formación'),
  office: kind('office', 'Oficina'),
  place_of_worship: kind('other', 'Lugar de culto', { glyph: 'church' }),
  music: kind('shop', 'Tienda de música'),
}

/** Verjas, papeleras, piscinas de casas… no son sitios a los que se vaya. */
export function businessKind(tileClass: unknown, subclass: unknown): BusinessKind | null {
  return BY_SUBCLASS[String(subclass)] ?? BY_CLASS[String(tileClass)] ?? null
}

/** Nombre para el cartel, o null si no hay nada que poner. */
export function businessName(kind: BusinessKind, ...names: unknown[]): string | null {
  for (const name of names) {
    if (typeof name === 'string' && name.trim()) return name.trim()
  }
  return kind.named ? kind.label : null
}
