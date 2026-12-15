<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { request, ApiError } from '../api'
import { useAuthStore } from '../stores/auth'
import { type Profile, place } from '../components/player/stats'
import PlayerSummary from '../components/player/PlayerSummary.vue'
import PlayerChart from '../components/player/PlayerChart.vue'
import PlayerComments from '../components/player/PlayerComments.vue'
import '../styles/player.css'
const props = defineProps<{ hash: string }>()
const auth = useAuthStore()
const data = ref<Profile>()
// Older API responses include absences with null points. A zero is a valid result.
const playedEvents = computed(
  () => data.value?.history?.filter((row) => Number.isFinite(row.points)) ?? [],
)
const error = ref(false)
const retry = ref(0)
const scope = computed(
  () => new URLSearchParams(props.hash.split('?')[1]).get('edition') || data.value?.editionId || '',
)
const edition = (id: string) => data.value?.editions.find((e) => e.id === id)
const index = computed(
  () => data.value?.players?.findIndex((p) => p.id === data.value?.player.id) ?? 0,
)
function step(delta: number) {
  const list = data.value!.players
  return (
    '#/stats/users/' +
    list[(index.value + delta + list.length) % list.length]!.id +
    (scope.value ? '?edition=' + scope.value : '')
  )
}
const date = new Intl.DateTimeFormat('es-ES', {
  day: 'numeric',
  month: 'short',
  year: '2-digit',
  timeZone: 'Europe/Madrid',
})
watch(
  [() => props.hash, retry],
  async ([hash], _, cleanup) => {
    let current = true
    cleanup(() => {
      current = false
    })
    data.value = undefined
    error.value = false
    if (!auth.token) return
    try {
      const response = await request<Profile>(hash.slice(1), {}, auth.token)
      if (current) data.value = response
    } catch (e) {
      if (!current) return
      if (e instanceof ApiError && e.status === 401) auth.logout()
      else error.value = true
    }
  },
  { immediate: true },
)
</script>
<template>
  <main class="player">
    <p v-if="error" role="alert">
      No se pudo cargar la ficha. <button @click="retry++">Reintentar</button>
    </p>
    <p v-else-if="!data" role="status">Cargando ficha…</p>
    <p v-else-if="data.locked">
      Estadísticas no disponibles para esta selección. <button @click="retry++">Actualizar</button>
    </p>
    <template v-else>
      <PlayerSummary :data="data" :year="edition(scope)?.number" />
      <nav v-if="data.players.length > 1">
        <a :href="step(-1)">‹ Anterior</a><small>{{ index + 1 }} de {{ data.players.length }}</small
        ><a :href="step(1)">Siguiente ›</a>
      </nav>
      <p v-if="!data.summary.events">Sin participaciones en esta selección.</p>
      <template v-else>
        <div class="extremes">
          <section v-for="(row, i) in [data.best, data.worst]" :key="i">
            <h2>{{ i ? '↘ Peor' : '🏆 Mejor' }} evento</h2>
            <a v-if="row" :href="'#/rankings/events/' + row.id">
              <img v-if="row.image" :src="row.image" alt="" />
              <strong>{{ row.name }}</strong
              ><span
                ><b>{{ row.points }} pts</b>{{ place(row.position) }} puesto</span
              ></a
            >
          </section>
        </div>
        <PlayerChart v-if="playedEvents.length" :rows="playedEvents" />
        <section>
          <h2>Histórico de eventos</h2>
          <div class="history">
            <table>
              <thead>
                <tr>
                  <th>Evento</th>
                  <th v-if="scope === 'global'">Edición</th>
                  <th>Fecha</th>
                  <th>Pts.</th>
                  <th>Pos.</th>
                  <th>Acum.</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in playedEvents" :key="row.id">
                  <td>
                    <a :href="'#/rankings/events/' + row.id">{{ row.name }}</a>
                  </td>
                  <td v-if="scope === 'global'">{{ edition(row.editionId)?.number }}</td>
                  <td>{{ date.format(new Date(row.date)) }}</td>
                  <td>{{ row.points }}</td>
                  <td>
                    <span :data-place="row.position">{{ place(row.position) }}</span>
                  </td>
                  <td>{{ row.accumulated }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
        <PlayerComments
          :rows="playedEvents"
          :comments="data.comments"
          :editions="scope === 'global' ? data.editions : []"
        /> </template
    ></template>
  </main>
</template>
