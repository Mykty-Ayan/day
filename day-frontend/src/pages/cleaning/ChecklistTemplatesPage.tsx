import { AnimatePresence, motion } from 'framer-motion'
import { ArrowDown, ArrowUp, Check, GripVertical, Pencil, Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { intlLocale } from '../miniapp/format'
import { parseApiDateTime } from '../../utils/date-time'

import Button from '../../components/ui/Button'
import ConfirmDialog from '../../components/ui/ConfirmDialog'
import { showToast } from '../../components/ui/Toast'
import { errorText } from '../miniapp/errors'
import {
  useAddChecklistItem,
  useChecklistTemplate,
  useChecklistTemplates,
  useCreateChecklistTemplate,
  useDeleteChecklistItem,
  useDeleteChecklistTemplate,
  useReorderChecklistItems,
  useUpdateChecklistItem,
  useUpdateChecklistTemplate,
} from '../../hooks/useCleaning'
import type { ChecklistItem } from '../../types/cleaning'

export default function ChecklistTemplatesPage() {
  const { t, i18n } = useTranslation()
  const { data: templates, isLoading } = useChecklistTemplates()
  const createMutation = useCreateChecklistTemplate()
  const deleteMutation = useDeleteChecklistTemplate()
  const updateTemplateMutation = useUpdateChecklistTemplate()
  const [showCreate, setShowCreate] = useState(false)
  const [newName, setNewName] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editingTemplateId, setEditingTemplateId] = useState<string | null>(null)
  const [templateNameDraft, setTemplateNameDraft] = useState('')
  // A template goes with its points, so the bin asks first.
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null)

  function handleCreate() {
    if (!newName.trim()) return
    createMutation.mutate(
      { name: newName.trim() },
      {
        onSuccess: () => {
          showToast('success', t('checklists.templateCreated'))
          setNewName('')
          setShowCreate(false)
        },
        onError: (err: Error) => showToast('error', errorText(err, t('checklists.failed'), t)),
      },
    )
  }

  function handleDelete(id: string) {
    deleteMutation.mutate(id, {
      onSuccess: () => {
        showToast('success', t('checklists.templateDeleted'))
        if (selectedId === id) setSelectedId(null)
      },
      onError: (err: Error) => showToast('error', errorText(err, t('checklists.failed'), t)),
      onSettled: () => setDeleting(null),
    })
  }

  function startTemplateEdit(id: string, currentName: string) {
    setEditingTemplateId(id)
    setTemplateNameDraft(currentName)
  }

  function cancelTemplateEdit() {
    setEditingTemplateId(null)
    setTemplateNameDraft('')
  }

  function submitTemplateEdit(id: string, currentName: string) {
    const name = templateNameDraft.trim()
    if (!name) {
      showToast('error', t('checklists.templateNameRequired'))
      return
    }
    if (name === currentName) {
      cancelTemplateEdit()
      return
    }
    updateTemplateMutation.mutate(
      { id, data: { name } },
      {
        onSuccess: () => {
          showToast('success', t('checklists.templateUpdated'))
          cancelTemplateEdit()
        },
        onError: (err: Error) => {
          showToast('error', errorText(err, t('checklists.failed'), t))
        },
      },
    )
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
      className="w-full max-w-[1180px] mx-auto px-4 py-4 sm:px-6 sm:py-6"
    >
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold text-ink">
          {t('checklists.title')}
          {templates && templates.length > 0 && (
            <span className="ml-2 font-semibold tabular-nums text-ink-muted">{templates.length}</span>
          )}
        </h1>
        <button
          type="button"
          onClick={() => setShowCreate(!showCreate)}
          aria-expanded={showCreate}
          className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface-card px-3.5 text-sm font-semibold text-ink transition-colors hover:bg-surface-page"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t('checklists.newTemplate')}
        </button>
      </div>

      {showCreate && (
        <motion.div
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: 'auto' }}
          className="bg-surface-card rounded-2xl border border-line p-4 mb-6"
        >
          <div className="flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              placeholder={t('checklists.templateName')}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="min-h-[44px] flex-1 rounded-xl border border-line-field bg-surface-card px-3 text-sm outline-none focus:border-accent"
              onKeyDown={(e) => e.key === 'Enter' && handleCreate()}
            />
            <Button
              onClick={handleCreate}
              disabled={createMutation.isPending || !newName.trim()}
              className="w-full sm:w-auto"
            >
              {t('common.create')}
            </Button>
          </div>
        </motion.div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:justify-center">
        {/* Template List */}
        <div className="min-w-0 space-y-3 xl:w-[540px]">
          {isLoading ? (
            <div className="text-center py-8 text-ink-muted">{t('common.loading')}</div>
          ) : !templates?.length ? (
            <div className="rounded-2xl border border-dashed border-line px-5 py-10 text-center text-sm text-ink-muted">
              {t('checklists.noTemplates')}
            </div>
          ) : (
            templates.map((tmpl) => (
              <motion.div
                key={tmpl.id}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                className={`bg-surface-card rounded-xl border p-4 cursor-pointer transition-all ${
                  selectedId === tmpl.id
                    ? 'border-accent bg-accent-soft'
                    : 'border-line hover:border-ink-muted/40'
                }`}
                onClick={() => setSelectedId(tmpl.id)}
              >
                <div className="flex min-w-0 items-start justify-between gap-2">
                  {editingTemplateId === tmpl.id ? (
                    <input
                      autoFocus
                      value={templateNameDraft}
                      onChange={(e) => setTemplateNameDraft(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          submitTemplateEdit(tmpl.id, tmpl.name)
                        }
                        if (e.key === 'Escape') {
                          e.preventDefault()
                          cancelTemplateEdit()
                        }
                      }}
                      className="min-w-0 flex-1 rounded-lg border border-line-field bg-surface-card px-2 py-1 text-sm outline-none focus:border-accent"
                    />
                  ) : (
                    <button
                      type="button"
                      aria-pressed={selectedId === tmpl.id}
                      className="min-h-[2.5rem] min-w-0 flex-1 break-words text-left text-sm font-medium leading-5 line-clamp-2"
                      title={tmpl.name}
                      onDoubleClick={(e) => {
                        e.stopPropagation()
                        startTemplateEdit(tmpl.id, tmpl.name)
                      }}
                    >
                      {tmpl.name}
                    </button>
                  )}
                  <div className="flex items-center gap-1">
                    {editingTemplateId === tmpl.id ? (
                      <>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            submitTemplateEdit(tmpl.id, tmpl.name)
                          }}
                          disabled={updateTemplateMutation.isPending}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-success-soft hover:text-success disabled:opacity-50"
                          aria-label={t('checklists.saveName')}
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            cancelTemplateEdit()
                          }}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink"
                          aria-label={t('checklists.cancelName')}
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={(e) => {
                          e.stopPropagation()
                          startTemplateEdit(tmpl.id, tmpl.name)
                        }}
                        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink"
                        aria-label={t('checklists.editName')}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        setDeleting({ id: tmpl.id, name: tmpl.name })
                      }}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-danger/10 hover:text-danger"
                      aria-label={t('checklists.deleteTemplate')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <p className="text-xs text-ink-muted mt-1">
                  {t('checklists.created', { date: parseApiDateTime(tmpl.created_at).toLocaleDateString(intlLocale(i18n.language)) })}
                </p>
              </motion.div>
            ))
          )}
        </div>

        {/* Template Detail */}
        <AnimatePresence mode="wait">
          {selectedId && (
            <motion.div
              key={selectedId}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              className="min-w-0 w-full xl:w-[540px]"
            >
              <TemplateDetail templateId={selectedId} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <ConfirmDialog
        open={deleting !== null}
        variant="danger"
        title={t('checklists.deleteTemplateTitle', { name: deleting?.name ?? '' })}
        message={t('checklists.deleteTemplateWarning')}
        confirmLabel={t('checklists.deleteTemplate')}
        loading={deleteMutation.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => deleting && handleDelete(deleting.id)}
      />
    </motion.div>
  )
}

function TemplateDetail({ templateId }: { templateId: string }) {
  const { t } = useTranslation()
  const { data, isLoading } = useChecklistTemplate(templateId)
  const addItemMutation = useAddChecklistItem(templateId)
  const deleteItemMutation = useDeleteChecklistItem(templateId)
  const reorderMutation = useReorderChecklistItems(templateId)
  const updateItemMutation = useUpdateChecklistItem(templateId)
  const [newItemTitle, setNewItemTitle] = useState('')
  const [draggingId, setDraggingId] = useState<string | null>(null)
  const [editingItemId, setEditingItemId] = useState<string | null>(null)
  const [itemTitleDraft, setItemTitleDraft] = useState('')

  function handleAddItem() {
    if (!newItemTitle.trim()) return
    addItemMutation.mutate(
      { title: newItemTitle.trim() },
      {
        onSuccess: () => {
          setNewItemTitle('')
          showToast('success', t('checklists.itemAdded'))
        },
        onError: (err: Error) => showToast('error', errorText(err, t('checklists.failed'), t)),
      },
    )
  }

  if (isLoading) {
    return <div className="text-center py-8 text-ink-muted">{t('common.loading')}</div>
  }

  if (!data) return null
  const items = data.items

  function reorderList(
    list: ChecklistItem[],
    sourceId: string,
    targetId: string,
  ): ChecklistItem[] {
    const sourceIndex = list.findIndex((item) => item.id === sourceId)
    const targetIndex = list.findIndex((item) => item.id === targetId)
    if (sourceIndex === -1 || targetIndex === -1 || sourceIndex === targetIndex) {
      return list
    }

    const next = [...list]
    const [moved] = next.splice(sourceIndex, 1)
    next.splice(targetIndex, 0, moved)
    return next
  }

  function handleDrop(targetId: string) {
    if (!draggingId) return
    if (draggingId === targetId) {
      setDraggingId(null)
      return
    }

    const next = reorderList(items, draggingId, targetId)
    if (next === items) {
      setDraggingId(null)
      return
    }
    reorderMutation.mutate(next.map((item) => item.id), {
      onError: (err: Error) => {
        showToast('error', errorText(err, t('checklists.failed'), t))
      },
    })
    setDraggingId(null)
  }

  // The same order change as a drag, one step at a time: from the keyboard and on a phone.
  function move(item: ChecklistItem, by: -1 | 1) {
    const at = items.indexOf(item)
    const target = items[at + by]
    if (!target) return
    reorderMutation.mutate(reorderList(items, item.id, target.id).map((one) => one.id), {
      onError: (err: Error) => showToast('error', errorText(err, t('checklists.failed'), t)),
    })
  }

  function startItemEdit(item: ChecklistItem) {
    setEditingItemId(item.id)
    setItemTitleDraft(item.title)
  }

  function cancelItemEdit() {
    setEditingItemId(null)
    setItemTitleDraft('')
  }

  function submitItemEdit(item: ChecklistItem) {
    const title = itemTitleDraft.trim()
    if (!title) {
      showToast('error', t('checklists.itemTitleRequired'))
      return
    }
    if (title === item.title) {
      cancelItemEdit()
      return
    }
    updateItemMutation.mutate(
      {
        itemId: item.id,
        data: { title },
      },
      {
        onSuccess: () => {
          showToast('success', t('checklists.itemUpdated'))
          cancelItemEdit()
        },
        onError: (err: Error) => {
          showToast('error', errorText(err, t('checklists.failed'), t))
        },
      },
    )
  }

  return (
    <div className="w-full min-w-0 bg-surface-card rounded-2xl border border-line p-4 sm:p-6">
      <h2 className="text-lg font-semibold text-ink mb-4 break-words">
        {data.template.name}
      </h2>

      <div className="space-y-2 mb-4">
        {items.map((item, index) => (
          <div
            key={item.id}
            draggable={!reorderMutation.isPending && editingItemId !== item.id}
            onDragStart={(e) => {
              setDraggingId(item.id)
              e.dataTransfer.effectAllowed = 'move'
            }}
            onDragOver={(e) => {
              e.preventDefault()
              e.dataTransfer.dropEffect = 'move'
            }}
            onDragEnd={() => setDraggingId(null)}
            onDrop={() => handleDrop(item.id)}
            className={`flex max-w-full items-start gap-3 overflow-hidden rounded-lg border p-3 transition-colors sm:items-center ${
              draggingId === item.id
                ? 'bg-surface-page border-line'
                : 'bg-surface-page border-transparent'
            } ${reorderMutation.isPending ? 'cursor-progress' : 'cursor-grab'}`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-3">
              <GripVertical className="w-4 h-4 shrink-0 text-ink-muted/60" />
              <span className="w-6 shrink-0 text-xs text-ink-muted">
                {index + 1}.
              </span>
              {editingItemId === item.id ? (
                <input
                  autoFocus
                  value={itemTitleDraft}
                  onChange={(e) => setItemTitleDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      submitItemEdit(item)
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      cancelItemEdit()
                    }
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="min-w-0 flex-1 rounded-lg border border-line-field bg-surface-card px-2 py-1 text-sm outline-none focus:border-accent"
                />
              ) : (
                <span
                  className="min-h-[2.5rem] min-w-0 flex-1 break-words text-sm leading-5 line-clamp-2"
                  title={item.title}
                  onDoubleClick={(e) => {
                    e.stopPropagation()
                    startItemEdit(item)
                  }}
                >
                  {item.title}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {editingItemId === item.id ? (
                <>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      submitItemEdit(item)
                    }}
                    disabled={updateItemMutation.isPending}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-success-soft hover:text-success disabled:opacity-50"
                    aria-label={t('checklists.saveItem')}
                  >
                    <Check className="h-4 w-4" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      cancelItemEdit()
                    }}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink"
                    aria-label={t('checklists.cancelItem')}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => move(item, -1)}
                    disabled={index === 0 || reorderMutation.isPending}
                    className="flex h-11 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink disabled:opacity-30"
                    aria-label={t('checklists.moveUp', { title: item.title })}
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => move(item, 1)}
                    disabled={index === items.length - 1 || reorderMutation.isPending}
                    className="flex h-11 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink disabled:opacity-30"
                    aria-label={t('checklists.moveDown', { title: item.title })}
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation()
                      startItemEdit(item)
                    }}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-surface-page hover:text-ink"
                    aria-label={t('checklists.editItem')}
                  >
                    <Pencil className="h-4 w-4" />
                  </button>
                </>
              )}
              <button
                onClick={() =>
                  deleteItemMutation.mutate(item.id, {
                    onError: (err: Error) => showToast('error', errorText(err, t('checklists.failed'), t)),
                  })
                }
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-danger/10 hover:text-danger"
                aria-label={t('checklists.deleteItem')}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="text"
          placeholder={t('checklists.newItem')}
          aria-label={t('checklists.newItem')}
          value={newItemTitle}
          onChange={(e) => setNewItemTitle(e.target.value)}
          className="flex-1 bg-surface-page border border-line-field rounded-xl p-2.5 outline-none focus:border-accent text-sm"
          onKeyDown={(e) => e.key === 'Enter' && handleAddItem()}
        />
        <Button
          onClick={handleAddItem}
          disabled={addItemMutation.isPending || !newItemTitle.trim()}
          className="w-full sm:w-auto sm:min-w-[96px]"
        >
          {t('common.add')}
        </Button>
      </div>
    </div>
  )
}
