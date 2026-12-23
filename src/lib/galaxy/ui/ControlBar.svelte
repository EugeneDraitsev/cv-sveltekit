<script lang="ts">
  import Icon from '#lib/components/Icon.svelte';
  import type { Instrument, Mode, PlanetSummary, SystemSummary } from '../engine/protocol';

  const {
    mode,
    system,
    planet,
    instrument,
    busy,
    destination,
    expanded,
    playing,
    tuneOpen,
    mapOpen,
    keysShown,
    onBack,
    onExpand,
    onPlay,
    onTune,
    onMap,
    onHurry,
    onWalk,
    onTimeLapse,
    onKeysSeen,
  }: {
    mode: Mode;
    system: SystemSummary | null;
    planet: PlanetSummary | null;
    instrument: Instrument | null;
    /** A flight is under way… */
    busy: boolean;
    /** …to here. */
    destination: string;
    expanded: boolean;
    playing: boolean;
    tuneOpen: boolean;
    mapOpen: boolean;
    /** Remind the visitor of the flight keys. */
    keysShown: boolean;
    onBack: () => void;
    onExpand: () => void;
    onPlay: () => void;
    onTune: () => void;
    onMap: () => void;
    /** Speed up the flight. */
    onHurry: () => void;
    onWalk: () => void;
    onTimeLapse: () => void;
    onKeysSeen: () => void;
  } = $props();

  const walking = $derived(instrument?.walking ?? false);
  const timeLapse = $derived(instrument?.timeLapse ?? false);
  const clock = $derived.by(() => {
    if (!instrument) return '';
    const minutes = Math.round(instrument.daytime * 24 * 60) % (24 * 60);
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  });
</script>

{#snippet tool(options: {
  icon: string;
  label: string;
  tip: string;
  key?: string;
  pressed?: boolean;
  opens?: boolean;
  onclick: () => void;
})}
  <button
    type="button"
    aria-label={options.label}
    aria-pressed={options.pressed}
    aria-expanded={options.opens}
    onclick={options.onclick}
  >
    <Icon icon={options.icon} width="18" height="18" />
    <span class="tip" aria-hidden="true">
      {options.tip}{#if options.key}<kbd>{options.key}</kbd>{/if}
    </span>
  </button>
{/snippet}

<!-- One line right above the page's content: where you are on the left, what
     you can do on the right, the scene in between. -->
<div class="bar" class:on-dark={mode !== 'galaxy' || busy}>
  {#if busy}
    <!-- Nothing else works in flight: say where it goes, offer to hurry. -->
    <p class="part place"><b>{destination}</b></p>
  {:else if system && mode !== 'galaxy'}
    <nav class="part place" aria-label="Where you are">
      <button
        type="button"
        aria-label={mode === 'planet' ? 'Back to orbit' : 'Back to the galaxy'}
        onclick={onBack}
      >
        <Icon icon="mdi:arrow-left" width="18" height="18" />
        <span class="tip start" aria-hidden="true">
          {mode === 'planet' ? 'Back to orbit' : 'Back to the galaxy'}<kbd>Esc</kbd>
        </span>
      </button>
      <span class="here" aria-current="location">
        <b>{planet?.name ?? system.name}</b>
        <small>
          {#if planet}
            {instrument?.biome ?? planet.label}
            {#if instrument}
              <time class:fast={timeLapse}>{clock}</time>
            {/if}
          {:else}
            {system.subtitle}
          {/if}
        </small>
      </span>
    </nav>
  {/if}

  {#if keysShown && !busy}
    <p class="keys" aria-hidden="true" onanimationend={onKeysSeen}>
      <span><kbd>WASD</kbd>fly</span>
      <span><kbd>Space</kbd><kbd>C</kbd>up, down</span>
      <span><kbd>Shift</kbd>boost</span>
      <span>drag to look</span>
    </p>
  {/if}

  <div class="part tools" role="group" aria-label="Scene controls">
    {#if busy}
      <button type="button" class="hurry" onclick={onHurry}>
        <Icon icon="mdi:fast-forward" width="18" height="18" />
        Faster
        <span class="tip" aria-hidden="true">Fly faster<kbd>Space</kbd></span>
      </button>
    {:else}
      {#if mode === 'planet'}
        {#if !planet?.giant}
          {@render tool({
            icon: walking ? 'mdi:airplane' : 'mdi:walk',
            label: walking ? 'Switch to flying' : 'Switch to walking',
            tip: walking ? 'Fly' : 'Walk',
            key: 'F',
            pressed: walking,
            onclick: onWalk,
          })}
        {/if}
        {@render tool({
          icon: 'mdi:weather-sunset',
          label: timeLapse ? 'Normal time' : 'Time-lapse',
          tip: timeLapse ? 'Normal time' : 'Time-lapse',
          key: 'T',
          pressed: timeLapse,
          onclick: onTimeLapse,
        })}
      {:else}
        {#if mode === 'galaxy'}
          {@render tool({
            icon: 'material-symbols:tune',
            label: 'Galaxy settings',
            tip: 'Tune',
            opens: tuneOpen,
            onclick: onTune,
          })}
        {/if}
        {@render tool({
          icon: playing
            ? 'material-symbols:pause-circle-outline-rounded'
            : 'material-symbols:play-circle-outline-rounded',
          label: playing ? 'Pause animation' : 'Play animation',
          tip: playing ? 'Pause' : 'Play',
          pressed: !playing,
          onclick: onPlay,
        })}
      {/if}
      {@render tool({
        icon: 'mdi:star-four-points-outline',
        label: 'Star map',
        tip: 'Star map',
        opens: mapOpen,
        onclick: onMap,
      })}
    {/if}
    {@render tool({
      icon: expanded ? 'mdi:fullscreen-exit' : 'mdi:fullscreen',
      label: expanded ? 'Collapse scene' : 'Expand scene',
      tip: expanded ? 'Collapse' : 'Expand',
      onclick: onExpand,
    })}
  </div>
</div>

<style>
  .bar {
    --ink: var(--color-identifier);
    --accent: var(--color-primary);
    --plate: color-mix(in srgb, var(--color-base-100) 72%, transparent);
    --size: 2.125rem;
    position: absolute;
    bottom: var(--dock-bottom);
    left: var(--bar-inset);
    right: var(--bar-inset);
    z-index: 8;
    display: flex;
    align-items: center;
    gap: 0.75rem;
    pointer-events: none;
  }
  .on-dark {
    --ink: var(--glass-ink);
    --accent: var(--glass-accent);
    --plate: rgb(12 14 24 / 0.62);
  }
  .part {
    display: flex;
    align-items: center;
    height: var(--size);
    margin: 0;
    border-radius: 0.5rem;
    background: var(--plate);
    color: var(--ink);
    font-size: 0.75rem;
    white-space: nowrap;
    pointer-events: auto;
  }
  .place {
    min-width: 0;
  }
  p.place {
    padding-inline: 0.75rem;
  }
  .tools {
    flex-shrink: 0;
    margin-left: auto;
  }
  .here {
    display: flex;
    align-items: baseline;
    gap: 0.65rem;
    min-width: 0;
    padding-right: 0.8rem;
  }
  b {
    font-weight: 600;
    color: var(--accent);
  }
  small {
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 0.7rem;
    color: color-mix(in srgb, var(--ink) 74%, transparent);
  }
  time {
    font-variant-numeric: tabular-nums;
  }
  time.fast {
    color: var(--accent);
  }
  button {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.35rem;
    flex-shrink: 0;
    min-width: var(--size);
    height: var(--size);
    padding: 0;
    border: 0;
    border-radius: 0.5rem;
    background: transparent;
    color: color-mix(in srgb, var(--ink) 82%, transparent);
    font: inherit;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition: color 150ms ease;
  }
  button:hover {
    color: var(--ink);
  }
  button[aria-pressed='true'],
  button[aria-expanded='true'],
  .hurry {
    color: var(--accent);
  }
  .hurry {
    padding-inline: 0.6rem 0.4rem;
  }
  button:focus {
    outline: none;
  }
  button:focus-visible {
    outline: 2px solid color-mix(in srgb, var(--accent) 70%, transparent);
    outline-offset: -2px;
  }
  /* Names of the icons, above them on hover and keyboard focus. */
  .tip {
    position: absolute;
    bottom: calc(100% + 0.4rem);
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    padding: 0.2rem 0.5rem;
    border-radius: 0.4rem;
    background: var(--glass-solid);
    color: var(--glass-ink);
    font-size: 0.68rem;
    line-height: 1.4;
    opacity: 0;
    visibility: hidden;
    pointer-events: none;
    transition: opacity 120ms ease;
  }
  .tip.start {
    left: 0;
    transform: none;
  }
  button:focus-visible .tip {
    opacity: 1;
    visibility: visible;
  }
  /* Only where there is a pointer that hovers: on touch a tip would stick. */
  @media (hover: hover) {
    button:hover .tip {
      opacity: 1;
      visibility: visible;
    }
  }
  kbd {
    margin-left: 0.45rem;
    font: inherit;
    color: var(--glass-accent);
  }
  .keys {
    display: flex;
    flex: 1;
    justify-content: center;
    gap: 1rem;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    color: rgb(233 236 246 / 0.86);
    font-size: 0.7rem;
    white-space: nowrap;
    text-shadow: 0 1px 5px rgb(0 0 0 / 0.85);
    animation: keys 9s ease both;
  }
  .keys kbd {
    margin: 0 0.4rem 0 0;
  }
  @keyframes keys {
    0%,
    100% {
      opacity: 0;
    }
    8%,
    88% {
      opacity: 1;
    }
  }
  @media (max-width: 900px) {
    .bar {
      --size: 2.5rem;
      gap: 0.5rem;
    }
    /* Two short lines share the height of one row of buttons. */
    .here {
      flex-direction: column;
      gap: 0;
      line-height: 1.3;
    }
    .here b,
    .here small {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    small {
      font-size: 0.64rem;
    }
    p.place b {
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .keys {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    button,
    .tip {
      transition: none;
    }
  }
</style>
