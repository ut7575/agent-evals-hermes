<script setup lang="ts">
defineProps<{ x: number; y: number; visible: boolean }>();
</script>

<template>
  <Teleport to="body">
    <div v-if="visible" class="tooltip" :style="{ left: `${x + 14}px`, top: `${y + 14}px` }" role="tooltip">
      <slot />
    </div>
  </Teleport>
</template>
