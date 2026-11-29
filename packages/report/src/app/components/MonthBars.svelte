<script lang="ts">
  // 指標のカードの月ごとの小さな縦棒(直近 12 か月まで)。過去の月は控えめな灰、最後の月だけ AI の記録の色。
  // 値が欠測の月(missing が true)は棒を描かず、根元に灰の斜線の短い印を置く(0 と欠測を分ける)。月が 2 つ未満なら何も描かない
  let {
    months,
    what,
    fmt,
    partial = null,
  }: {
    months: { key: string; value: number; missing?: boolean }[];
    /** 読み上げの「月別の〇〇」 */
    what: string;
    fmt: (v: number) => string;
    /** 最後の月が途中までのときの印(「11 月は 23 日まで」。lib/aggregate.ts の partialMonthText)。月の範囲の横に出す */
    partial?: string | null;
  } = $props();

  const LIMIT = 12;
  const shown = $derived(months.slice(-LIMIT));
  const max = $derived(Math.max(0, ...shown.filter((m) => !m.missing).map((m) => m.value)));
  const peak = $derived(shown.reduce<{ key: string; value: number; missing?: boolean } | null>((a, m) => (!m.missing && (!a || m.value > a.value) ? m : a), null));
  const label = $derived(
    shown.length
      ? `月別の${what}。${shown[0].key} から ${shown[shown.length - 1].key}${peak && max > 0 ? `、最大は ${peak.key} の ${fmt(peak.value)}` : ''}${shown.some((m) => m.missing) ? '。記録の無い月があります' : ''}${partial ? `。${partial}` : ''}`
      : '',
  );
</script>

{#if shown.length >= 2}
  <div class="months">
    <div class="plot" role="img" aria-label={label}>
      {#each shown as m, i (m.key)}
        <span class="col" title="{m.key}: {m.missing ? '記録なし' : fmt(m.value)}">
          {#if m.missing}
            <span class="na"></span>
          {:else}
            <span class="b" class:last={i === shown.length - 1} style="height:{max > 0 && m.value > 0 ? `max(2px, ${(m.value / max) * 100}%)` : '0'}"></span>
          {/if}
        </span>
      {/each}
    </div>
    <span class="cap">月別 {shown[0].key}〜{shown[shown.length - 1].key}{#if partial}<span class="partial" data-testid="month-partial">({partial})</span>{/if}</span>
  </div>
{/if}

<style>
  .months {
    margin-top: 10px;
  }
  /* 高さ 32px、根元に 1px の基線。棒の間は 2px */
  .plot {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 32px;
    border-bottom: 1px solid var(--axis);
  }
  .col {
    position: relative;
    flex: 1 1 0;
    max-width: 14px;
    height: 100%;
    display: flex;
    align-items: flex-end;
  }
  .b {
    display: block;
    width: 100%;
    /* 過去の月は記録の値なので、欠測の灰(--missing)と違う中立の濃い灰(淡墨。面の上でライト 5.4:1・ダーク 6.5:1)。最後の月だけ系列の青 */
    background: var(--ink-3);
    border-radius: var(--r-bar-sm) var(--r-bar-sm) 0 0;
    transition: height var(--dur-bar) var(--ease-out);
  }
  .b.last {
    background: var(--s1);
  }
  /* 欠測の月: 灰の斜線の短い印 */
  .na {
    display: block;
    width: 100%;
    height: 4px;
    background-color: var(--missing);
    background-image: repeating-linear-gradient(135deg, transparent 0 2px, var(--surface) 2px 3px);
  }
  .cap {
    display: block;
    margin-top: 3px;
    font-size: 0.6875rem;
    color: var(--ink-3);
    font-variant-numeric: tabular-nums;
  }
  .partial {
    white-space: nowrap;
  }
  /* ハイコントラスト(forced-colors): 塗りが消えるので、棒は文字の色で塗る(最後の月は枠だけにして区別する) */
  @media (forced-colors: active) {
    .plot,
    .b,
    .na {
      forced-color-adjust: none;
    }
    .plot {
      border-bottom-color: CanvasText;
    }
    .b {
      background: CanvasText;
    }
    .b.last {
      background: Canvas;
      border: 1px solid CanvasText;
    }
    .na {
      background: Canvas;
      border-top: 1px dashed CanvasText;
    }
  }
</style>
