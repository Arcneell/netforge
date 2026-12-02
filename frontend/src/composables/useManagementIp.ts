import { useI18n } from 'vue-i18n'
import { ApiError, ipsApi } from '@/api'
import { useApiErrorMessage } from '@/composables/useApiErrorMessage'
import { useIpPanel } from '@/composables/useIpPanel'
import { useToast } from '@/composables/useToast'

const IPV4 = /^(\d{1,3})(\.\d{1,3}){3}$/

/** Opens the IP panel for a switch management address, or says there is no record. */
export function useManagementIp(): { openManagementIp: (address: string) => Promise<void> } {
  const { t } = useI18n()
  const { openIp } = useIpPanel()
  const toast = useToast()
  const { notify } = useApiErrorMessage()

  async function openManagementIp(raw: string): Promise<void> {
    // `inet` values may carry a prefix length (10.0.0.1/32); records are by host address.
    const address = raw.split('/')[0]!
    // Management addresses can be IPv6 or hostnames; only IPv4 has records and
    // the API rejects anything else with a 422.
    if (!IPV4.test(address)) {
      toast.info(t('ip.noRecordFor', { address }))
      return
    }
    try {
      const page = await ipsApi.list({ address, page_size: 1 })
      const found = page.items[0]
      if (found) await openIp(found.id)
      else toast.info(t('ip.noRecordFor', { address }))
    } catch (e) {
      if (e instanceof ApiError && e.status === 422) toast.info(t('ip.noRecordFor', { address }))
      else notify(e)
    }
  }

  return { openManagementIp }
}
