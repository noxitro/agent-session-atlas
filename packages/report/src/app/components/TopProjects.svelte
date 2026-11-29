<script lang="ts">
  import Icon from './Icon.svelte';
  import type { Bucket } from '../../lib/aggregate.ts';
  import { duration, int, pathParts } from '../../lib/format.ts';
  import { hoursText } from '../../lib/effort-ratio.ts';

  // 概況の「プロジェクト上位 5」。判定があれば推定人手工数の多い順に、推定人手と AI の実働の 2 本の棒を同じ物差しで並べる。
  // 2 本の棒は、主役の枠と同じく、合計に入れた推定と実働の記録の両方があるセッション(集計の ratioBase)だけで数える(母集団をそろえる)。
  // そのセッションのあるプロジェクトが無ければ、実働時間の多い順に、実働の棒 1 本。
  // 名前を押すとそのプロジェクトで絞り込む(プロジェクト別の表の名前と同じ動き。もう一度押すと解除)
  let { rows, judged, current, onpick }: { rows: Bucket[]; judged: boolean; current: string; onpick: (project: string) => void } = $props();

  const TOP = 5;
  const H = 3_600_000;
  const byEffort = $derived(judged ? rows.filter((b) => b.ratioBase.sessions > 0) : []);
  const mode = $derived<'effort' | 'active'>(byEffort.length > 0 ? 'effort' : 'active');
  const top = $derived(
    mode === 'effort'
      ? [...byEffort].sort((a, b) => b.ratioBase.hours - a.ratioBase.hours || a.key.localeCompare(b.key)).slice(0, TOP)
      : [...rows].sort((a, b) => b.activeMs - a.activeMs || a.key.localeCompare(b.key)).slice(0, TOP),
  );
  const aiH = (b: Bucket): number => (mode === 'effort' ? b.ratioBase.activeMs : b.activeMs) / H;
  /** 物差しの最大(全行で同じ。推定の幅のひげの上端が収まるように) */
  const max = $derived(Math.max(0, ...top.flatMap((b) => (mode === 'effort' ? [b.ratioBase.hours, b.ratioBase.high, aiH(b)] : [aiH(b)]))) || 1);
  const pct = (v: number): number => Math.max(0, Math.min(100, (v / max) * 100));
  /** 棒の幅。0 より大きい値は、物差しに比べて小さくても 2px は描く(0 と、ごく小さい値を分ける) */
  const w = (v: number): string => (v > 0 ? `max(2px, ${pct(v)}%)` : '0');

  const projectHref = (key: string): string => `#project=${encodeURIComponent(key)}`;
  function pick(e: MouseEvent, key: string): void {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onpick(current === key ? '' : key);
  }
</script>

<section class="section" id="top-projects" aria-labelledby="top-projects-h" data-mode={mode} data-testid="top-projects">
  <div class="card">
    <div class="head">
      <h2 id="top-projects-h">プロジェクト上位 {TOP}</h2>
      {#if mode === 'active'}<span class="order">実働時間の多い順</span>{:else}<span class="order" data-testid="top-projects-scope">推定人手工数の多い順(推定と実働の記録の両方があるセッション)</span>{/if}
    </div>
    {#if top.length === 0}
      <p class="note">この条件のプロジェクトはありません。</p>
    {:else}
      {#if mode === 'effort'}
        <ul class="legend" aria-label="凡例">
          <li><span class="swatch est" aria-hidden="true"></span>人手でやった場合(LLM の推定)<span class="est-tag">推定</span></li>
          <li><span class="swatch rec-ai" aria-hidden="true"></span>AI の実働(記録)</li>
        </ul>
      {/if}
      <ol class="rows">
        {#each top as b (b.key)}
          <li class="row" class:current={current === b.key} data-project={b.key}>
            <div class="name">
              <a class="link" href={projectHref(b.key)} title={b.key} aria-current={current === b.key ? 'true' : undefined} onclick={(e) => pick(e, b.key)} data-testid="top-project-pick">{#each pathParts(b.label) as seg, i (i)}{#if i}<wbr />{/if}{seg}{/each}</a>
              {#if current === b.key}<span class="part">絞り込み中(もう一度押すと解除)</span>{/if}
            </div>
            <div class="bars" aria-hidden="true">
              {#if mode === 'effort'}<span class="track"><span class="bar est" style="width:{w(b.ratioBase.hours)}"></span><span class="whisker" style="left:{pct(b.ratioBase.low)}%;width:{pct(b.ratioBase.high) - pct(b.ratioBase.low)}%"></span></span>{/if}
              <span class="track"><span class="bar rec" style="width:{w(aiH(b))}"></span></span>
            </div>
            <span class="val">{#if mode === 'effort'}推定 {hoursText(b.ratioBase.hours)} / AI {hoursText(aiH(b))}{:else}{duration(b.activeMs, '—')}{/if}</span>
          </li>
        {/each}
      </ol>
      <details class="tableview">
        <summary class="disc"><Icon name="chevron" />表で見る</summary>
        <div class="table-scroll bare">
          <table class="ledger">
            <caption class="sr-only">プロジェクト上位 {TOP}({mode === 'effort' ? '推定人手工数の多い順。推定と実働の記録の両方があるセッション' : '実働時間の多い順'})</caption>
            <thead>
              <tr>
                <th scope="col">プロジェクト</th>
                {#if mode === 'effort'}<th scope="col" class="num">推定人手工数(LLM の推定)</th><th scope="col" class="num">AI の実働(同じセッション)</th><th scope="col" class="num" title="推定と実働の記録の両方があるセッション / 表示中のセッション">比べたセッション</th>{:else}<th scope="col" class="num">実働時間</th><th scope="col" class="num">セッション</th>{/if}
              </tr>
            </thead>
            <tbody>
              {#each top as b (b.key)}
                <tr>
                  <th scope="row" class="proj" title={b.key}>{b.label}</th>
                  {#if mode === 'effort'}<td class="num">{hoursText(b.ratioBase.hours)}</td><td class="num">{hoursText(b.ratioBase.activeMs / H)}</td><td class="num">{int(b.ratioBase.sessions)} / {int(b.sessions)}</td>{:else}<td class="num">{duration(b.activeMs, '—')}</td><td class="num">{int(b.sessions)}</td>{/if}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </details>
    {/if}
    <p class="more"><a href="#projects">すべてのプロジェクトを見る<Icon name="arrow-right" class="trail" /></a></p>
  </div>
</section>

<style>
  .card {
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: var(--pad-card);
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
  }
  .order {
    font-size: var(--fs-note);
    color: var(--ink-3);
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
  .rows {
    margin: 10px 0 0;
    padding: 0;
    list-style: none;
    display: grid;
    gap: 2px;
  }
  /* 名前 | 棒 | 値。狭い幅では名前を上の行に */
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'name val' 'bars bars';
    gap: 2px 12px;
    align-items: center;
    padding: 6px 0;
    border-bottom: 1px solid var(--rule);
  }
  .row:last-child {
    border-bottom: 0;
  }
  .name {
    grid-area: name;
    min-width: 0;
  }
  .link {
    display: inline-block;
    min-height: 24px;
    padding: 2px 0;
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  .row.current .link {
    font-weight: 600;
  }
  .part {
    display: block;
    font-size: var(--fs-note);
    color: var(--ink-3);
  }
  .bars {
    grid-area: bars;
    display: grid;
    /* 推定のひげ(高さ 10px)が下の棒に重ならない間 */
    gap: 4px;
  }
  .track {
    position: relative;
    display: block;
    height: 8px;
  }
  .bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    border-radius: 0 var(--r-bar) var(--r-bar) 0;
    transition: var(--bar-move);
  }
  .bar.rec {
    background: var(--s1);
  }
  .bar.est {
    background: var(--est-wash);
    border: 1px solid var(--s2);
    border-left: 0;
  }
  .val {
    grid-area: val;
    font-size: var(--fs-note);
    color: var(--ink);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  /* 推定の幅(low〜high)のひげ: 細い横線と両端の短い縦線(主役の枠の棒と同じ描き方) */
  .whisker {
    position: absolute;
    top: 50%;
    height: 10px;
    transform: translateY(-50%);
    border-left: 1.5px solid var(--s2);
    border-right: 1.5px solid var(--s2);
    transition:
      left var(--dur-bar) var(--ease-out),
      width var(--dur-bar) var(--ease-out);
  }
  .whisker::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    border-top: 1.5px solid var(--s2);
    transform: translateY(-50%);
  }
  /* ハイコントラスト(forced-colors): 記録は塗り、推定は破線の枠 */
  @media (forced-colors: active) {
    .bar,
    .whisker {
      forced-color-adjust: none;
    }
    .bar.rec {
      background: CanvasText;
    }
    .bar.est {
      background: Canvas;
      border: 1px dashed CanvasText;
    }
    .whisker,
    .whisker::before {
      border-color: CanvasText;
    }
  }
  .proj {
    font-weight: normal;
    overflow-wrap: anywhere;
  }
  .more {
    margin: 10px 0 0;
    font-size: 0.8125rem;
  }
  .more a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
  }
</style>
