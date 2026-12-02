import { useI18n } from 'vue-i18n'
import { ipsApi } from '@/api'
import { useIpPanel } from '@/composables/useIpPanel'
import { useToast } from '@/composables/useToast'

/** Opens the IP panel for a switch management address, or says there is no record. */
export function useManagementIp(): { openManagementIp: (address: string) => Promise<void> } {
  const { t } = useI18n()
  const { openIp } = useIpPanel()
  const toast = useToast()

  async function openManagementIp(raw: string): Promise<void> {
    // `inet` values may carry a prefix length (10.0.0.1/32); records are by host address.
    const address = raw.split('/')[0]!
    try {
      const page = await ipsApi.list({ address, page_size: 1 })
      const found = page.items[0]
      if (found) await openIp(found.id)
      else toast.info(t('ip.noRecordFor', { address }))
    } catch {
      toast.error(t('common.error'))
    }
  }

  return { openManagementIp }
}
