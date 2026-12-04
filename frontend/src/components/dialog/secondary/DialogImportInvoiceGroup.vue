<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition-opacity duration-300"
      enter-from-class="opacity-0"
      enter-to-class="opacity-100"
      leave-active-class="transition-opacity duration-200"
      leave-from-class="opacity-100"
      leave-to-class="opacity-0"
    >
      <div v-if="isOpen" class="fixed inset-0 z-99999 bg-gray-900/50" @click="close"></div>
    </Transition>

    <Transition
      enter-active-class="transition-transform duration-300 ease-out"
      enter-from-class="translate-x-full"
      enter-to-class="translate-x-0"
      leave-active-class="transition-transform duration-200 ease-in"
      leave-from-class="translate-x-0"
      leave-to-class="translate-x-full"
    >
      <div
        v-if="isOpen"
        class="fixed inset-y-0 right-0 z-99999 flex w-full max-w-sm flex-col bg-white shadow-xl dark:bg-gray-900"
        role="dialog"
        aria-modal="true"
      >
        <div class="sidebar-gradient-bg relative flex shrink-0 items-center justify-between gap-3 px-5 py-5">
          <div>
            <h4 class="text-lg font-semibold text-white">Import Invoice Grouping</h4>
            <p class="mt-1 text-sm text-white/70">Group PB into invoices from an XLSX file.</p>
          </div>
          <button
            @click="close"
            type="button"
            class="transition-color flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/10 text-white/80 hover:bg-white/20 hover:text-white"
          >
            <CloseIcon class="h-5 w-5" />
          </button>
        </div>

        <form class="flex flex-1 flex-col overflow-hidden" @submit.prevent="submit">
          <div class="no-scrollbar flex-1 overflow-y-auto px-5 py-5">
            <div class="flex flex-col gap-5">
              <!-- Step 1: template -->
              <div class="rounded-lg border border-gray-200 p-4 dark:border-gray-800">
                <p class="text-sm font-medium text-gray-800 dark:text-white/90">1. Download template</p>
                <p class="mt-1 text-theme-xs text-gray-500 dark:text-gray-400">
                  Columns: <span class="font-medium">Invoice Number | PB Number | Note</span>. One row = one PB. Rows
                  with the same invoice number are grouped into the same invoice.
                </p>
                <button
                  @click="downloadTemplate"
                  type="button"
                  :disabled="isDownloading"
                  class="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-theme-sm font-medium text-gray-700 shadow-theme-xs hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.03]"
                >
                  <DownloadIcon class="h-4 w-4" />
                  {{ isDownloading ? 'Downloading...' : 'Download Template' }}
                </button>
              </div>

              <!-- Step 2: upload -->
              <div class="rounded-lg border border-gray-200 p-4 dark:border-gray-800">
                <p class="text-sm font-medium text-gray-800 dark:text-white/90">2. Upload file</p>
                <p class="mt-1 text-theme-xs text-gray-500 dark:text-gray-400">
                  Only completed PB that is ready to invoice. Max 5000 rows. If any row is invalid, the whole import is
                  rolled back.
                </p>
                <label
                  class="mt-3 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border border-dashed px-4 py-6 text-center transition-colors"
                  :class="
                    isDragging
                      ? 'border-brand-400 bg-brand-50 dark:border-brand-700 dark:bg-brand-500/10'
                      : 'border-gray-300 hover:border-brand-300 dark:border-gray-700 dark:hover:border-brand-800'
                  "
                  @dragover.prevent="isDragging = true"
                  @dragleave.prevent="isDragging = false"
                  @drop.prevent="onDrop"
                >
                  <UploadIcon class="h-6 w-6 text-gray-500 dark:text-gray-400" />
                  <span v-if="file" class="break-all text-sm font-medium text-gray-800 dark:text-white/90">
                    {{ file.name }}
                  </span>
                  <span v-else class="text-sm text-gray-500 dark:text-gray-400">
                    Click to choose or drop an .xlsx file here
                  </span>
                  <input
                    ref="fileInput"
                    type="file"
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    class="hidden"
                    @change="onFileChange"
                  />
                </label>
              </div>

              <div v-if="errorMessage" class="rounded-lg bg-error-50 p-3 dark:bg-error-500/10">
                <p class="text-sm text-error-600 dark:text-error-500">{{ errorMessage }}</p>
                <ul v-if="errorDetails.length" class="mt-2 max-h-48 list-disc space-y-1 overflow-y-auto pl-5">
                  <li v-for="(detail, idx) in errorDetails" :key="idx" class="text-theme-xs text-error-600 dark:text-error-500">
                    {{ detail }}
                  </li>
                </ul>
              </div>

              <div v-if="result" class="rounded-lg bg-success-50 p-4 dark:bg-success-500/10">
                <p class="text-sm font-medium text-success-700 dark:text-success-500">Import completed</p>
                <dl class="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-theme-xs text-gray-700 dark:text-gray-300">
                  <dt>Rows processed</dt>
                  <dd class="text-right font-medium">{{ result.rows_processed ?? 0 }}</dd>
                  <dt>PB assigned</dt>
                  <dd class="text-right font-medium">{{ result.pb_assigned ?? 0 }}</dd>
                  <dt>PB skipped (already grouped)</dt>
                  <dd class="text-right font-medium">{{ result.pb_skipped_already_grouped ?? 0 }}</dd>
                  <dt>Invoices created</dt>
                  <dd class="text-right font-medium">{{ result.invoice_groups_created ?? 0 }}</dd>
                  <dt>Invoices existing</dt>
                  <dd class="text-right font-medium">{{ result.invoice_groups_existing ?? 0 }}</dd>
                </dl>
                <div v-if="result.invoices?.length" class="mt-3 max-h-48 overflow-y-auto border-t border-success-200 pt-2 dark:border-success-500/20">
                  <div
                    v-for="inv in result.invoices"
                    :key="inv.invoice_number"
                    class="flex items-center justify-between py-1 text-theme-xs text-gray-700 dark:text-gray-300"
                  >
                    <span class="font-medium">{{ inv.invoice_number }} <span class="text-gray-500">({{ inv.company_code }})</span></span>
                    <span>+{{ inv.assigned }} / skip {{ inv.skipped }}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div class="flex items-center justify-end gap-3 border-t border-gray-200 px-5 py-4 dark:border-gray-800">
            <button
              @click="close"
              type="button"
              class="flex-1 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-theme-sm font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:bg-white/[0.03]"
            >
              {{ result ? 'Close' : 'Cancel' }}
            </button>
            <button
              type="submit"
              :disabled="!file || isSubmitting"
              class="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 py-2.5 text-theme-sm font-medium text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <UploadIcon class="h-4 w-4" />
              {{ isSubmitting ? 'Importing...' : 'Import' }}
            </button>
          </div>
        </form>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup>
import { ref, watch } from 'vue'
import { DownloadIcon, UploadIcon, CloseIcon } from '@/icons'
import { downloadInvoiceGroupImportTemplate, importInvoiceGroups } from '@/service/api'
import { triggerBlobDownload } from '@/utils/download'

const props = defineProps({
  isOpen: {
    type: Boolean,
    default: false,
  },
})

const emit = defineEmits(['close', 'imported'])

const fileInput = ref(null)
const file = ref(null)
const isDragging = ref(false)
const isDownloading = ref(false)
const isSubmitting = ref(false)
const errorMessage = ref('')
const errorDetails = ref([])
const result = ref(null)

function close() {
  emit('close')
}

function setFile(selected) {
  errorMessage.value = ''
  errorDetails.value = []
  result.value = null
  if (!selected) {
    file.value = null
    return
  }
  if (!selected.name.toLowerCase().endsWith('.xlsx')) {
    file.value = null
    errorMessage.value = 'Only .xlsx files are supported.'
    return
  }
  file.value = selected
}

function onFileChange(event) {
  setFile(event.target.files?.[0] || null)
}

function onDrop(event) {
  isDragging.value = false
  setFile(event.dataTransfer?.files?.[0] || null)
}

async function downloadTemplate() {
  errorMessage.value = ''
  errorDetails.value = []
  isDownloading.value = true
  try {
    const { blob, filename } = await downloadInvoiceGroupImportTemplate()
    triggerBlobDownload(blob, filename)
  } catch (err) {
    errorMessage.value = err?.message || 'Failed to download template.'
  } finally {
    isDownloading.value = false
  }
}

// Backend error payload shape isn't fixed; accept strings or { row, message } objects.
function extractErrorDetails(data) {
  const raw = data?.errors ?? data?.data?.errors ?? data?.data
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (typeof item === 'string') return item
      if (!item || typeof item !== 'object') return ''
      const msg = item.message || item.error || item.reason || ''
      const row = item.row ?? item.row_number
      return row != null ? `Row ${row}: ${msg}` : msg
    })
    .filter(Boolean)
}

async function submit() {
  if (!file.value) return
  errorMessage.value = ''
  errorDetails.value = []
  result.value = null
  isSubmitting.value = true
  try {
    const res = await importInvoiceGroups(file.value)
    result.value = res?.data ?? {}
    file.value = null
    if (fileInput.value) fileInput.value.value = ''
    emit('imported', result.value)
  } catch (err) {
    errorMessage.value = err?.message || 'Failed to import invoice grouping.'
    errorDetails.value = extractErrorDetails(err?.data)
  } finally {
    isSubmitting.value = false
  }
}

watch(
  () => props.isOpen,
  (open) => {
    if (!open) return
    file.value = null
    isDragging.value = false
    errorMessage.value = ''
    errorDetails.value = []
    result.value = null
  }
)
</script>
