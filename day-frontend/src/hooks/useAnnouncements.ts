import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  changeAnnouncement,
  createAnnouncement,
  deleteAnnouncement,
  getAnnouncement,
  listAnnouncements,
  listDayCodes,
  listTargets,
  putAnnouncementPhoto,
  removeAnnouncementPhoto,
  sendAnnouncement,
  testAnnouncement,
  type AnnouncementBody,
} from '../api/announcements'
import { getGuestBot } from '../api/guest-app'

const LIST_KEY = 'day-announcements'
const POLL_MS = 4000

/** While one is being sent the list is read again every few seconds, and stops when none is. */
export function useAnnouncements() {
  return useQuery({
    queryKey: [LIST_KEY],
    queryFn: listAnnouncements,
    retry: false,
    refetchInterval: (query) => (query.state.data?.some((a) => a.status === 'sending') ? POLL_MS : false),
  })
}

// A draft is read once, when its form opens, and kept by the form after that: no cached copy to open an old one from,
// and no re-read under a form the staff member is typing in.
export const useAnnouncement = (id: string | null) =>
  useQuery({
    queryKey: [LIST_KEY, id],
    queryFn: () => getAnnouncement(id as string),
    enabled: id !== null,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  })

export const useTargets = () => useQuery({ queryKey: [LIST_KEY, 'targets'], queryFn: listTargets, retry: false })

export const useDayCodes = () => useQuery({ queryKey: [LIST_KEY, 'day-codes'], queryFn: listDayCodes, retry: false })

/** The guests' bot, for the sentence that sends the staff member to press «Старт». */
export const useGuestBot = () => useQuery({ queryKey: [LIST_KEY, 'bot'], queryFn: getGuestBot, retry: false, staleTime: 5 * 60_000 })

/** Every change of a draft returns the draft whole: the page keeps that answer, not a copy of its own. */
export function useAnnouncementActions() {
  const qc = useQueryClient()
  const refresh = () => qc.invalidateQueries({ queryKey: [LIST_KEY], exact: true })
  const settled = { onSettled: refresh }
  return {
    save: useMutation({
      mutationFn: ({ id, body }: { id: string | null; body: AnnouncementBody }) =>
        id ? changeAnnouncement(id, body) : createAnnouncement(body),
      ...settled,
    }),
    photo: useMutation({
      mutationFn: ({ id, file }: { id: string; file: File | null }) =>
        file ? putAnnouncementPhoto(id, file) : removeAnnouncementPhoto(id),
      ...settled,
    }),
    test: useMutation({ mutationFn: testAnnouncement, ...settled }),
    send: useMutation({ mutationFn: ({ id, expected }: { id: string; expected: number }) => sendAnnouncement(id, expected), ...settled }),
    remove: useMutation({ mutationFn: deleteAnnouncement, ...settled }),
  }
}
