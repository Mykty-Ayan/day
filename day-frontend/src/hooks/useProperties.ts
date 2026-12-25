import {
  useQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query'
import type { PropertyFilters, PropertyCreateInput, PropertyUpdateInput, PricingInput, PropertyStatus, TagCreateInput } from '../types/property'
import {
  listProperties,
  listAllProperties,
  getProperty,
  createProperty,
  updateProperty,
  changePropertyStatus,
  getPricing,
  createOrUpdatePricing,
  copyTariffsToAll,
  copyNearby,
  listAmenities,
  getPropertyAuditLog,
  uploadPhotos,
  setPhotoCaption,
  deletePhoto,
  reorderPhotos,
  setPhotoCover,
  linkAmenities,
  addSeasonalPrice,
  updateSeasonalPrice,
  deleteSeasonalPrice,
  addDiscountRule,
  deleteDiscountRule,
  cloneProperty,
  listTags,
  createTag,
  deleteTag as deleteTagApi,
  getPropertyTags,
  listBlocks,
  createBlock,
  deleteBlock,
  setDayPrices,
  clearDayPrices,
  type DayPriceRange,
  listCalendarFeeds,
  getPropertySetup,
  addCalendarFeed,
  syncCalendarFeed,
  removeCalendarFeed,
  getStickerSecret,
  changeStickerSecret,
} from '../api/properties'
import type { SeasonalPriceInput, DiscountRuleInput, PhotoAudience, MediaSection } from '../types/property'

const PROPERTIES_KEY = 'properties'
const PROPERTY_KEY = 'property'
const PRICING_KEY = 'pricing'
const AMENITIES_KEY = 'amenities'
const AUDIT_LOG_KEY = 'audit-log'

export function useProperties(filters: PropertyFilters = {}) {
  return useQuery({
    queryKey: [PROPERTIES_KEY, filters],
    queryFn: () => listProperties(filters),
  })
}

export function useAllProperties(
  filters: Omit<PropertyFilters, 'page' | 'per_page'> = {},
) {
  return useQuery({
    queryKey: [PROPERTIES_KEY, 'all', filters],
    queryFn: () => listAllProperties(filters),
  })
}

export function useProperty(id: string) {
  return useQuery({
    queryKey: [PROPERTY_KEY, id],
    queryFn: () => getProperty(id),
    enabled: !!id,
  })
}

export function useCreateProperty() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: PropertyCreateInput) => createProperty(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTIES_KEY] })
    },
  })
}

export function useUpdateProperty(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: PropertyUpdateInput) => updateProperty(id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTIES_KEY] })
      // The chessboard carries the flat too: its name and way of letting (the prices under it).
      qc.invalidateQueries({ queryKey: ['gantt-data'] })
      // Awaited: the panel closes on the flat as saved. Put on sale right after, a flat given
      // its number of guests read as still without one and the panel asked for it again.
      return qc.invalidateQueries({ queryKey: [PROPERTY_KEY, id] })
    },
  })
}

export function useChangePropertyStatus(id: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (status: PropertyStatus) => changePropertyStatus(id, status),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTIES_KEY] })
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY, id] })
      qc.invalidateQueries({ queryKey: [AUDIT_LOG_KEY, id] })
      qc.invalidateQueries({ queryKey: ['gantt-data'] })
    },
  })
}

export function usePropertySetup() {
  return useQuery({
    queryKey: [PROPERTIES_KEY, 'setup'],
    queryFn: getPropertySetup,
    // Prices and calendars change on the flat's page: read afresh each time the list opens.
    staleTime: 0,
  })
}

export function usePropertyPricing(propertyId: string) {
  return useQuery({
    queryKey: [PRICING_KEY, propertyId],
    queryFn: () => getPricing(propertyId),
    enabled: !!propertyId,
  })
}

export function useCreateOrUpdatePricing(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: PricingInput) => createOrUpdatePricing(propertyId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PRICING_KEY, propertyId] })
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] })
    },
  })
}

export function useCopyNearby(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (propertyIds: string[]) => copyNearby(propertyId, propertyIds),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTIES_KEY] })
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY] })
    },
  })
}

export function useCopyTariffsToAll(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => copyTariffsToAll(propertyId),
    onSuccess: () => qc.invalidateQueries({ queryKey: [PRICING_KEY] }),
  })
}

export function useAddSeasonalPrice(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: SeasonalPriceInput) => addSeasonalPrice(propertyId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PRICING_KEY, propertyId] })
    },
  })
}

export function useUpdateSeasonalPrice(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...data }: SeasonalPriceInput & { id: string }) => updateSeasonalPrice(propertyId, id, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PRICING_KEY, propertyId] })
    },
  })
}

export function useDeleteSeasonalPrice(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (seasonalPriceId: string) =>
      deleteSeasonalPrice(propertyId, seasonalPriceId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PRICING_KEY, propertyId] })
    },
  })
}

export function useAddDiscountRule(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: DiscountRuleInput) => addDiscountRule(propertyId, data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PRICING_KEY, propertyId] })
    },
  })
}

export function useDeleteDiscountRule(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (discountRuleId: string) =>
      deleteDiscountRule(propertyId, discountRuleId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PRICING_KEY, propertyId] })
    },
  })
}

export function useAmenities() {
  return useQuery({
    queryKey: [AMENITIES_KEY],
    queryFn: listAmenities,
  })
}

export function useUploadPhotos(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      files,
      startAt,
      audience,
      section,
    }: {
      files: File[]
      startAt: number
      audience?: PhotoAudience
      section?: MediaSection
    }) =>
      uploadPhotos(
        propertyId,
        files.map((file) => ({ file })),
        startAt,
        audience,
        section,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] })
    },
  })
}

export function useSetPhotoCaption(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ photoId, caption }: { photoId: string; caption: string | null }) =>
      setPhotoCaption(propertyId, photoId, caption),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] })
    },
  })
}

export function useDeletePhoto(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (photoId: string) => deletePhoto(propertyId, photoId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] })
    },
  })
}

export function useReorderPhotos(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (photoIds: string[]) => reorderPhotos(propertyId, photoIds),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] })
    },
  })
}

/** The listing photos in this order; the first one becomes the cover. */
export function useArrangePhotos(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ids, cover }: { ids: string[]; cover: string | undefined }) => {
      await reorderPhotos(propertyId, ids)
      if (ids[0] && ids[0] !== cover) await setPhotoCover(propertyId, ids[0])
    },
    // After a failure too: the order may have been saved without the cover.
    // Awaited: the arrows stay off until the new order is shown, so the next
    // move starts from it.
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] }),
        qc.invalidateQueries({ queryKey: [AUDIT_LOG_KEY, propertyId] }),
      ]),
  })
}

export function useLinkAmenities(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (amenityIds: string[]) => linkAmenities(propertyId, amenityIds),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] })
    },
  })
}

/** The flat's amenities set to exactly these: the server replaces the whole set, an empty one too. */
export function useSetAmenities(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (ids: string[]) => linkAmenities(propertyId, ids),
    // Awaited: the panel closes on the fresh flat, so opening it again starts
    // from the saved set, not the one before (and the next save would drop it).
    onSettled: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: [PROPERTY_KEY, propertyId] }),
        qc.invalidateQueries({ queryKey: [AUDIT_LOG_KEY, propertyId] }),
      ]),
  })
}

export function usePropertyAuditLog(propertyId: string) {
  return useQuery({
    queryKey: [AUDIT_LOG_KEY, propertyId],
    queryFn: () => getPropertyAuditLog(propertyId),
    enabled: !!propertyId,
  })
}

// --- Clone ---

export function useCloneProperty() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => cloneProperty(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [PROPERTIES_KEY] })
    },
  })
}

// --- Tags ---

const TAGS_KEY = 'tags'
const PROPERTY_TAGS_KEY = 'property-tags'

export function useTags() {
  return useQuery({
    queryKey: [TAGS_KEY],
    queryFn: listTags,
  })
}

export function useCreateTag() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (data: TagCreateInput) => createTag(data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [TAGS_KEY] })
    },
  })
}

export function useDeleteTag() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => deleteTagApi(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [TAGS_KEY] })
    },
  })
}

export function usePropertyTags(propertyId: string) {
  return useQuery({
    queryKey: [PROPERTY_TAGS_KEY, propertyId],
    queryFn: () => getPropertyTags(propertyId),
    enabled: !!propertyId,
  })
}

// --- Closed nights (blocks) ---

export function useBlocks(propertyId: string, dateFrom: string, dateTo: string) {
  return useQuery({
    queryKey: ['property-blocks', propertyId, dateFrom, dateTo],
    queryFn: () => listBlocks(propertyId, dateFrom, dateTo),
  })
}

function useBlocksChange<T>(propertyId: string, change: (input: T) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: change,
    onSuccess: () => {
      // The chessboard and the booking calendars show closed nights too.
      qc.invalidateQueries({ queryKey: ['property-blocks', propertyId] })
      qc.invalidateQueries({ queryKey: ['gantt-data'] })
      qc.invalidateQueries({ queryKey: ['bookings'] })
    },
  })
}

export function useCreateBlock(propertyId: string) {
  return useBlocksChange(propertyId, (body: { start_date: string; end_date: string; reason?: string }) =>
    createBlock(propertyId, body),
  )
}

export function useDeleteBlock(propertyId: string) {
  return useBlocksChange(propertyId, (blockId: string) => deleteBlock(propertyId, blockId))
}

function useDayPricesChange<T>(change: (input: T) => Promise<unknown>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: change,
    onSuccess: () => {
      // The chessboard shows the nights' prices, and the booking form counts them.
      qc.invalidateQueries({ queryKey: ['gantt-data'] })
      qc.invalidateQueries({ queryKey: ['price-calculation'] })
    },
  })
}

export function useSetDayPrices() {
  return useDayPricesChange(({ propertyId, ...body }: DayPriceRange & { propertyId: string; price: number }) =>
    setDayPrices(propertyId, body),
  )
}

export function useClearDayPrices() {
  return useDayPricesChange(({ propertyId, ...range }: DayPriceRange & { propertyId: string }) =>
    clearDayPrices(propertyId, range),
  )
}

// --- Platforms' calendars ---

export function useStickerSecret(propertyId: string) {
  return useQuery({
    queryKey: ['sticker-secret', propertyId],
    queryFn: () => getStickerSecret(propertyId),
  })
}

export function useChangeStickerSecret(propertyId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => changeStickerSecret(propertyId),
    onSuccess: (secret) => {
      qc.setQueryData(['sticker-secret', propertyId], secret)
      qc.invalidateQueries({ queryKey: [AUDIT_LOG_KEY, propertyId] })
    },
  })
}

export function useCalendarFeeds(propertyId: string, enabled = true) {
  return useQuery({
    queryKey: ['calendar-feeds', propertyId],
    queryFn: () => listCalendarFeeds(propertyId),
    enabled,
  })
}

function useCalendarFeedsChange<T, R>(propertyId: string, change: (input: T) => Promise<R>) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: change,
    onSuccess: () => {
      // A calendar closes and frees nights: the blocks, the chessboard and the booking calendars.
      qc.invalidateQueries({ queryKey: ['calendar-feeds', propertyId] })
      qc.invalidateQueries({ queryKey: ['property-blocks', propertyId] })
      qc.invalidateQueries({ queryKey: ['gantt-data'] })
      qc.invalidateQueries({ queryKey: ['bookings'] })
    },
  })
}

export function useAddCalendarFeed(propertyId: string) {
  return useCalendarFeedsChange(propertyId, (body: { name: string; url: string }) => addCalendarFeed(propertyId, body))
}

export function useSyncCalendarFeed(propertyId: string) {
  return useCalendarFeedsChange(propertyId, (feedId: string) => syncCalendarFeed(propertyId, feedId))
}

export function useRemoveCalendarFeed(propertyId: string) {
  return useCalendarFeedsChange(propertyId, (feedId: string) => removeCalendarFeed(propertyId, feedId))
}
