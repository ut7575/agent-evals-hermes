<script setup lang="ts">
import { ref } from 'vue';
import { api } from '../api';
import { usePolled } from '../composables';
import { ago } from '../format';

const { data, error, refresh } = usePolled(api.suites);
const reloading = ref(false);
const msg = ref('');
async function reload() {
  reloading.value = true;
  try {
    const r = await api.reloadCatalog();
    msg.value = `Reloaded ${r.suites} suites, ${r.configs} configs, ${r.skills} skills from disk.`;
    await refresh();
  } catch (e) {
    msg.value = (e as Error).message;
  } finally {
    reloading.value = false;
  }
}
</script>

<template>
  <div class="page">
    <div class="page-head">
      <div>
        <h1>Task suites</h1>
        <p class="muted">Suites are defined as code in <code>suites/&lt;id&gt;/</code> (suite.yaml + tasks/*.yaml + fixtures) and versioned by content hash.</p>
      </div>
      <button class="btn" :disabled="reloading" @click="reload">↻ Reload from disk</button>
    </div>
    <div v-if="msg" class="alert small" style="margin-bottom: 12px">{{ msg }}</div>
    <div v-if="error" class="alert error">{{ error }}</div>
    <div class="grid grid-2">
      <RouterLink v-for="s in data ?? []" :key="s.id" :to="`/suites/${s.id}`" class="card suite">
        <div class="row" style="justify-content: space-between">
          <h2 style="margin: 0">{{ s.name }}</h2>
          <span class="faint mono small">v{{ s.version }} · {{ s.contentHash }}</span>
        </div>
        <p class="small muted">{{ s.description }}</p>
        <div><span v-for="c in s.categories" :key="c" class="tag">{{ c }}</span></div>
        <div class="small faint" style="margin-top: 6px">{{ s.taskCount }} tasks · synced {{ ago(s.updatedAt) }}</div>
      </RouterLink>
    </div>
  </div>
</template>

<style scoped>
.suite { color: inherit; display: block; }
.suite:hover { text-decoration: none; border-color: var(--accent); }
</style>
