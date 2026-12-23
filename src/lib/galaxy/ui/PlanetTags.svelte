<script lang="ts">
  import type { PlanetLabel, SystemSummary } from '../engine/protocol';

  const {
    labels,
    system,
    onGo,
  }: { labels: PlanetLabel[]; system: SystemSummary; onGo: (index: number) => void } = $props();
</script>

<!-- Names in the scene, each a way down to its planet. The star map lists the
     same planets in order, so these stay out of the tab sequence. -->
<div class="tags">
  {#each labels as label (label.index)}
    {@const planet = system.planets[label.index]}
    {#if planet}
      <button
        type="button"
        tabindex="-1"
        style:transform={`translate3d(${label.x}px, ${label.y}px, 0) translateX(-50%)`}
        style:--tint={planet.tint}
        title={planet.label}
        onclick={() => onGo(label.index)}
      >
        {planet.name}
      </button>
    {/if}
  {/each}
</div>

<style>
  /* Positions come in canvas pixels: share the canvas frame (GalaxyHero). */
  .tags {
    position: absolute;
    left: 0;
    right: 0;
    top: var(--frame-top, 0);
    height: var(--frame-height, 100%);
    z-index: 3;
    overflow: hidden;
    pointer-events: none;
  }
  button {
    position: absolute;
    top: 0;
    left: 0;
    padding: 0.3rem 0.5rem;
    border: 0;
    border-radius: 999px;
    background: none;
    color: rgb(233 236 246 / 0.72);
    font: inherit;
    font-size: 0.68rem;
    white-space: nowrap;
    text-shadow:
      0 0 3px rgb(4 6 14 / 0.9),
      0 1px 8px rgb(4 6 14 / 0.9);
    pointer-events: auto;
    cursor: pointer;
    animation: appear 500ms ease backwards;
  }
  button::after {
    content: '';
    position: absolute;
    left: 50%;
    bottom: 0.1rem;
    width: 0;
    height: 1.5px;
    border-radius: 1px;
    background: var(--tint);
    transition:
      width 180ms ease,
      left 180ms ease;
  }
  button:hover {
    color: #fff;
  }
  button:hover::after {
    left: 0.5rem;
    width: calc(100% - 1rem);
  }
  @keyframes appear {
    from {
      opacity: 0;
    }
  }
</style>
