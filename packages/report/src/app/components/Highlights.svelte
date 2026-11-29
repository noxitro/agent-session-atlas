<script lang="ts">
  import Icon from './Icon.svelte';
  import type { HighlightGroup } from '../../lib/highlights.ts';
  import Explain from './Explain.svelte';

  let { groups }: { groups: HighlightGroup[] } = $props();
</script>

<section class="section" id="highlights" aria-labelledby="highlights-h">
  <!-- 1 枚の面の中に群を並べる(群の間は細い線。面が広ければ 2 列)。プロジェクト上位の面の横に置く -->
  <div class="card">
    <div class="section-head explained">
      <h2 id="highlights-h">要点</h2>
      <p>絞り込み後の集計から機械的に選んだ項目(LLM は使っていません)。</p>
      <Explain of="要点">
        <p>各項目のリンクから根拠のセッションか絞り込みに移れます。</p>
      </Explain>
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
                  <a class="go" href={it.href} aria-describedby="hl-{g.kind}-{i}">{it.linkLabel}<Icon name="arrow-right" class="trail" /></a>
                </li>
              {/each}
            </ol>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</section>

<style>
  .card {
    container-type: inline-size;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: var(--pad-card);
  }
  .card > .section-head {
    margin-bottom: 4px;
  }
  /* 群は上下に細い線で区切る。面が広ければ 2 列(列の間も細い線) */
  .groups {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    column-gap: 24px;
  }
  .group {
    min-width: 0;
    padding: 12px 0;
    border-top: 1px solid var(--rule);
  }
  @container (min-width: 620px) {
    .groups {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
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
