<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte';
  import Icon from '#lib/components/Icon.svelte';
  import { startGalaxy, type GalaxyHost } from '../host';
  import {
    DEFAULT_SETTINGS,
    type CatalogEntry,
    type FromEngine,
    type HudInfo,
    type Instrument as InstrumentData,
    type Mode,
    type PlanetLabel,
    type PlanetSummary,
    type Settings,
    type SystemSummary,
    type ToEngine,
    type TouchFlight as TouchInput,
  } from '../engine/protocol';
  import Hud from './Hud.svelte';
  import ControlBar from './ControlBar.svelte';
  import PlanetTags from './PlanetTags.svelte';
  import StarMap from './StarMap.svelte';
  import TouchFlight from './TouchFlight.svelte';
  import TunePanel from './TunePanel.svelte';

  let root = $state<HTMLDivElement>();
  let canvas = $state<HTMLCanvasElement>();
  let host: GalaxyHost | null = null;
  let disposed = false;
  // Whether the hero is on screen (the IntersectionObserver keeps it current).
  let intersecting = true;
  // Bumped to mount a brand-new canvas element for a WebGL2 restart.
  let canvasKey = $state(0);
  let restarted = false;
  // Start-up retries (failed or stale chunk fetches, in a worker or in-page).
  let startAttempts = 0;
  let cancelRestart: (() => void) | null = null;
  let lastRenderer: 'auto' | 'webgl' = 'auto';
  let shown = $state(false);
  // Start-up progress from the engine; null while its chunk still downloads.
  let progress = $state<{ value: number; label: string } | null>(null);
  // What the bar shows: real progress plus a slow creep toward the end of the
  // current stage, so long driver compiles do not look frozen.
  let shownProgress = $state(0);
  const stageCeiling = $derived(
    !progress ? 0.28 : progress.value < 0.3 ? 0.3 : progress.value < 0.95 ? 0.92 : 1,
  );
  $effect(() => {
    if (shown) return;
    const timer = setInterval(() => {
      const floor = progress?.value ?? 0;
      shownProgress = Math.max(floor, shownProgress + (stageCeiling - shownProgress) * 0.035);
    }, 120);
    return () => clearInterval(timer);
  });
  let failed = $state(false);
  let hud = $state<HudInfo | null>(null);
  let cursor = $state('grab');
  let backendName = $state('');
  let mode = $state<Mode>('galaxy');
  let travelling = $state(false);
  let travelLabel = $state('');
  let system = $state<SystemSummary | null>(null);
  let planet = $state<PlanetSummary | null>(null);
  let instrument = $state<InstrumentData | null>(null);
  let expanded = $state(false);
  let playing = $state(!matchMedia('(prefers-reduced-motion: reduce)').matches);
  let tuneOpen = $state(false);
  let settings = $state<Settings>({ ...DEFAULT_SETTINGS });
  let mapOpen = $state(false);
  let catalog = $state<CatalogEntry[] | null>(null);
  // Names of the planets in view, where the engine wants them.
  let labels = $state.raw<PlanetLabel[]>([]);
  // The flight keys, shown on the first landing until one of them is used.
  let keysShown = $state(false);
  let keysLearned = false;
  $effect(() => {
    if (mode !== 'planet' || travelling || touch || keysLearned) return;
    keysLearned = true;
    keysShown = true;
  });
  const touchQuery = matchMedia('(hover: none) and (pointer: coarse)');
  let touch = $state(touchQuery.matches);
  // The visitor is working the scene (pointer or focus inside it): drags and
  // wheel steer the camera instead of scrolling the page.
  let engaged = $state(false);

  function send(message: ToEngine) {
    host?.send(message);
  }

  function onMessage(message: FromEngine) {
    switch (message.type) {
      case 'firstFrame':
        shown = true;
        progress = { value: 1, label: 'Ready' };
        break;
      case 'progress':
        // Never step backwards (a restart reports from the beginning again).
        if (!progress || message.value >= progress.value) progress = message;
        break;
      case 'ready':
        backendName = message.backend;
        // A backend that came up (e.g. WebGL2 after a WebGPU failure)
        // supersedes any error reported on the way.
        failed = false;
        break;
      case 'error':
        if (message.retry === 'webgl' && !restarted) {
          console.warn('[galaxy] WebGPU failed, restarting on WebGL2:', message.message);
          void restartOnWebgl();
        } else if (message.retry === 'restart' && startAttempts < 3) {
          console.warn('[galaxy] Renderer did not start, retrying:', message.message);
          scheduleRestart();
        } else {
          console.error('[galaxy]', message.message);
          failed = true;
        }
        break;
      case 'catalog':
        catalog = message.systems;
        break;
      case 'labels':
        labels = message.labels;
        break;
      case 'hud':
        hud = message.hud;
        break;
      case 'cursor':
        cursor = message.cursor;
        break;
      case 'instrument':
        instrument = message.instrument;
        break;
      case 'fps':
        (window as unknown as { galaxyFps?: object }).galaxyFps = message;
        break;
      case 'state':
        if (message.mode !== mode || message.travelling) {
          tuneOpen = false;
          mapOpen = false;
        }
        mode = message.mode;
        travelling = message.travelling;
        travelLabel = message.label;
        system = message.system;
        planet = message.planet;
        if (mode !== 'planet') instrument = null;
        break;
    }
  }

  function pointer(phase: 'down' | 'move' | 'up' | 'cancel' | 'leave') {
    return (event: PointerEvent) => {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      if (phase === 'down') {
        engaged = true;
        canvas.setPointerCapture?.(event.pointerId);
      }
      send({
        type: 'pointer',
        phase,
        id: event.pointerId,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        button: event.button,
        pointerType: event.pointerType,
      });
    };
  }

  function onWheel(event: WheelEvent) {
    // The hero sits in a scrolling page: zoom only once the visitor engaged
    // with the scene (or when it fills the screen), otherwise let the page scroll.
    if (!engaged && !expanded && mode === 'galaxy') return;
    event.preventDefault();
    send({ type: 'wheel', x: event.offsetX, y: event.offsetY, delta: event.deltaY });
  }

  const FLIGHT_KEYS = new Set([
    'KeyW',
    'KeyA',
    'KeyS',
    'KeyD',
    'KeyQ',
    'KeyE',
    'KeyC',
    'KeyF',
    'KeyT',
    'Space',
    'ShiftLeft',
    'ShiftRight',
    'ControlLeft',
    'ArrowUp',
    'ArrowDown',
    'ArrowLeft',
    'ArrowRight',
  ]);

  // Flight keys the engine currently holds down.
  const held = new Set<string>();

  function release(code: string) {
    held.delete(code);
    send({ type: 'key', phase: 'up', code, shift: false });
  }

  function onKey(event: KeyboardEvent, phase: 'down' | 'up') {
    // Releases always go through: a key held while the visitor clicks away
    // from the scene must not stay pressed in the engine.
    if (phase === 'up') {
      if (held.has(event.code)) release(event.code);
      return;
    }
    if (event.code === 'Escape' && tuneOpen) {
      closeTune();
      return;
    }
    if (event.code === 'Escape' && mapOpen) {
      closeMap();
      return;
    }
    if (!engaged && !expanded) return;
    if (event.repeat && phase === 'down') return;
    const target = event.target as HTMLElement | null;
    // Text fields keep every key; a focused button or link keeps Space, its
    // activation key (WASD and the rest still fly).
    if (
      target?.closest('input, select, textarea, [contenteditable]:not([contenteditable="false"])')
    ) {
      return;
    }
    if (event.code === 'Space' && target?.closest('button, a[href], summary, [role="button"]'))
      return;
    // Under way, the obvious keys speed things up.
    if (travelling && (event.code === 'Space' || event.code === 'Enter')) {
      event.preventDefault();
      hurry();
      return;
    }
    const flying = mode === 'planet' && FLIGHT_KEYS.has(event.code);
    if (!flying && event.code !== 'Escape') return;
    if (flying) event.preventDefault();
    if (event.code === 'Escape' && expanded && mode === 'galaxy') {
      expanded = false;
      return;
    }
    if (flying) {
      held.add(event.code);
      keysShown = false;
    }
    send({ type: 'key', phase, code: event.code, shift: event.shiftKey });
  }

  /** Switching windows or tabs swallows keyups: let go of everything. */
  function releaseAll() {
    // Deleting the current entry while iterating a Set is safe.
    for (const code of held) release(code);
  }

  // Keyboard users engage the scene by moving focus into it (the Systems and
  // Planets lists, the dock) and disengage by tabbing out of it.
  function onFocusIn() {
    engaged = true;
  }

  function onFocusOut(event: FocusEvent) {
    const next = event.relatedTarget as Node | null;
    if (root && next && !root.contains(next)) engaged = false;
  }

  function onDocumentPointer(event: PointerEvent) {
    if (root && !root.contains(event.target as Node)) engaged = false;
  }

  /** Close the Tune dialog and hand focus back to its dock button. */
  function closeTune() {
    tuneOpen = false;
    root?.querySelector<HTMLElement>('button[aria-label="Galaxy settings"]')?.focus();
  }

  function toggleMap() {
    tuneOpen = false;
    mapOpen = !mapOpen;
    if (mapOpen && !catalog) send({ type: 'catalog' });
  }

  /** Close the star map and hand focus back to its dock button. */
  function closeMap() {
    mapOpen = false;
    root?.querySelector<HTMLElement>('button[aria-label="Star map"]')?.focus();
  }

  function go(target: 'galaxy' | 'system' | 'planet', index = 0) {
    mapOpen = false;
    send({ type: 'goto', target, index });
  }

  const hurry = () => send({ type: 'command', action: 'hurry' });

  /** Fill the window with the scene, or hand the page back. */
  function toggleExpanded() {
    expanded = !expanded;
    if (expanded) window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function updateSettings(patch: Partial<Settings>) {
    settings = { ...settings, ...patch };
    send({ type: 'settings', settings: patch });
  }

  /**
   * Messages sent before the host existed (pause, Tune, resizes while
   * the engine chunk was still loading) were dropped: bring it up to date.
   */
  /** The canvas is a little taller than the hero (see --frame-shift). */
  function frameBox() {
    return (canvas ?? root)!.getBoundingClientRect();
  }

  function syncHost() {
    if (!host || !root) return;
    const box = frameBox();
    host.send({ type: 'resize', width: box.width, height: box.height, dpr: devicePixelRatio || 1 });
    host.send({ type: 'visibility', visible: intersecting && !document.hidden });
    host.send({ type: 'playing', playing });
    host.send({ type: 'settings', settings: { ...settings } });
    if (mapOpen && !catalog) host.send({ type: 'catalog' });
  }

  function launch(renderer: 'auto' | 'webgl') {
    if (!canvas || !root) return;
    lastRenderer = renderer;
    const rect = frameBox();
    canvas.addEventListener('wheel', onWheel, { passive: false });
    startGalaxy({
      canvas,
      width: rect.width,
      height: rect.height,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      renderer,
      onMessage,
    })
      .then((h) => {
        if (disposed) {
          h.dispose();
          return;
        }
        host = h;
        syncHost();
      })
      .catch((error) => {
        if (disposed) return;
        // In-page, the engine chunk itself failed to load (often a transient
        // network error): retry like a worker that never started.
        if (startAttempts < 3) {
          console.warn('[galaxy] Renderer did not start, retrying:', error);
          scheduleRestart();
        } else {
          console.error(error);
          failed = true;
        }
      });
  }

  /**
   * WebGPU failed after it had claimed the canvas, and a canvas never changes
   * context type: start over with WebGL2 on a new canvas element.
   */
  async function restartOnWebgl() {
    restarted = true;
    await remount('webgl');
  }

  /** Drop the host and its (transferred) canvas, then start on a new one. */
  async function remount(renderer: 'auto' | 'webgl') {
    failed = false;
    host?.dispose();
    host = null;
    canvas?.removeEventListener('wheel', onWheel);
    canvasKey += 1;
    await tick();
    if (!disposed) launch(renderer);
  }

  /** Retry a renderer that never started: after a pause, or once back online. */
  function scheduleRestart() {
    startAttempts += 1;
    host?.dispose();
    host = null;
    cancelRestart?.();
    const cancel = () => {
      window.removeEventListener('online', retry);
      clearTimeout(timer);
      cancelRestart = null;
    };
    const retry = () => {
      cancel();
      if (!disposed) void remount(lastRenderer);
    };
    const timer = setTimeout(retry, 1500 * 2 ** startAttempts);
    window.addEventListener('online', retry);
    cancelRestart = cancel;
  }

  onMount(() => {
    if (!canvas || !root) return;
    launch('auto');
    // The hero's box drives the canvas's, which is what the engine renders.
    const resize = new ResizeObserver(() => {
      const box = frameBox();
      send({
        type: 'resize',
        width: box.width,
        height: box.height,
        dpr: window.devicePixelRatio || 1,
      });
    });
    resize.observe(root);
    const updateVisibility = () =>
      send({ type: 'visibility', visible: intersecting && !document.hidden });
    const visibility = new IntersectionObserver(([entry]) => {
      intersecting = entry.isIntersecting;
      updateVisibility();
    });
    visibility.observe(root);
    document.addEventListener('visibilitychange', updateVisibility);
    document.addEventListener('pointerdown', onDocumentPointer, true);
    const syncTouch = () => (touch = touchQuery.matches);
    touchQuery.addEventListener('change', syncTouch);
    // Test hook for automated visual checks; removed again on unmount so it
    // cannot keep a disposed host (and its engine) reachable.
    const hookHost = window as unknown as { galaxyHook?: object };
    const hook = {
      send,
      state: () => ({ mode, travelling, system, planet, instrument }),
    };
    hookHost.galaxyHook = hook;
    return () => {
      disposed = true;
      cancelRestart?.();
      resize.disconnect();
      visibility.disconnect();
      document.removeEventListener('visibilitychange', updateVisibility);
      canvas?.removeEventListener('wheel', onWheel);
      document.removeEventListener('pointerdown', onDocumentPointer, true);
      touchQuery.removeEventListener('change', syncTouch);
      if (hookHost.galaxyHook === hook) delete hookHost.galaxyHook;
    };
  });

  $effect(() => {
    send({ type: 'playing', playing });
  });

  onDestroy(() => host?.dispose());
</script>

<svelte:window
  onkeydown={(e) => onKey(e, 'down')}
  onkeyup={(e) => onKey(e, 'up')}
  onblur={releaseAll}
/>

<div
  bind:this={root}
  class="galaxy-app"
  class:shown
  class:expanded
  data-backend={backendName}
  data-mode={mode}
  data-travelling={travelling}
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}
>
  <div class="galaxy-backdrop" aria-hidden="true"></div>
  {#if !failed}
    <div
      class="galaxy-loader"
      data-indeterminate={progress || shownProgress > 0 ? undefined : ''}
      style:--progress={shown ? 1 : shownProgress}
      aria-hidden="true"
    >
      <span class="galaxy-loader-bar"></span>
      <span class="galaxy-loader-text">
        <span>{progress?.label ?? 'Loading the renderer'}</span>
        {#if shownProgress > 0}
          <span class="galaxy-loader-pct">{Math.round((shown ? 1 : shownProgress) * 100)}%</span>
        {/if}
      </span>
    </div>
  {/if}
  {#key canvasKey}
    <canvas
      bind:this={canvas}
      class="galaxy-canvas"
      class:locked={mode === 'planet' || expanded || engaged}
      style:cursor
      aria-hidden="true"
      onpointerdown={pointer('down')}
      onpointermove={pointer('move')}
      onpointerup={pointer('up')}
      onpointercancel={pointer('cancel')}
      onpointerleave={pointer('leave')}
    ></canvas>
  {/key}

  <Hud {hud} onActivate={() => send({ type: 'command', action: 'activateHover' })} />

  {#if mode === 'system' && !travelling && system}
    <PlanetTags {labels} {system} onGo={(index) => go('planet', index)} />
  {/if}

  {#if mapOpen && !travelling}
    <StarMap
      systems={catalog}
      system={mode === 'galaxy' ? null : system}
      planet={planet?.index ?? null}
      {touch}
      onGo={go}
      onClose={closeMap}
    />
  {/if}

  {#if mode === 'planet' && touch && !travelling}
    <TouchFlight
      compact={!expanded}
      onInput={(input: TouchInput) => send({ type: 'touchFlight', input })}
    />
  {/if}

  <!-- Mounted all along, so each new flight is announced. -->
  <p class="sr-only" role="status">{travelling ? travelLabel : ''}</p>

  {#if tuneOpen && mode === 'galaxy'}
    <TunePanel {settings} onChange={updateSettings} onClose={closeTune} />
  {/if}

  <ControlBar
    {mode}
    {system}
    {planet}
    {instrument}
    busy={travelling}
    destination={travelLabel}
    {expanded}
    {playing}
    {tuneOpen}
    mapOpen={mapOpen && !travelling}
    keysShown={keysShown && mode === 'planet'}
    onBack={() => send({ type: 'command', action: 'back' })}
    onExpand={toggleExpanded}
    onPlay={() => (playing = !playing)}
    onTune={() => {
      mapOpen = false;
      tuneOpen = !tuneOpen;
    }}
    onMap={toggleMap}
    onHurry={hurry}
    onWalk={() => {
      send({ type: 'key', phase: 'down', code: 'KeyF', shift: false });
      send({ type: 'key', phase: 'up', code: 'KeyF', shift: false });
    }}
    onTimeLapse={() => send({ type: 'command', action: 'timeLapse' })}
    onKeysSeen={() => (keysShown = false)}
  />

  {#if failed}
    <p class="galaxy-error">The galaxy could not start on this device.</p>
  {/if}
</div>

<style>
  /* Own stacking context: overlays stay inside the hero, under the fixed nav. */
  .galaxy-app {
    /* The scene's middle belongs in the middle of what is visible between
       the nav and the content, not of the whole box: the canvas (and the HUD
       drawn in its coordinates) grows by the difference and shifts to match. */
    --frame-shift: calc(var(--galaxy-inset-bottom) - var(--galaxy-inset-top));
    --frame-top: min(0px, calc(-1 * var(--frame-shift)));
    --frame-height: calc(100% + max(var(--frame-shift), calc(-1 * var(--frame-shift))));
    /* Dark glass for everything that floats over space. No backdrop blur: it
       would be redone for every frame of the scene behind it. */
    --glass-solid: rgb(14 16 27 / 0.94);
    --glass-edge: rgb(233 236 246 / 0.13);
    --glass-ink: #e9ecf6;
    --glass-accent: #ffd9a0;
    --overlay-top: 3.4rem;
    --dock-bottom: calc(var(--galaxy-inset-bottom) + 0.6rem);
    /* The control bar lines up with the content below (900px, 1rem inside). */
    --bar-inset: max(1rem, calc(50% - 434px));
    position: relative;
    z-index: 0;
    height: var(--galaxy-height);
    overflow: hidden;
    background: var(--color-base-100);
    transition: height 260ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  /* The whole window: the page's content starts below it instead of on it. */
  .galaxy-app.expanded {
    --frame-shift: 0px;
    --dock-bottom: 1rem;
    --bar-inset: 1rem;
    height: 100dvh;
    margin-bottom: var(--galaxy-inset-bottom);
  }
  .galaxy-canvas {
    position: absolute;
    left: 0;
    top: var(--frame-top);
    width: 100%;
    height: var(--frame-height);
    opacity: 0;
    transition: opacity 900ms ease;
    touch-action: pan-y;
  }
  .galaxy-canvas.locked {
    touch-action: none;
  }
  .shown .galaxy-canvas {
    opacity: 1;
  }
  /* Space dissolves into the page instead of ending at a hard edge. */
  .galaxy-app:not(.expanded) .galaxy-canvas {
    mask-image: linear-gradient(to bottom, #000 80%, transparent);
  }
  .galaxy-app[data-travelling='true'] .galaxy-canvas {
    pointer-events: none;
  }
  .galaxy-error {
    position: absolute;
    inset: auto 0 45% 0;
    margin: 0;
    text-align: center;
    color: var(--color-identifier);
    font-size: 0.8rem;
  }
  @media (max-width: 900px) {
    .galaxy-app {
      --overlay-top: 3rem;
      --bar-inset: 0.75rem;
    }
  }
</style>
