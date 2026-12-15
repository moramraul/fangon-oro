<script setup lang="ts">
import ParticipantQuotes from './ParticipantQuotes.vue'
defineProps<{ showQuotes: boolean }>()
</script>
<template>
  <footer>
    <ParticipantQuotes v-if="showQuotes" />
    <span aria-hidden="true">✦</span> QUE GANE EL MÁS GUARRO.
  </footer>
</template>

<style scoped src="../../styles/app-footer.css"></style>
