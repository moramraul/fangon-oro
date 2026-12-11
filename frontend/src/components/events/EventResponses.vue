<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { ApiError, request } from '../../api'
import { useAuthStore } from '../../stores/auth'
interface ResponseEntry {
  participantName: string
  points: number
  justification: string
}
const props = defineProps<{ eventIds: string[]; recipients: string[]; scores: string[] }>()
const emit = defineEmits<{ recipients: [names: string[]] }>()
const auth = useAuthStore()
const entries = ref<ResponseEntry[]>([])
const filteredEntries = computed(() =>
  entries.value.filter(
    (entry) =>
      (props.recipients.includes('*') || props.recipients.includes(entry.participantName)) &&
      (props.scores.includes('*') || props.scores.includes(String(entry.points))),
  ),
)
const pageSize = 20
const page = ref(1)
const pageSummary = ref<HTMLElement>()
const pageCount = computed(() => Math.ceil(filteredEntries.value.length / pageSize))
const pageStart = computed(() => (page.value - 1) * pageSize)
const pageEntries = computed(() =>
  filteredEntries.value.slice(pageStart.value, pageStart.value + pageSize),
)

async function changePage(nextPage: number) {
  if (nextPage < 1 || nextPage > pageCount.value) return
  page.value = nextPage
  await nextTick()
  pageSummary.value?.focus()
}

watch([() => props.eventIds, () => props.recipients, () => props.scores], () => {
  page.value = 1
})

const loading = ref(false)
const error = ref('')
// Reuse closed-event responses when changing filters, bounded to this view's lifetime.
const cache = new Map<string, ResponseEntry[]>()
let revision = 0
let controller: AbortController | undefined
async function load() {
  const current = ++revision
  controller?.abort()
  controller = new AbortController()
  const signal = controller.signal
  entries.value = []
  emit('recipients', [])
  error.value = ''
  loading.value = true
  try {
    const queue = [...props.eventIds]
    // Bound concurrent HTTP queries when selecting a whole edition.
    await Promise.all(
      Array.from({ length: Math.min(4, queue.length) }, async () => {
        while (queue.length && current === revision) {
          const id = queue.shift()!
          if (!cache.has(id)) {
            const data = await request<ResponseEntry[]>(
              `/events/${encodeURIComponent(id)}/responses`,
              { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) },
              auth.token!,
            )
            if (current !== revision) return
            cache.set(id, data)
          }
        }
      }),
    )
    if (current !== revision) return
    entries.value = props.eventIds
      .flatMap((id) => cache.get(id) ?? [])
      .sort(
        (a, b) =>
          a.participantName.localeCompare(b.participantName) ||
          b.points - a.points ||
          a.justification.localeCompare(b.justification),
      )
    emit('recipients', [...new Set(entries.value.map((entry) => entry.participantName))])
  } catch (cause) {
    if (current !== revision) return
    controller.abort()
    if (cause instanceof ApiError && cause.status === 401) auth.logout()
    error.value =
      cause instanceof ApiError && cause.status === 409
        ? 'Las respuestas estarán disponibles cuando se cierre el evento.'
        : 'No hemos podido cargar todas las respuestas. Vuelve a intentarlo.'
  } finally {
    if (current === revision) loading.value = false
  }
}
watch(() => props.eventIds, load, { immediate: true })
onUnmounted(() => {
  revision++
  controller?.abort()
  cache.clear()
})
</script>

<template>
  <section aria-label="Respuestas anónimas" :aria-busy="loading">
    <p v-if="loading" class="overview-message" role="status">Cargando respuestas…</p>
    <div v-else-if="error" class="overview-error" role="alert">
      <p>{{ error }}</p>
      <button class="overview-button" type="button" @click="load">Volver a intentar</button>
    </div>
    <template v-else>
      <p v-if="!filteredEntries.length" class="overview-message">
        No hay respuestas para los filtros seleccionados.
      </p>
      <template v-else>
        <p ref="pageSummary" class="responses-page-summary" tabindex="-1">
          Respuestas {{ pageStart + 1 }}–{{ pageStart + pageEntries.length }} de
          {{ filteredEntries.length }}
        </p>
        <ul class="event-responses">
          <li v-for="(entry, index) in pageEntries" :key="pageStart + index">
            <p>{{ entry.justification }}</p>
            <small class="response-recipient"
              >(Voto para {{ entry.participantName }} · {{ entry.points }}
              {{ entry.points === 1 ? 'punto' : 'puntos' }})</small
            >
          </li>
        </ul>
        <nav
          v-if="pageCount > 1"
          class="responses-pagination"
          aria-label="Paginación de respuestas"
        >
          <button
            class="overview-button"
            type="button"
            :disabled="page === 1"
            @click="changePage(page - 1)"
          >
            Anterior
          </button>
          <span>Página {{ page }} de {{ pageCount }}</span>
          <button
            class="overview-button"
            type="button"
            :disabled="page === pageCount"
            @click="changePage(page + 1)"
          >
            Siguiente
          </button>
        </nav>
      </template>
    </template>
  </section>
</template>

<style scoped>
.event-responses {
  margin: 0;
  padding: 0;
  list-style: none;
}
.event-responses li {
  min-width: 0;
  padding: 16px 0;
  border-bottom: 1px solid #d9b66525;
  overflow-wrap: anywhere;
}
.event-responses li:last-child {
  border-bottom: 0;
}
.event-responses p {
  margin: 0;
  white-space: pre-wrap;
  font-size: 16px;
  line-height: 1.7;
}
.responses-page-summary {
  margin: 12px 0 0;
  color: var(--muted);
  font-size: 13px;
}
.responses-pagination {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
  font-size: 13px;
}
.responses-pagination button:disabled {
  opacity: 0.5;
  cursor: default;
}
.response-recipient {
  display: block;
  margin-top: 6px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.5;
}
</style>
