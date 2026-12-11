<script setup lang="ts">
import { ref } from 'vue'
import type { GalaEntry } from '../../api'

defineProps<{ entry: GalaEntry; editionNumber: number }>()
const loaded = ref(false)
const failed = ref(false)
</script>

<template>
  <img
    class="gala-card-image"
    :class="{ 'is-loaded': loaded }"
    :src="failed ? './favicon.png' : `./images/rankings/${editionNumber}/${entry.id}.png`"
    :alt="
      failed
        ? `Cromo no disponible · ${entry.name} · ${entry.position}.º`
        : `${entry.position}.º · ${entry.name} · ${entry.points} puntos`
    "
    loading="lazy"
    @load="loaded = true"
    @error="failed = true"
  />
</template>
