<script setup lang="ts">
import { computed, ref } from 'vue'
import { labels, format, place, type Profile } from './stats'
const props = defineProps<{ data: Profile; year?: number }>()
const keys = ['points', 'events', 'average', 'wins', 'record', 'podiums'] as const
const attempt = ref(0)
const cards = computed(() =>
  [...new Set([props.year, ...props.data.editions.map((e) => e.number), 2026])].filter(Boolean),
)
</script>
<template>
  <section class="player-hero">
    <div>
      <img
        v-if="cards[attempt]"
        :src="'./images/rankings/' + cards[attempt] + '/' + data.player.id + '.png'"
        :alt="'Cromo de ' + data.player.name"
        @error="attempt++"
      />
      <h1>{{ data.player.name }}</h1>
      <strong>{{
        data.summary.rank
          ? place(data.summary.rank) + ' en la clasificación general'
          : 'Sin clasificar'
      }}</strong>
    </div>
    <div class="metrics">
      <div v-for="key in keys" :key="key">
        <b>{{ format(data.summary[key]) }}</b
        >{{ labels[key] }}
      </div>
    </div>
  </section>
  <section>
    <h2>Rendimiento individual</h2>
    <div class="comparison">
      <div v-for="m in data.comparisons" :key="m.key">
        {{ labels[m.key] }}
        <b
          >{{ format(m.value, m.key) }} <small>{{ place(m.rank) }}</small></b
        >
        <div class="meter">
          <div :style="{ width: (m.max ? (100 * m.value) / m.max : 0) + '%' }"></div>
          <i
            v-if="m.mean !== null"
            :style="{ left: (m.max ? (100 * m.mean) / m.max : 0) + '%' }"
          ></i>
        </div>
        <small>Media del resto · {{ format(m.mean, m.key) }}</small>
      </div>
    </div>
  </section>
</template>
