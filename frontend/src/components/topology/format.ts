import { useI18n } from 'vue-i18n'

/** Locale-aware "25 Gb/s" / "100 Mb/s" formatter, shared by list and inspector. */
export function useSpeedFormat(): (mbps: number | null | undefined) => string {
  const { n } = useI18n()
  return (mbps) => {
    if (!mbps) return '—'
    return mbps >= 1000 ? `${n(mbps / 1000)} Gb/s` : `${n(mbps)} Mb/s`
  }
}
