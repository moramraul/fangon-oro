<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import { ApiError, request, type EditionSummary, type Gala } from '../../api'
import { useAuthStore } from '../../stores/auth'
import { refreshWinners } from '../../composables/useWinners'
const auth = useAuthStore()
const editions = ref<EditionSummary[]>([])
const loading = ref(true)
const saving = ref(false)
const reviewing = ref(false)
const confirmation = ref<HTMLDialogElement>()
const gala = ref<Gala | null>(null)
const galaError = ref('')
let galaTimer: ReturnType<typeof setTimeout> | undefined
let galaRequest: AbortController | undefined
let disposed = false
const error = ref('')
const success = ref('')
const leaders = ref<string[]>([])
const totalPoints = ref(0)
const active = computed(() => editions.value.find((edition) => edition.status === 'open'))
const dates = new Intl.DateTimeFormat('es-ES', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Madrid',
})
async function load() {
  loading.value = true
  reviewing.value = false
  error.value = ''
  try {
    editions.value = await request<EditionSummary[]>('/editions', {}, auth.token ?? undefined)
    void loadGala()
  } catch (cause) {
    handleError(cause)
  } finally {
    loading.value = false
  }
}
async function loadGala() {
  clearTimeout(galaTimer)
  galaRequest?.abort()
  const edition = editions.value.find((item) => item.status === 'closed')
  if (!edition || !auth.token || disposed) return
  const controller = new AbortController()
  galaRequest = controller
  try {
    const status = await request<Gala>(
      `/editions/${edition.id}/gala`,
      {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
      },
      auth.token,
    )
    if (controller.signal.aborted) return
    gala.value = status
    galaError.value = ''
    if (status.nextRevealAt) {
      const remaining = Date.parse(status.nextRevealAt) - Date.parse(status.serverNow)
      galaTimer = setTimeout(loadGala, Math.max(1000, Math.min(15000, remaining)))
    }
  } catch {
    if (controller.signal.aborted) return
    galaError.value = 'No se ha podido actualizar el estado de la gala.'
    galaTimer = setTimeout(loadGala, 15000)
  }
}

function handleError(cause: unknown) {
  if (cause instanceof ApiError && cause.status === 401) auth.logout()
  else
    error.value =
      cause instanceof ApiError && cause.status === 409
        ? 'La edición todavía no ha comenzado. Actualiza para comprobar su estado.'
        : cause instanceof Error
          ? cause.message
          : 'No hemos podido gestionar la edición.'
}
async function review() {
  if (!active.value || saving.value) return
  saving.value = true
  error.value = ''
  success.value = ''
  try {
    const overview = await request<{
      edition: EditionSummary
      standings: { name: string; rank: number; points: number }[]
    }>('/overview', {}, auth.token ?? undefined)
    if (overview.edition.id !== active.value.id) {
      await load()
      return
    }
    leaders.value = overview.standings
      .filter((entry) => entry.rank === 1)
      .map((entry) => entry.name)
    totalPoints.value = overview.standings.reduce((total, entry) => total + entry.points, 0)
    reviewing.value = true
    await nextTick()
    confirmation.value?.showModal()
  } catch (cause) {
    handleError(cause)
  } finally {
    saving.value = false
  }
}
async function close() {
  if (!active.value || saving.value || !reviewing.value) return
  saving.value = true
  error.value = ''
  try {
    const result = await request<{ closed: EditionSummary; opened: EditionSummary | null }>(
      `/editions/${active.value.id}/close`,
      { method: 'POST' },
      auth.token ?? undefined,
    )
    reviewing.value = false
    await refreshWinners(auth.token)
    success.value = `${result.closed.name} cerrada. La gala está en marcha.`
    if (result.opened) {
      success.value += ` ${result.opened.name} admite eventos desde ${dates.format(new Date(result.opened.opensAt))}.`
    }
    await load()
  } catch (cause) {
    handleError(cause)
  } finally {
    saving.value = false
  }
}
onMounted(() => void load())
onUnmounted(() => {
  disposed = true
  clearTimeout(galaTimer)
  galaRequest?.abort()
})
</script>
<template>
  <section
    class="editions-admin"
    aria-labelledby="editions-admin-title"
    :aria-busy="loading || saving"
  >
    <h2 id="editions-admin-title">Gestionar ediciones</h2>
    <p v-if="loading" role="status">Cargando ediciones…</p>
    <template v-else-if="active">
      <h3>{{ active.name }}</h3>
      <a href="#/winners">Vista previa de premios</a>
      <p>Apertura: {{ dates.format(new Date(active.opensAt)) }}</p>
      <p>
        Fin orientativo: {{ dates.format(new Date(active.expectedEndsAt)) }}. El cierre es manual.
      </p>
      <dialog
        v-if="reviewing"
        ref="confirmation"
        class="edition-close-review"
        aria-labelledby="edition-confirm-title"
        @cancel.prevent="!saving && (reviewing = false)"
      >
        <h3 id="edition-confirm-title">Confirmar el cierre de {{ active.name }}</h3>
        <p>
          Clasificación actual: {{ totalPoints }} puntos.
          {{
            leaders.length && totalPoints
              ? `En cabeza: ${leaders.join(', ')}.`
              : 'Todavía no hay ganador.'
          }}
        </p>
        <p>
          La temporada se cerrará definitivamente y se bloquearán sus votaciones oficiales. La gala
          empezará de inmediato con la clasificación congelada. Con 25 participantes, se revelarán
          cinco tandas de cinco en dos horas con el intervalo habitual de 30 minutos.
        </p>
        <p v-if="error" role="alert">{{ error }}</p>
        <button type="button" :disabled="saving" @click="close">
          {{ saving ? 'Cerrando…' : 'Confirmar cierre e iniciar gala' }}
        </button>
        <button type="button" autofocus :disabled="saving" @click="reviewing = false">
          Cancelar
        </button>
      </dialog>
      <button type="button" :disabled="saving || reviewing" @click="review">
        Cerrar temporada
      </button>
    </template>
    <div v-if="error && !reviewing" role="alert">
      <p>{{ error }}</p>
      <button type="button" :disabled="saving" @click="load">Actualizar</button>
    </div>
    <p v-if="success" role="status">{{ success }}</p>
    <p v-if="galaError" role="status">{{ galaError }}</p>
    <div v-if="gala" aria-live="polite">
      <h3>Gala · {{ gala.edition.name }}</h3>
      <p>
        {{ gala.status === 'COMPLETE' ? 'Clasificación completa' : 'Revelación en curso' }}.
        {{ gala.currentBatch }} de {{ gala.totalBatches }} tandas completadas.
      </p>
      <p v-if="gala.nextRevealAt">
        Próxima revelación a las {{ dates.format(new Date(gala.nextRevealAt)) }}.
      </p>
    </div>
    <ul v-if="editions.some((edition) => edition.status === 'closed')">
      <li v-for="edition in editions.filter((item) => item.status === 'closed')" :key="edition.id">
        {{ edition.name }} · Cerrada el
        {{ edition.closedAt ? dates.format(new Date(edition.closedAt)) : '—' }}
        <a :href="`#/rankings/editions/${edition.id}`">Clasificación completa</a>
      </li>
    </ul>
  </section>
</template>
<style scoped>
.editions-admin {
  margin: 24px 0;
  padding: 20px;
  border: 1px solid #96702f;
  border-radius: 12px;
  background: #17140f;
}
h2,
h3 {
  color: var(--gold);
}
p,
li {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
button {
  min-height: 44px;
  margin: 8px 8px 0 0;
  padding: 10px 14px;
  border: 1px solid var(--gold);
  border-radius: 8px;
  background: transparent;
  color: var(--gold);
  font: inherit;
  cursor: pointer;
}
button:disabled {
  opacity: 0.5;
  cursor: default;
}
button:focus-visible {
  outline: 2px solid var(--gold);
  outline-offset: 3px;
}
a {
  color: var(--gold);
}
.edition-close-review::backdrop {
  background: #000a;
}
.edition-close-review {
  max-width: min(460px, calc(100vw - 32px));
  background: #17140f;
  color: var(--muted);
  padding: 20px;
  border: 1px solid #96702f;
  border-radius: 8px;
}
</style>
