<script lang="ts">
  // 列見出しの並べ替えの印。並べている列だけに、向きの三角を 1 つ出す(DESIGN.md の表の作法。どの列が並べ替えの鍵かを 1 か所に絞る)。
  // 並べていない列は印の場所だけ取っておき(押しても見出しの字が動かないように)、カーソルを載せたか焦点があるときだけ淡く出す
  // (押せば並べ替えられることの手掛かり)。今の並びは見出しの aria-sort で読み上げる
  let { state }: { state: 'asc' | 'desc' | 'none' } = $props();
</script>

<svg class="sortmark" class:idle={state === 'none'} width="8" height="10" viewBox="0 0 8 10" aria-hidden="true" focusable="false">
  {#if state === 'asc'}
    <path d="M4 2 7.5 7H.5z" fill="currentColor" />
  {:else if state === 'desc'}
    <path d="M4 8 .5 3h7z" fill="currentColor" />
  {:else}
    <path d="M4 1 7 4H1zM4 9 1 6h6z" fill="currentColor" />
  {/if}
</svg>

<style>
  .sortmark {
    display: inline-block;
    flex: none;
    margin-left: 4px;
    vertical-align: -1px;
  }
  .sortmark.idle {
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  :global(.sort:hover) > .sortmark.idle,
  :global(.sort:focus-visible) > .sortmark.idle {
    opacity: 0.45;
  }
</style>
