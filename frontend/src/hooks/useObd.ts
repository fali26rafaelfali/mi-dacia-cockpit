import { useCallback, useEffect, useRef, useState } from 'react'
import { ADAPTER_SERVICES, findChannel, writeTo, type BleApi, type BleCharacteristic, type BleDevice } from '../features/obd/adapter'
import { talkToCar, type CarState } from '../features/obd/conversation'
import type { ObdData } from '../features/obd/readings'

interface Pending { resolve(response: string): void; reject(reason: Error): void }

const bluetoothApi = () => (navigator as Navigator & { bluetooth?: BleApi }).bluetooth

export function useObd() {
  /** El adaptador; que esté conectado no quiere decir que el coche conteste (ver `car`). */
  const [connected, setConnected] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [car, setCar] = useState<CarState>('searching')
  const [deviceName, setDeviceName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<ObdData>({})
  const deviceRef = useRef<BleDevice | null>(null)
  const writeRef = useRef<BleCharacteristic | null>(null)
  const notifyRef = useRef<BleCharacteristic | null>(null)
  const bufferRef = useRef('')
  const pendingRef = useRef<Pending | null>(null)
  // Cada conexión tiene su número: una conversación antigua no puede escribir datos en otra.
  const sessionRef = useRef(0)
  const decoderRef = useRef(new TextDecoder())
  const encoderRef = useRef(new TextEncoder())

  const onNotification = useCallback((event: Event) => {
    const value = (event.target as BleCharacteristic).value
    if (!value) return
    bufferRef.current += decoderRef.current.decode(value)
    if (!bufferRef.current.includes('>')) return
    const response = bufferRef.current.replace(/>/g, '').trim()
    bufferRef.current = ''
    pendingRef.current?.resolve(response)
  }, [])

  const ask = useCallback((command: string, timeoutMs = 2500) => new Promise<string>((resolve, reject) => {
    const characteristic = writeRef.current
    if (!characteristic) { reject(new Error('Adaptador desconectado')); return }
    bufferRef.current = ''
    const finish = () => {
      window.clearTimeout(timer)
      if (pendingRef.current === pending) pendingRef.current = null
    }
    const pending: Pending = {
      resolve: (response) => { finish(); resolve(response) },
      reject: (reason) => { finish(); reject(reason) },
    }
    const timer = window.setTimeout(() => pending.reject(new Error(`Sin respuesta a ${command}`)), timeoutMs)
    pendingRef.current = pending
    void writeTo(characteristic, encoderRef.current.encode(`${command}\r`)).catch(pending.reject)
  }), [])

  const disconnect = useCallback(() => {
    sessionRef.current += 1
    writeRef.current = null
    notifyRef.current?.removeEventListener('characteristicvaluechanged', onNotification)
    notifyRef.current = null
    const device = deviceRef.current
    deviceRef.current = null
    pendingRef.current?.reject(new Error('Adaptador desconectado'))
    device?.gatt?.disconnect()
    // Sin adaptador no hay lecturas: conservar la última dejaría el velocímetro clavado.
    setData({})
    setCar('searching')
    setConnected(false)
    setConnecting(false)
  }, [onNotification])

  const connect = useCallback(async () => {
    const bluetooth = bluetoothApi()
    if (!bluetooth) { setError('Web Bluetooth no está disponible. Usa Chrome en Android con un adaptador OBD BLE.'); return false }
    setConnecting(true)
    setError(null)
    try {
      const device = await bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ADAPTER_SERVICES })
      if (!device.gatt) throw new Error('El dispositivo no ofrece Bluetooth GATT')
      deviceRef.current = device
      device.addEventListener('gattserverdisconnected', () => { if (deviceRef.current === device) disconnect() })
      const channel = await findChannel(await device.gatt.connect())
      if (!channel) throw new Error('La app no reconoce este adaptador. Tiene que ser un OBD con Bluetooth BLE (4.0 o posterior).')
      writeRef.current = channel.write
      notifyRef.current = channel.notify
      await channel.notify.startNotifications()
      channel.notify.addEventListener('characteristicvaluechanged', onNotification)
      sessionRef.current += 1
      const session = sessionRef.current
      const active = () => sessionRef.current === session
      for (const command of ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATSP0']) {
        try { await ask(command, 4000) } catch { /* algunos ELM omiten comandos AT */ }
        if (!active()) return false
      }
      setDeviceName(device.name ?? 'Adaptador OBD')
      setConnected(true)
      setConnecting(false)
      void talkToCar({
        ask, active, onState: setCar,
        onReading: (key, value) => setData((current) => current[key] === value ? current : { ...current, [key]: value }),
        onLost: () => setData({}),
      })
      return true
    } catch (reason) {
      disconnect()
      setError(reason instanceof Error ? reason.message : 'No se pudo conectar con el adaptador OBD')
      return false
    }
  }, [ask, disconnect, onNotification])

  useEffect(() => disconnect, [disconnect])
  return { supported: Boolean(bluetoothApi()), connected, connecting, car, deviceName, error, data, connect, disconnect }
}
