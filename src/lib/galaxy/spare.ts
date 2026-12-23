/**
 * The renderer's worker, started ahead of the interface that will use it: its
 * script is most of the download, so the page asks for both at the same time
 * instead of one after the other.
 */
let spare: Worker | null = null;

/** The engine can run off the main thread here (and nobody asked it not to). */
export const canUseWorker = () =>
  typeof Worker !== 'undefined' &&
  'transferControlToOffscreen' in HTMLCanvasElement.prototype &&
  new URLSearchParams(location.search).get('thread') !== 'main';

const start = () => new Worker(new URL('./engine/worker.ts', import.meta.url), { type: 'module' });

export function warmWorker() {
  if (spare || !canUseWorker()) return;
  const worker = start();
  spare = worker;
  // It failed with nobody listening yet: let the hero start one of its own.
  worker.addEventListener('error', () => {
    if (spare === worker) spare = null;
  });
}

/** The spare worker if there is one, or a new one. */
export function takeWorker(): Worker {
  const worker = spare ?? start();
  spare = null;
  return worker;
}
