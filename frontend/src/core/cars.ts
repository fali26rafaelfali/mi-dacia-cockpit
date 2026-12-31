import type { FuelType } from './types'

export const CAR_IDS = ['dacia', 'kia', 'leon'] as const
export type CarId = (typeof CAR_IDS)[number]

export interface Car {
  brand: string
  model: string
  /** Como se escribiría en un buscador. */
  searchName: string
  lengthM: number
  /** Lado del cuadrado que abarcan sus vistas, hechas en Blender: el coche tiene que caber girado hacia cualquier lado. */
  frameM: number
  /** Litros del depósito. */
  tankL: number
  /** Lo que gasta de verdad, tirando a mucho: vale más quedarse corto que prometer kilómetros que no hay. */
  litersPer100Km: { petrol: number; diesel: number }
  /** Sus imágenes en public, sin «.webp». El nombre de las vistas sigue con «-3d», «-near» o «-height» (ver carView.ts). */
  images: { views: string; top: string; portrait: string; cabin: string; wheel: string; hood: string }
}

export const CARS: Record<CarId, Car> = {
  dacia: {
    brand: 'Dacia', model: 'Sandero Stepway', searchName: 'Dacia Sandero', lengthM: 4.1, frameM: 4.7,
    tankL: 50, litersPer100Km: { petrol: 7.4, diesel: 7.4 },
    images: { views: 'dacia-stepway', top: 'dacia-stepway-top', portrait: 'dacia-sandero-stepway-render', cabin: 'cabina', wheel: 'volante', hood: 'capo' },
  },
  kia: {
    brand: 'Kia', model: 'Sportage', searchName: 'Kia Sportage', lengthM: 4.44, frameM: 5,
    tankL: 58, litersPer100Km: { petrol: 8.8, diesel: 7 },
    images: { views: 'kia-sportage', top: 'kia-sportage-top', portrait: 'kia-sportage-render', cabin: 'cabina-sportage', wheel: 'volante-sportage', hood: 'capo-sportage' },
  },
  leon: {
    brand: 'SEAT', model: 'León', searchName: 'Seat Leon', lengthM: 4.18, frameM: 4.7,
    tankL: 55, litersPer100Km: { petrol: 9.2, diesel: 6.2 },
    images: { views: 'seat-leon', top: 'seat-leon-top', portrait: 'seat-leon-render', cabin: 'cabina-leon', wheel: 'volante-leon', hood: 'capo-leon' },
  },
}

/** Kilómetros que quedan con el depósito a `percent`. El motor se sabe por el combustible elegido en Ajustes. */
export function rangeKm(car: CarId, fuelType: FuelType, percent: number): number {
  const { tankL, litersPer100Km } = CARS[car]
  return Math.round(percent / 100 * tankL * 100 / litersPer100Km[fuelType.startsWith('diesel') ? 'diesel' : 'petrol'])
}

export const carImage = (name: string) => `${import.meta.env.BASE_URL}${name}.webp`
