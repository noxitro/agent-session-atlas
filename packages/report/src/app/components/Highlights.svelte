<script lang="ts">
  import type { HighlightGroup } from '../../lib/highlights.ts';

  let { groups }: { groups: HighlightGroup[] } = $props();
</script>

<section class="section" id="highlights" aria-labelledby="highlights-h">
  <div class="section-head">
    <h2 id="highlights-h">要点</h2>
    <p>絞り込み後の集計から機械的に選んだ項目(LLM は使っていません)。各項目のリンクから根拠のセッションか絞り込みに移れます。</p>
  </div>
  {#if groups.length === 0}
    <p class="note" data-testid="highlights-empty">この条件で挙げる項目はありません。</p>
  {:else}
    <div class="groups" data-testid="highlights">
      {#each groups as g (g.kind)}
        <div class="group" data-kind={g.kind}>
          <h3>{g.title}</h3>
          <p class="basis">{g.basis}</p>
          <ol>
            {#each g.items as it, i (i)}
              <li>
                <span class="text" id="hl-{g.kind}-{i}">{it.text}</span>
                <!-- 同じ文言のリンクが並ぶので、どの項目の根拠かを項目の本文で補う -->
                <a class="go" href={it.href} aria-describedby="hl-{g.kind}-{i}">{it.linkLabel}<span class="arrow" aria-hidden="true"> →</span></a>
              </li>
            {/each}
          </ol>
        </div>
      {/each}
    </div>
  {/if}
</section>

<style>
  /* 要点の箱は角の丸い面を 16px の間で並べる。折り返した最後の行の箱は横に伸ばす(4 箱を 3 列に並べたときに空欄が残らないように) */
  .groups {
    display: flex;
    flex-wrap: wrap;
    gap: var(--gap-grid);
  }
  .group {
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: var(--pad-card);
    flex: 1 1 380px;
    min-width: 0;
  }
  h3 {
    margin: 0;
    font-size: 0.875rem;
    color: var(--ink);
  }
  .basis {
    margin: 2px 0 0;
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  ol {
    margin: 6px 0 0;
    padding-left: 1.4em;
    display: grid;
    gap: 4px;
    font-size: 0.8125rem;
  }
  li {
    overflow-wrap: anywhere;
  }
  .text {
    margin-right: 8px;
  }
  .go {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    font-size: 0.75rem;
    white-space: nowrap;
  }
</style>
