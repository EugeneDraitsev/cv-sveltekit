<script lang="ts">
  import { onMount } from 'svelte';
  import Icon from '#lib/components/Icon.svelte';
  import type { CatalogEntry, SystemSummary } from '../engine/protocol';

  const {
    systems,
    system,
    planet,
    touch,
    onGo,
    onClose,
  }: {
    /** Every charted system; null while the list is on its way. */
    systems: CatalogEntry[] | null;
    /** The system the visitor is in, if any, and the planet they are at. */
    system: SystemSummary | null;
    planet: number | null;
    /** On touch, opening the map must not call up the keyboard. */
    touch: boolean;
    onGo: (target: 'galaxy' | 'system' | 'planet', index: number) => void;
    onClose: () => void;
  } = $props();

  let search = $state<HTMLInputElement>();
  let query = $state('');

  onMount(() => {
    if (!touch) search?.focus({ preventScroll: true });
  });

  interface Entry extends CatalogEntry {
    index: number;
  }

  const needle = $derived(query.trim().toLowerCase());
  const entries = $derived((systems ?? []).map((s, index): Entry => Object.assign({ index }, s)));
  const found = $derived(
    entries.filter(
      (s) => s.index !== system?.index && `${s.name} ${s.subtitle}`.toLowerCase().includes(needle),
    ),
  );
  const wonders = $derived(found.filter((s) => s.special));
  const others = $derived(found.filter((s) => !s.special));

  function surprise() {
    if (!systems) return;
    // Now and then one of the rare sights, otherwise anywhere at all.
    const pool = Math.random() < 0.3 && wonders.length ? wonders : found;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    if (pick) onGo('system', pick.index);
  }
</script>

{#snippet star(entry: Entry)}
  <li>
    <button type="button" onclick={() => onGo('system', entry.index)}>
      <i class:hollow={entry.special} style:--tint={entry.tint} aria-hidden="true"></i>
      <span><b>{entry.name}</b><small>{entry.subtitle}</small></span>
    </button>
  </li>
{/snippet}

<div class="map" role="dialog" aria-label="Star map">
  <div class="head">
    <label>
      <Icon icon="mdi:magnify" width="16" height="16" />
      <input
        bind:this={search}
        bind:value={query}
        type="search"
        placeholder="Find a system"
        aria-label="Find a star system"
        autocomplete="off"
        spellcheck="false"
        onkeydown={(event) => {
          if (event.key === 'Enter' && found.length) onGo('system', found[0].index);
        }}
      />
    </label>
    <button type="button" class="surprise" onclick={surprise} disabled={!found.length}>
      <Icon icon="mdi:shuffle-variant" width="16" height="16" />
      <span>Surprise me</span>
    </button>
    <button type="button" class="close" onclick={onClose} aria-label="Close the map">
      <Icon icon="mdi:close" width="16" height="16" />
    </button>
  </div>
  <div class="scroll">
    {#if system && !needle}
      <h3>
        {system.name}
        <button type="button" onclick={() => onGo('galaxy', 0)}>Whole galaxy</button>
      </h3>
      <ul aria-label="Planets of {system.name}">
        {#each system.planets as p, i (p.name)}
          <li>
            <button
              type="button"
              aria-current={i === planet ? 'location' : undefined}
              disabled={i === planet}
              onclick={() => onGo('planet', i)}
            >
              <i style:--tint={p.tint} aria-hidden="true"></i>
              <span><b>{p.name}</b><small>{p.label}</small></span>
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if !systems}
      <p>Charting the galaxy…</p>
    {:else if !found.length}
      <p>No system by that name.</p>
    {:else}
      {#if wonders.length}
        <h3>Rare sights</h3>
        <ul aria-label="Rare sights">
          {#each wonders as s (s.index)}{@render star(s)}{/each}
        </ul>
      {/if}
      {#if others.length}
        <h3>Star systems</h3>
        <ul aria-label="Star systems">
          {#each others as s (s.index)}{@render star(s)}{/each}
        </ul>
      {/if}
    {/if}
  </div>
</div>

<style>
  .map {
    position: absolute;
    top: var(--overlay-top);
    left: 50%;
    transform: translateX(-50%);
    z-index: 9;
    display: flex;
    flex-direction: column;
    width: min(42rem, calc(100% - 2rem));
    max-height: calc(100% - var(--overlay-top) - var(--dock-bottom) - 2.7rem);
    border: 1px solid var(--glass-edge);
    border-radius: 1rem;
    background: var(--glass-solid);
    box-shadow: 0 18px 44px rgb(0 0 0 / 0.45);
    color: var(--glass-ink);
    animation: open 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  @keyframes open {
    from {
      opacity: 0;
      translate: 0 -6px;
    }
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.45rem;
    border-bottom: 1px solid var(--glass-edge);
  }
  label {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex: 1;
    min-width: 0;
    height: 2.25rem;
    padding-inline: 0.75rem;
    border-radius: 0.65rem;
    background: rgb(255 255 255 / 0.06);
    color: rgb(233 236 246 / 0.6);
  }
  label:focus-within {
    outline: 1.5px solid color-mix(in srgb, var(--glass-accent) 60%, transparent);
  }
  input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: none;
    color: var(--glass-ink);
    font: inherit;
    font-size: 0.8rem;
  }
  input::placeholder {
    color: rgb(233 236 246 / 0.55);
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .head button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    height: 2.25rem;
    min-width: 2.25rem;
    border: 0;
    border-radius: 0.65rem;
    background: transparent;
    color: inherit;
    font: inherit;
    font-size: 0.75rem;
    cursor: pointer;
  }
  .head .surprise {
    padding-inline: 0.8rem;
    color: var(--glass-accent);
  }
  .head button:hover:not(:disabled) {
    background: rgb(255 255 255 / 0.09);
  }
  .scroll {
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: thin;
    scrollbar-color: rgb(233 236 246 / 0.25) transparent;
    padding: 0.35rem 0.45rem 0.6rem;
  }
  h3 {
    margin: 0.6rem 0.6rem 0.3rem;
    font-size: 0.7rem;
    font-weight: 500;
    color: rgb(233 236 246 / 0.55);
  }
  h3 button {
    margin-left: 0.6rem;
    padding: 0.2rem 0.4rem;
    border: 0;
    border-radius: 0.4rem;
    background: none;
    color: var(--glass-accent);
    font: inherit;
    cursor: pointer;
  }
  h3 button:hover {
    background: rgb(255 255 255 / 0.09);
  }
  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(12.75rem, 1fr));
    gap: 0.15rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  li button {
    display: flex;
    align-items: center;
    gap: 0.7rem;
    width: 100%;
    min-height: 44px;
    padding: 0.35rem 0.6rem;
    border: 0;
    border-radius: 0.65rem;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  li button:hover:not(:disabled),
  li button:focus-visible {
    background: rgb(255 255 255 / 0.09);
    outline: none;
  }
  li button[aria-current] {
    background: color-mix(in srgb, var(--glass-accent) 13%, transparent);
    cursor: default;
  }
  /* The star or planet itself, in its own colour. */
  i {
    flex-shrink: 0;
    width: 11px;
    height: 11px;
    border-radius: 50%;
    background: radial-gradient(
      circle at 35% 30%,
      color-mix(in srgb, var(--tint) 60%, #fff),
      var(--tint) 60%
    );
    box-shadow: 0 0 9px color-mix(in srgb, var(--tint) 55%, transparent);
  }
  i.hollow {
    border: 2px solid var(--tint);
    background: #000;
  }
  li span {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.3;
  }
  b,
  small {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  b {
    font-size: 0.78rem;
    font-weight: 550;
  }
  small {
    font-size: 0.68rem;
    color: rgb(233 236 246 / 0.6);
  }
  p {
    margin: 0.9rem 0.6rem;
    font-size: 0.78rem;
    color: rgb(233 236 246 / 0.7);
  }
  button:focus-visible {
    outline: 1.5px solid color-mix(in srgb, var(--glass-accent) 60%, transparent);
  }
  @media (max-width: 900px) {
    .map {
      left: 0.75rem;
      right: 0.75rem;
      width: auto;
      transform: none;
    }
    .surprise span {
      display: none;
    }
    .head .surprise {
      padding: 0;
    }
    ul {
      grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
    }
    /* Smaller text would make phones zoom the page into the field. */
    input {
      font-size: 1rem;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .map {
      animation: none;
    }
  }
</style>
