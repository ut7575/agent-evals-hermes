import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue';

/**
 * Loads data and keeps polling while `shouldPoll` says so (e.g. while an experiment runs).
 * Polling pauses when the tab is hidden.
 */
export function usePolled<T>(load: () => Promise<T>, opts: { intervalMs?: number; shouldPoll?: (d: T) => boolean } = {}) {
  const data = ref<T | null>(null) as Ref<T | null>;
  const error = ref<string | null>(null);
  const loading = ref(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  async function refresh() {
    clearTimeout(timer);
    try {
      data.value = await load();
      error.value = null;
    } catch (e) {
      error.value = (e as Error).message;
    } finally {
      loading.value = false;
    }
    if (!stopped && data.value !== null && opts.shouldPoll?.(data.value)) {
      timer = setTimeout(() => (document.hidden ? schedule() : void refresh()), opts.intervalMs ?? 2500);
    }
  }
  const schedule = () => {
    timer = setTimeout(() => (document.hidden ? schedule() : void refresh()), opts.intervalMs ?? 2500);
  };

  onMounted(refresh);
  onBeforeUnmount(() => {
    stopped = true;
    clearTimeout(timer);
  });
  return { data, error, loading, refresh };
}
