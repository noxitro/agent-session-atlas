<script lang="ts">
  // 主役の組(時間の組と、その下の比の行)。概況の「効いているか」とタスクのタブの「タスクの効果」で共有する
  // (数え方は呼ぶ側が lib/task-effect.ts の同じ関数で決め、ここは言葉・札・描き分け・棒の物差しを 1 か所に持つ)。
  // 申告(管理ツールの XML の推定人手工数・実稼働時間)を渡すと、4 つの時間を 2 × 2 に並べる(上の段が人手: 申告 | LLM の推定、下の段が AI: 申告 | 記録)。
  // 申告は作業者の入力で、記録とも LLM の推定とも違う区分(DESIGN.md の描き分け: 塗らない薄墨の枠と「申告」の札)。
  // 棒の物差しは、LLM の推定と記録の組と、申告の組で別に取る(母集団が違う値を同じ物差しに並べない)。
  // 比の行は、申告どうし(推定人手工数(申告)÷ 実稼働時間(申告)と浮いた時間)と LLM の推定(推定人手工数 ÷ AI の実働)を別の行にし、1 つの点数にしない。
  // 組と比の行の間には、呼ぶ側の 1 行(何の合計か・人手の推定を出さない理由)を置く(scope)
  import type { Snippet } from 'svelte';
  import Icon from './Icon.svelte';
  import { int } from '../../lib/format.ts';
  import { SHORT_ACTIVE_TEXT, hoursRangeText, hoursText, plainRatioText, ratioRangeText, ratioText } from '../../lib/effort-ratio.ts';
  import { reportedWhyText, savedHoursText } from '../../lib/tasks.ts';
  import { EFFECT_RATIO_LABEL_QUALIFIED, EFFECT_REPORTED_RATIO_LABEL, EFFECT_TIME_LABELS as L, type EffectTimes } from '../../lib/task-effect.ts';
  import type { ReportedSummary } from '../../lib/types.ts';

  let {
    id,
    times,
    aiHours,
    aiText,
    aiOff = false,
    aiTestid,
    humanOff = '—',
    rangeWhy,
    rep = null,
    ratioLabel = EFFECT_RATIO_LABEL_QUALIFIED,
    pair = true,
    scope,
  }: {
    /** data-testid の頭(effect / task-summary) */
    id: string;
    /** LLM の推定と記録の 2 つの時間と比(人手の推定を出さないときは human が null。タスクのタブで出さないときは null) */
    times: Pick<EffectTimes, 'human' | 'ratio' | 'range' | 'short'> | null;
    /** AI が動いた時間(時間。棒の物差し) */
    aiHours: number;
    /** AI が動いた時間の値の書き方(呼ぶ側の単位で決める) */
    aiText: string;
    aiOff?: boolean;
    aiTestid: string;
    /** 人手の推定を出さないときの値(「—」「未判定」) */
    humanOff?: string;
    /** 推定の幅を出さないときの 1 文 */
    rangeWhy: string;
    /** 申告の時間(どれかのタスクに申告があるときだけ。あれば 2 × 2) */
    rep?: ReportedSummary | null;
    ratioLabel?: string;
    /** 人手を申告と LLM の推定の両方で出せるタスクの合計の 1 行を出すか */
    pair?: boolean;
    scope?: Snippet;
  } = $props();

  const human = $derived(times?.human ?? null);
  /** 申告がそろった完了タスクがあるか(無ければ申告の値は「—」と理由) */
  const repOn = $derived(rep != null && rep.tasks > 0);
  const repWhy = $derived(rep ? reportedWhyText(rep) : '');
  /** 棒の物差し: LLM の推定と記録の組(推定の幅の上端が収まるように)と、申告の組で別に取る */
  const scale = $derived(human ? Math.max(human.high ?? 0, human.hours, aiHours) || 1 : 1);
  const repScale = $derived(repOn && rep ? Math.max(rep.estimateHours, rep.actualHours) || 1 : 1);
  const pct = (v: number, m: number): number => Math.max(0, Math.min(100, (v / m) * 100));
  /** 棒の幅。0 より大きい値は、物差しに比べて小さくても 2px は描く(0 と、ごく小さい値を分ける) */
  const w = (v: number, m: number): string => (v > 0 ? `max(2px, ${pct(v, m)}%)` : '0');
  /** 値を数と単位に分ける(単位は 1 段小さい字で、数を主役の大きさにする) */
  const parts = (t: string): { t: string; num: boolean }[] =>
    t
      .split(/([\d,.]+)/)
      .filter(Boolean)
      .map((x) => ({ t: x, num: /^[\d,.]+$/.test(x) }));
</script>

{#snippet big(t: string)}
  {#each parts(t) as p, i (i)}<span class={p.num ? 'num' : 'unit'}>{p.t}</span>{/each}
{/snippet}

<!-- 各列は 項目名・値・幅(申告は件数)・細い棒 の 4 段で、横に並べたときは段をそろえる(subgrid) -->
<div class="times" class:four={rep != null} data-testid="{id}-times">
  {#if rep}
    <div class="time" data-testid="{id}-time-reported-human">
      <span class="time-k"><span class="swatch dec" aria-hidden="true"></span>{L.reportedHuman}<span class="dec-tag">申告</span></span>
      {#if repOn}
        <span class="time-v" data-testid="{id}-reported-human">{@render big(hoursText(rep.estimateHours))}</span>
        <span class="time-sub" data-testid="{id}-reported-n">申告がそろった完了タスク {int(rep.tasks)} 件</span>
        <span class="track" aria-hidden="true"><span class="bar dec" style="width:{w(rep.estimateHours, repScale)}"></span></span>
      {:else}
        <span class="time-v off" data-testid="{id}-reported-human">—</span>
        <span class="time-sub off">{repWhy}</span>
      {/if}
    </div>
  {/if}
  <div class="time" data-testid="{id}-time-human">
    <span class="time-k"><span class="swatch est" aria-hidden="true"></span>{L.human}<span class="est-tag">推定</span></span>
    {#if human}
      <span class="time-v" data-testid="{id}-human">{@render big(hoursText(human.hours))}</span>
      {#if human.low != null && human.high != null}
        <span class="time-sub" data-testid="{id}-human-range">幅 {hoursRangeText(human.low, human.high)}</span>
      {:else}
        <span class="time-sub off" data-testid="{id}-ratio-range-why">{rangeWhy || '幅は出していません'}</span>
      {/if}
      <span class="track" aria-hidden="true">
        <span class="bar est" style="width:{w(human.hours, scale)}"></span>
        {#if human.low != null && human.high != null}<span class="whisker" style="left:{pct(human.low, scale)}%;width:{pct(human.high, scale) - pct(human.low, scale)}%"></span>{/if}
      </span>
    {:else}
      <span class="time-v off" data-testid="{id}-human">{humanOff}</span>
    {/if}
  </div>
  {#if rep}
    <div class="time" data-testid="{id}-time-reported-actual">
      <span class="time-k"><span class="swatch dec" aria-hidden="true"></span>{L.reportedActual}<span class="dec-tag">申告</span></span>
      {#if repOn}
        <span class="time-v" data-testid="{id}-reported-actual">{@render big(hoursText(rep.actualHours))}</span>
        <span class="time-sub">申告がそろった完了タスク {int(rep.tasks)} 件</span>
        <span class="track" aria-hidden="true"><span class="bar dec" style="width:{w(rep.actualHours, repScale)}"></span></span>
      {:else}
        <span class="time-v off" data-testid="{id}-reported-actual">—</span>
      {/if}
    </div>
  {/if}
  <div class="time" data-testid="{id}-time-ai">
    <span class="time-k"><span class="swatch rec-ai" aria-hidden="true"></span>{L.ai}</span>
    <span class="time-v" class:off={aiOff} data-testid={aiTestid}>{@render big(aiText)}</span>
    {#if human}<span class="track" aria-hidden="true"><span class="bar rec" style="width:{w(aiHours, scale)}"></span></span>{/if}
  </div>
</div>

{@render scope?.()}

{#if repOn && rep}
  <!-- 申告どうしの比と浮いた時間(何と何で割ったかを言葉で。LLM の推定の比とは別の行。「約」を付けない) -->
  <p class="ratio" data-testid="{id}-reported-ratio-line">
    <span class="ratio-k">{EFFECT_REPORTED_RATIO_LABEL}</span>
    <span class="ratio-v"><strong data-testid="{id}-reported-ratio">{plainRatioText(rep.ratio)}</strong></span>
    {#if rep.ratio == null}<span class="ratio-why" data-testid="{id}-reported-why">{repWhy}</span>{/if}
    <span class="ratio-saved">浮いた時間(申告)<strong data-testid="{id}-reported-saved">{savedHoursText(rep.savedHours)}</strong></span>
  </p>
{/if}
{#if times?.ratio != null}
  <!-- LLM の推定の比は小さな 1 行(項目名は用語の説明へのリンク)。AI の実働が短いときは、同じ行に注意 -->
  <p class="ratio" data-testid="{id}-ratio-line">
    <a class="ratio-k" href="glossary.html#human-vs-ai">{ratioLabel}</a>
    <span class="ratio-v"><strong data-testid="{id}-ratio">{ratioText(times.ratio)}</strong>{#if times.range}<span class="ratio-range">(<span data-testid="{id}-ratio-range">{ratioRangeText(times.range)}</span>)</span>{/if}</span>
    {#if times.short}
      <span class="warn-mark" data-testid="{id}-ratio-short"><Icon name="warn" /><span><span class="sr-only">注意: </span>{SHORT_ACTIVE_TEXT}</span></span>
    {/if}
  </p>
{/if}
{#if pair && rep && rep.pairTasks > 0}
  <!-- 人手の 2 つ(申告と LLM の推定)を、両方を出せる同じタスクで並べる(差を点数にしない) -->
  <p class="pair" data-testid="{id}-pair">
    人手を申告と LLM の推定の両方で出せる完了タスク {int(rep.pairTasks)} 件では、申告 <strong data-testid="{id}-pair-reported">{hoursText(rep.pairReportedHours)}</strong>・LLM の推定 <strong data-testid="{id}-pair-llm">{hoursText(rep.pairLlmHours)}</strong>
  </p>
{/if}

<style>
  /* 時間の組。置き場(呼ぶ側の .hero。container-type: inline-size)の幅で、横に並べるか縦に積むかを決める */
  .times {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px 24px;
  }
  .time {
    display: grid;
    grid-template-rows: subgrid;
    grid-row: span 4;
    min-width: 0;
    /* container-type を付けない(包含のある要素は subgrid にならず、段がそろわない)。字の大きさは置き場の幅で抑える */
  }
  /* 縦に積むときは、時間の間を空ける */
  .time + .time {
    margin-top: 12px;
  }
  /* 横に並べるのは、置き場が 2 つの値を主役に近い大きさで置ける幅のとき(列の幅は px で決める。em は列の字の大きさで変わるため) */
  @container (min-width: 340px) {
    .times {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .time + .time {
      margin-top: 0;
    }
    /* 申告があるときは 2 × 2(上の段が人手、下の段が AI)。下の段の上を空ける */
    .times.four .time:nth-child(n + 3) {
      margin-top: 12px;
    }
    /* 横に並べたときの値の字は、列の半分の幅で抑える */
    .time-v .num {
      font-size: min(var(--fs-hero), 12.5cqi);
    }
  }
  .time-k {
    align-self: end;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  /* この画面でいちばん大きい字(主役の組は 1 画面に 1 つ)。数を主役の大きさに、単位を 1 段小さく。等幅数字にしない */
  .time-v {
    display: block;
    font-weight: 600;
    line-height: 1.1;
    white-space: nowrap;
  }
  /* 縦に積むときは、列の幅で抑える(数と単位の間は改行しないので、はみ出さないように) */
  .time-v .num {
    font-size: min(var(--fs-hero), 20cqi);
    letter-spacing: -0.02em;
  }
  .time-v .unit {
    font-size: var(--fs-field);
    letter-spacing: 0;
  }
  /* 値の無いときの「—」「未判定」「記録なし」は、主役の大きさにしない(空の値を大きな字で見せない) */
  .time-v.off {
    font-size: var(--fs-metric);
    color: var(--ink-3);
    line-height: 1.25;
  }
  .time-v.off :is(.num, .unit) {
    font-size: inherit;
  }
  .time-sub {
    grid-row: 3;
    font-size: var(--fs-table);
    font-weight: 600;
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }
  /* 幅を出さないときの理由(幅の場所に、幅より 1 段弱く) */
  .time-sub.off {
    font-size: var(--fs-note);
    font-weight: 400;
    color: var(--ink-3);
  }
  /* 細い棒(値の字は繰り返さない)。値の段がそろうよう、4 段目に置く */
  .track {
    grid-row: 4;
    position: relative;
    display: block;
    height: 8px;
    margin-top: 6px;
  }
  /* 棒の根元は直角、値の側の端だけ角を丸める */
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
  /* 推定: 淡い塗りと、推定の色の細い線(淡い塗りだけでは地との差が小さいため) */
  .bar.est {
    background: var(--est-wash);
    border: 1px solid var(--s2);
    border-left: 0;
  }
  /* 申告: 塗らずに薄墨の 2px の実線の枠(記録・推定・欠測のどれとも違う。DESIGN.md の描き分け) */
  .bar.dec {
    background: var(--surface);
    border: 2px solid var(--ink-2);
    border-left: 0;
  }
  /* 推定の幅(low〜high)のひげ: 細い横線と両端の短い縦線 */
  .whisker {
    position: absolute;
    top: 50%;
    height: 12px;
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
  /* 比の小さな行: 上の 1px の線で区切り、項目名・墨の値・幅と、要るときは注意を 1 行に */
  .ratio {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 8px;
    margin: 10px 0 0;
    padding-top: 6px;
    border-top: 1px solid var(--rule);
    max-width: 60ch;
    font-size: var(--fs-table);
  }
  .ratio + .ratio {
    margin-top: 4px;
  }
  .ratio-k {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    color: var(--ink-2);
    text-decoration-color: var(--rule-strong);
  }
  a.ratio-k:hover {
    color: var(--accent);
  }
  .ratio-v {
    white-space: nowrap;
  }
  .ratio-v strong {
    font-size: var(--fs-body);
    font-weight: 600;
    color: var(--ink);
  }
  .ratio-range {
    color: var(--ink-2);
  }
  .ratio-why,
  .ratio-saved {
    color: var(--ink-2);
    font-size: var(--fs-note);
  }
  .ratio-saved strong {
    margin-left: 6px;
    font-weight: 600;
    color: var(--ink);
  }
  .pair {
    margin: 6px 0 0;
    max-width: 60ch;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .pair strong {
    font-weight: 600;
    color: var(--ink);
    white-space: nowrap;
  }
  /* 注意(AI の実働が短い)。印 + 言葉 + warn の色。良し悪しの色は付けない */
  .warn-mark {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    color: var(--warn);
    font-size: var(--fs-note);
  }
  .warn-mark :global(svg.icon) {
    align-self: center;
    flex: none;
  }
  /* ハイコントラスト(forced-colors): 塗りが消えるので、記録は塗り、推定は破線の枠、申告は 2px の実線の枠で描く */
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
    .bar.dec {
      background: Canvas;
      border: 2px solid CanvasText;
    }
    .whisker,
    .whisker::before {
      border-color: CanvasText;
    }
  }
</style>
