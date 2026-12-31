import { CARS, carImage, type CarId } from '../../core/cars'

export function Car3D({ car }: { car: CarId }) {
  return <div className="cockpit-car-3d" aria-hidden="true"><img src={carImage(CARS[car].images.portrait)} alt="" /></div>
}
