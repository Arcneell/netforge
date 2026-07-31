import {
  BatteryCharging,
  Camera,
  HardDrive,
  Laptop,
  Monitor,
  Phone,
  Printer,
  Server,
  Wifi,
} from '@lucide/vue'

/** `device_type` → icon, shared by the device plate and its group plate. */
const DEVICE_ICONS: Record<string, typeof HardDrive> = {
  server: Server,
  desktop: Monitor,
  laptop: Laptop,
  printer: Printer,
  phone: Phone,
  ap: Wifi,
  camera: Camera,
  ups: BatteryCharging,
  other: HardDrive,
}

export function deviceIcon(type: string | null | undefined): typeof HardDrive {
  return DEVICE_ICONS[type ?? 'other'] ?? HardDrive
}
