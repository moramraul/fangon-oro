<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { EditionSummary } from '../../api'
import type { Comment, EventRow } from './stats'
const props = defineProps<{ rows: EventRow[]; comments: Comment[]; editions: EditionSummary[] }>()
const eventId = ref('')
const score = ref<number | ''>('')
const all = ref(false)
const index = ref(0)
let touch: Touch | undefined
const events = computed(() =>
  props.rows
    .slice()
    .reverse()
    .filter((e) => props.comments.some((c) => c.eventId === e.id))
    .map((e) => ({
      id: e.id,
      title: [e.name, props.editions.find((d) => d.id === e.editionId)?.number]
        .filter(Boolean)
        .join(' · '),
    })),
)
const filtered = computed(() =>
  events.value
    .filter((e) => !eventId.value || eventId.value === e.id)
    .flatMap((e) =>
      props.comments
        .filter((c) => c.eventId === e.id && (!score.value || score.value === c.points))
        .map((c) => ({ ...c, title: e.title })),
    ),
)
const multiple = computed(() => filtered.value.length > 1)
const carousel = computed(() => multiple.value && !all.value)
const visible = computed(() =>
  all.value ? filtered.value : filtered.value.slice(index.value, index.value + 1),
)
watch(filtered, () => {
  index.value = 0
  all.value = false
})
function move(dir: number) {
  if (carousel.value)
    index.value = (index.value + dir + filtered.value.length) % filtered.value.length
}
function swipe(event: TouchEvent) {
  const start = touch
  touch = undefined
  const end = event.changedTouches[0]
  if (!start || !end) return
  const dx = end.clientX - start.clientX
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(end.clientY - start.clientY))
    move(dx < 0 ? 1 : -1)
}
</script>
<template>
  <section>
    <nav>
      <h2>Lo que dicen de ti</h2>
      <select v-model="eventId" aria-label="Evento">
        <option value="">Todos los eventos</option>
        <option v-for="e in events" :key="e.id" :value="e.id">{{ e.title }}</option>
      </select>
      <select v-model="score" aria-label="Puntuación">
        <option value="">Todas las puntuaciones</option>
        <option v-for="n in [5, 3, 1]" :key="n" :value="n">+{{ n }} pts</option>
      </select>
    </nav>
    <p v-if="!filtered.length">Sin respuestas para esta selección.</p>
    <template v-else>
      <div
        class="quotes"
        :class="{ carousel }"
        @keydown.left.prevent="move(-1)"
        @keydown.right.prevent="move(1)"
      >
        <button
          v-if="carousel"
          class="quote-arrow"
          type="button"
          aria-label="Respuesta anterior"
          @click="move(-1)"
        >
          ‹
        </button>
        <div
          class="quote-list"
          aria-live="polite"
          @touchstart.passive="touch = $event.touches.length === 1 ? $event.touches[0] : undefined"
          @touchend.passive="swipe"
          @touchcancel="touch = undefined"
        >
          <article v-for="(c, i) in visible" :key="index + i">
            <header>
              <span>{{ c.title }}</span
              ><strong>+{{ c.points }} pts</strong>
            </header>
            <blockquote>“{{ c.justification }}”</blockquote>
            <footer>
              Voto anónimo <span v-if="carousel">{{ index + 1 }} de {{ filtered.length }}</span>
            </footer>
          </article>
        </div>
        <button
          v-if="carousel"
          class="quote-arrow"
          type="button"
          aria-label="Respuesta siguiente"
          @click="move(1)"
        >
          ›
        </button>
      </div>
      <button v-if="multiple" class="quote-toggle" type="button" @click="all = !all">
        {{ all ? 'Ver carrusel' : 'Ver todas (' + filtered.length + ')' }}
      </button>
    </template>
  </section>
</template>
