<script lang="ts">
  import Icon from './Icon.svelte';
  import Explain from './Explain.svelte';
  import type { Bucket } from '../../lib/aggregate.ts';
  import { compact, dec, int, month, percent } from '../../lib/format.ts';
  import { niceTicks } from '../../lib/scale.ts';

  let { months, lastAt = null }: { months: Bucket[]; /** 記録の最後のセッションの開始日時(途中までの月を示す) */ lastAt?: string | null } = $props();

  type Metric = 'sessions' | 'output' | 'input' | 'aiu' | 'premium';
  /** recorded は記録のあるセッションの数(記録の一部しか無い値だけ)。0 の月は値が 0 ではなく記録なし(欠測)として描く */
  const metrics: { key: Metric; label: string; get: (b: Bucket) => number; partial?: (b: Bucket) => string; recorded?: (b: Bucket) => number }[] = [
    { key: 'sessions', label: 'セッション数', get: (b) => b.sessions },
    { key: 'output', label: '出力トークン', get: (b) => b.tokens.output },
    {
      key: 'input',
      label: '入力トークン',
      get: (b) => b.tokens.input,
      partial: (b) => `入力の記録あり ${b.sessionsWithInput}/${b.sessions} セッション`,
      recorded: (b) => b.sessionsWithInput,
    },
    {
      key: 'aiu',
      label: 'AI 使用量(AIU)',
      get: (b) => b.tokens.nanoAiu / 1e9,
      partial: (b) => `AIU の記録あり ${b.sessionsWithNanoAiu}/${b.sessions} セッション`,
      recorded: (b) => b.sessionsWithNanoAiu,
    },
    {
      key: 'premium',
      label: 'premium request',
      get: (b) => b.tokens.premiumRequests,
      partial: (b) => `premium request の記録あり ${b.sessionsWithPremium}/${b.sessions} セッション`,
      recorded: (b) => b.sessionsWithPremium,
    },
  ];
  /** その月の値が記録なしか(セッションはあるが、この値の記録があるセッションが無い) */
  const isMissing = (b: Bucket): boolean => !!m.recorded && b.sessions > 0 && m.recorded(b) === 0;
  /** 棒の形: 根元は直角、値の側(上)の端だけ角 4px(棒が細い・低いときは角を小さくする) */
  function barPath(x: number, top: number, w: number, h: number): string {
    const r = Math.max(0, Math.min(4, w / 2, h));
    return `M${x},${top + h}V${top + r}Q${x},${top} ${x + r},${top}H${x + w - r}Q${x + w},${top} ${x + w},${top + r}V${top + h}Z`;
  }
  /**
   * 欠測の印の斜線(右上がり 45 度、間隔 step)を、四角の中に収まる線分の並びにした path。
   * SVG の pattern(fill に同じ文書の中の id を指す参照)は使わない: レポートは外部への参照が無いことを、CSS の url 関数が無いことでも確かめているため
   */
  function hatchPath(x: number, y: number, w: number, h: number, step = 3): string {
    const d: string[] = [];
    // 線 X + Y = c のうち、四角 [x, x + w] × [y, y + h] の中の部分
    for (let c = x + y + step; c < x + w + y + h; c += step) {
      const x1 = Math.max(x, c - (y + h));
      const x2 = Math.min(x + w, c - y);
      if (x2 > x1) d.push(`M${x1},${c - x1}L${x2},${c - x2}`);
    }
    return d.join('');
  }
  let metric = $state<Metric>('sessions');
  $effect(() => {
    metric;
    pinned = null;
  });
  const m = $derived(metrics.find((x) => x.key === metric)!);
  const fmt = (v: number): string => (metric === 'aiu' || metric === 'premium' ? dec(v) : int(v));

  /** 測った枠の幅。隠れたタブの中では 0 になるので、描く幅は最後に測れた幅(まだなら 800)のままにする(印刷で全タブを出すときに潰れない) */
  let measured = $state(0);
  let width = $state(800);
  $effect(() => {
    if (measured > 0) width = measured;
  });
  const H = 220;
  const AXIS = 30;
  const LEFT = 52;
  const RIGHT = 8;
  const TOP = 14;

  const data = $derived(months.filter((b) => b.key !== '(unknown)'));
  // 最後の月が記録の途中までなら、その旨を添える(月は UTC で区切っている)
  const partialMonth = $derived.by(() => {
    if (!lastAt || !data.length) return null;
    const d = new Date(lastAt);
    const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
    const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    return data[data.length - 1].key === key && d.getUTCDate() < days ? { key, day: d.getUTCDate() } : null;
  });
  const values = $derived(data.map((b) => m.get(b)));
  const ticks = $derived(niceTicks(Math.max(0, ...values)));
  const max = $derived(ticks[ticks.length - 1] || 1);
  const plotW = $derived(Math.max(100, width - LEFT - RIGHT));
  const band = $derived(data.length ? plotW / data.length : plotW);
  const barW = $derived(Math.max(4, Math.min(24, band * 0.6)));
  const y = (v: number): number => TOP + (H - TOP) * (1 - v / max);
  // 月が多いとラベルが重なるので間引く
  const labelEvery = $derived(Math.max(1, Math.ceil(56 / band)));

  let active = $state<number | null>(null);
  /** 押して固定した棒(キーボードやタッチで値を留めて読むため。もう一度押すと外れる) */
  let pinned = $state<number | null>(null);
  const shownIdx = $derived(active ?? pinned);
  const tip = $derived(shownIdx != null && data[shownIdx] ? data[shownIdx] : null);
  function toggle(i: number): void {
    pinned = pinned === i ? null : i;
  }
  function onKey(e: KeyboardEvent, i: number): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle(i);
    }
  }

</script>

<section class="section" id="monthly" aria-labelledby="monthly-h">
  <div class="section-head explained">
    <h2 id="monthly-h">月別推移</h2>
    <div class="seg" role="group" aria-label="表示する値">
      {#each metrics as x}
        <button type="button" aria-pressed={metric === x.key} onclick={() => (metric = x.key)}>{x.label}</button>
      {/each}
    </div>
    <p>月はセッションの開始日時(UTC)で区切っています。</p>
    <Explain of="月別推移" testid="monthly-explain">
      <p>一覧の日時は手元の時刻なので、月末・月初のセッションは隣の月に入ることがあります。記録のあるセッションだけの合計の値は、記録が始まる前の月は実際より少なく見えます(月ごとの記録率は表を参照)。</p>
    </Explain>
  </div>

  {#if data.length === 0}
    <p class="note">日時の分かるセッションがありません。</p>
  {:else}
    <div class="chart" bind:clientWidth={measured}>
      <svg width={width} height={H + AXIS} role="img" aria-label="月別の{m.label}(開始月、UTC)。詳細は下の表を参照">
        {#each ticks as t}
          <line x1={LEFT} x2={LEFT + plotW} y1={y(t)} y2={y(t)} class={t === 0 ? 'base' : 'grid'} />
          <text x={LEFT - 6} y={y(t)} dy="0.32em" text-anchor="end" class="tick">{compact(t)}</text>
        {/each}
        {#each data as b, i (b.key)}
          {@const v = values[i]}
          {@const x = LEFT + band * i + (band - barW) / 2}
          {@const na = isMissing(b)}
          <g
            class="col"
            class:active={shownIdx === i}
            role="button"
            tabindex="0"
            aria-pressed={pinned === i}
            aria-label="{month(b.key)}: {m.label} {na ? '記録なし' : fmt(v)}{m.partial ? `(${m.partial(b)})` : ''}。押すと値の表示を固定"
            onpointerenter={() => (active = i)}
            onpointerleave={() => (active = null)}
            onfocus={() => (active = i)}
            onblur={() => (active = null)}
            onclick={() => toggle(i)}
            onkeydown={(e) => onKey(e, i)}
          >
            <rect class="hit" x={LEFT + band * i} y={TOP} width={band} height={H - TOP} />
            <!-- 記録の無い月は棒を描かず、根元に灰の斜線の短い印(0 と欠測を分ける。指標のカードの小さな棒と同じ) -->
            {#if na}<g class="na"><rect class="na-fill" {x} y={y(0) - 6} width={barW} height={6} /><path class="na-line" d={hatchPath(x, y(0) - 6, barW, 6)} /></g>{:else if v > 0}<path class="bar" d={barPath(x, y(v), barW, Math.max(0, y(0) - y(v)))} />{/if}
          </g>
          {#if i % labelEvery === 0}
            <text x={LEFT + band * i + band / 2} y={H + 18} text-anchor="middle" class="tick">{b.key}</text>
          {/if}
        {/each}
        {#if values.length && !isMissing(data[values.length - 1])}
          {@const last = values.length - 1}
          <text x={LEFT + band * last + band / 2} y={y(values[last]) - 6} text-anchor="middle" class="endlabel">{compact(values[last])}</text>
        {/if}
      </svg>
      {#if tip && shownIdx != null}
        <div class="tip" style="left:{Math.min(width - 200, Math.max(0, LEFT + band * shownIdx + band / 2 - 100))}px">
          <strong>{isMissing(tip) ? '記録なし' : fmt(m.get(tip))}</strong>
          <span>{month(tip.key)}・{m.label}</span>
          {#if m.partial}<span class="muted">{m.partial(tip)}</span>{/if}
          <span class="muted">セッション {int(tip.sessions)}・出力 {compact(tip.tokens.output)}</span>
        </div>
      {/if}
    </div>
    {#if data.some(isMissing)}
      <!-- 欠測の印があるときだけの凡例(1 系列なので系列の凡例は出さない。斜線の意味を言葉で示す) -->
      <ul class="legend" aria-label="凡例" data-testid="monthly-legend">
        <li><span class="swatch na-swatch" aria-hidden="true"></span>記録なし(その月に{m.label}の記録があるセッションが無い)</li>
      </ul>
    {/if}
    <!-- 途中の月・記録のあるセッションだけの合計は、読み違いを防ぐため畳まずに見せる -->
    {#if partialMonth || m.partial}
      <p class="note">{#if partialMonth}{month(partialMonth.key)} は {partialMonth.day} 日までの途中の値です。{/if}{#if m.partial}{m.label}は記録のあるセッションだけの合計で、少なく出る月があります。{/if}</p>
    {/if}
    <details class="tableview">
      <summary class="disc"><Icon name="chevron" />表で見る</summary>
      <div class="table-scroll">
        <table class="ledger">
          <thead>
            <tr>
              <th scope="col">月(UTC)</th>
              <th scope="col" class="num">セッション</th>
              <th scope="col" class="num">依頼</th>
              <th scope="col" class="num">入力トークン</th>
              <th scope="col" class="num">入力の記録率</th>
              <th scope="col" class="num">出力トークン</th>
              <th scope="col" class="num">AIU</th>
              <th scope="col" class="num">AIU の記録率</th>
              <th scope="col" class="num">premium request</th>
              <th scope="col" class="num">premium request の記録率</th>
              <th scope="col" class="num">変更行(+/−)</th>
              <th scope="col" class="num">ツール</th>
              <th scope="col" class="num">摩擦</th>
            </tr>
          </thead>
          <tbody>
            {#each months as b (b.key)}
              <tr>
                <th scope="row">{b.key === '(unknown)' ? '日時不明' : month(b.key)}</th>
                <td class="num">{int(b.sessions)}</td>
                <td class="num">{int(b.turns)}</td>
                <td class="num">{#if b.sessionsWithInput}{int(b.tokens.input)}{:else}<span class="missing-value">記録なし</span>{/if}</td>
                <td class="num">{percent(b.sessionsWithInput, b.sessions)}</td>
                <td class="num">{int(b.tokens.output)}</td>
                <td class="num">{#if b.sessionsWithNanoAiu}{dec(b.tokens.nanoAiu / 1e9)}{:else}<span class="missing-value">記録なし</span>{/if}</td>
                <td class="num">{percent(b.sessionsWithNanoAiu, b.sessions)}</td>
                <td class="num">{#if b.sessionsWithPremium}{dec(b.tokens.premiumRequests)}{:else}<span class="missing-value">記録なし</span>{/if}</td>
                <td class="num">{percent(b.sessionsWithPremium, b.sessions)}</td>
                <td class="num">{#if b.sessionsWithLines}+{int(b.linesAdded)} / −{int(b.linesRemoved)}{:else}<span class="missing-value">記録なし</span>{/if}</td>
                <td class="num">{int(b.tools)}</td>
                <td class="num">{int(b.friction)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </details>
  {/if}
</section>

<style>
  .chart {
    position: relative;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: 12px 0 0;
    min-height: 250px;
  }
  svg {
    display: block;
    overflow: visible;
  }
  .grid {
    stroke: var(--grid);
    stroke-width: 1;
  }
  .base {
    stroke: var(--axis);
    stroke-width: 1;
  }
  .tick {
    fill: var(--ink-3);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  /* 最後の月の値(直接の値札)。系列の色を字に付けない */
  .endlabel {
    fill: var(--ink);
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  /* 記録の値は濃い塗り(根元は直角、上の端だけ角 4px。形は barPath) */
  .bar {
    fill: var(--s1);
  }
  /* 欠測の月の印: 灰の地に面の色の斜線(base.css の欠測の描き方と同じ向き) */
  .na-fill {
    fill: var(--missing);
  }
  .na-line {
    fill: none;
    stroke: var(--surface);
    stroke-width: 1;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 16px;
    margin: 8px 0 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .na-swatch {
    background-color: var(--missing);
    background-image: repeating-linear-gradient(135deg, transparent 0 2px, var(--surface) 2px 3px);
  }
  /* ハイコントラスト(forced-colors): 塗りが消えるので、記録の棒は文字の色、欠測は枠だけにする */
  @media (forced-colors: active) {
    .bar {
      fill: CanvasText;
    }
    .na-fill {
      fill: Canvas;
      stroke: CanvasText;
      stroke-dasharray: 2 2;
    }
    .na-line {
      stroke: none;
    }
    .grid,
    .base {
      stroke: CanvasText;
    }
  }
  .hit {
    fill: transparent;
  }
  /* 押すと値の表示を固定できるので、指のカーソルで押せることを示す */
  .col {
    cursor: pointer;
    /* フォーカス表示は下の .col:focus-visible .hit(帯の枠線)が担うので、g 要素の既定の枠は消す */
    outline: none;
  }
  .col.active .hit {
    fill: var(--select);
  }
  .col:focus-visible .hit {
    stroke: var(--accent);
    stroke-width: 2;
  }
  .tip {
    position: absolute;
    top: 4px;
    width: 200px;
    background: var(--surface);
    border: 1px solid var(--rule-strong);
    border-radius: var(--r-ctl);
    padding: 6px 10px;
    font-size: 0.75rem;
    display: flex;
    flex-direction: column;
    pointer-events: none;
  }
  .tip strong {
    font-size: 1rem;
  }
</style>
