import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { approveDayHost, listDayHosts, refuseDayHost } from '../api/day'

const HOSTS_KEY = 'day-hosts'

export function useDayHosts() {
  return useQuery({ queryKey: [HOSTS_KEY], queryFn: listDayHosts, retry: false })
}

// Win or lose (a colleague decided first, the server says 409), the list is read again.
export function useApproveDayHost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (companyId: string) => approveDayHost(companyId),
    onSettled: () => qc.invalidateQueries({ queryKey: [HOSTS_KEY] }),
  })
}

export function useRefuseDayHost() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ companyId, note }: { companyId: string; note: string }) => refuseDayHost(companyId, note),
    onSettled: () => qc.invalidateQueries({ queryKey: [HOSTS_KEY] }),
  })
}
