<script setup lang="ts">
import { ref, computed } from 'vue'
import { place, type EventRow } from './stats'
const props = defineProps<{ rows: EventRow[] }>()
const modes = { points: 'Puntos', accumulated: 'Acumulado', rank: 'Posición' }
const mode = ref<keyof typeof modes>('points')
const points = computed(() => {
  const values = props.rows.map((r) => r[mode.value])
  const max = Math.max(1, ...values.map((v) => v ?? 0))
  return values.map((value, i) => ({
    value,
    x: i * 110 + 55,
    y:
      value === null
        ? 155
        : 25 + 130 * (mode.value === 'rank' ? (value - 1) / Math.max(1, max - 1) : 1 - value / max),
  }))
})
</script>
<template>
  <section>
    <nav>
      <h2>Evolución del rendimiento</h2>
      <div>
        <button
          v-for="(label, key) in modes"
          :key="key"
          :aria-pressed="mode === key"
          @click="mode = key"
        >
          {{ label }}
        </button>
      </div>
    </nav>
    <div class="history">
      <svg
        role="img"
        :aria-label="modes[mode]"
        :viewBox="'0 0 ' + rows.length * 110 + ' 205'"
        :style="{ minWidth: rows.length * 110 + 'px', maxHeight: '280px' }"
        width="100%"
      >
        <path
          v-for="y in [25, 57, 90, 122, 155]"
          :key="y"
          :d="'M0 ' + y + 'h' + rows.length * 110"
          stroke="#ffffff24"
        />
        <g v-for="(p, i) in points" :key="i" text-anchor="middle" fill="#fff5da" font-size="12">
          <title>{{ rows[i]!.name }} · {{ p.value ?? '—' }}</title>
          <line
            v-if="i && p.value !== null && points[i - 1]!.value !== null"
            :x1="points[i - 1]!.x"
            :y1="points[i - 1]!.y"
            :x2="p.x"
            :y2="p.y"
            stroke="#ffd674"
            stroke-width="3"
          />
          <circle
            v-if="p.value !== null"
            :cx="p.x"
            :cy="p.y"
            r="5"
            stroke="#ffd674"
            fill="#ffd674"
          />
          <text :x="p.x" :y="p.y - 11">{{ mode === 'rank' ? place(p.value) : p.value }}</text>
          <text :x="p.x" y="179">
            {{ rows[i]!.name.length > 14 ? rows[i]!.name.slice(0, 13) + '…' : rows[i]!.name }}
          </text>
        </g>
      </svg>
    </div>
  </section>
</template>
