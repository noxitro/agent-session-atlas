<script lang="ts">
  // タスクのタブの先頭: 概況の「効いているか」と同じ形の要約(2 つの時間・比の 1 行・費用の目安)。
  // 数え方は「効いているか」のタスク単位と同じ関数(lib/task-effect.ts の taskEffectState・effectTimes・effectCost)で、同じ入力(集計したときのタスクの記録と全セッション)を渡す。
  // そのため、タスク単位で出すときは「効いているか」の値と食い違わない。タスク単位で出せない(比べられる完了タスクなどが下限に届かない)ときは、
  // 人手の推定と比を出さずに理由を 1 文で書き、AI が動いた時間と費用は、セッションが紐づいたタスクすべての分を出す(記録の値なので、件数で隠さない)。
  // 値は絞り込みに従わない(タスクの値は集計したときのもの)。
  // 管理ツールの XML に申告の時間(推定人手工数・実稼働時間)があれば、4 つの時間を 2 × 2 で並べる(人手: 申告 | LLM の推定、AI: 申告 | 記録)。
  // 申告は作業者の入力で、記録とも LLM の推定とも違う区分(DESIGN.md の描き分け: 塗らない薄墨の枠と「申告」の札)。申告どうしの比は別の行に出し、1 つの点数にしない
  import Icon from './Icon.svelte';
  import Explain from './Explain.svelte';
  import { activeTotal, int } from '../../lib/format.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, SHORT_ACTIVE_TEXT, hoursRangeText, hoursText, plainRatioText, ratioRangeText, ratioText } from '../../lib/effort-ratio.ts';
  import { COST_PARTIAL_SHORT, costPartial, costScopeShortText, costTally, perHourShortText, usdText } from '../../lib/cost.ts';
  import { EFFECT_ESTIMATE_NOTE, effectCost, effectTimes, effectTimesScopeText, linkedShare, taskEffectState, taskRangeWhyText, taskTabWhyText } from '../../lib/task-effect.ts';
  import { hasReported, reportedWhyText, savedHoursText } from '../../lib/tasks.ts';
  import type { Aggregate } from '../../lib/aggregate.ts';
  import type { SessionSummary, TasksReport } from '../../lib/types.ts';

  let { tasks, allSessions, agg, judged }: { tasks: TasksReport; allSessions: readonly SessionSummary[]; agg: Aggregate; judged: boolean } = $props();

  const H = 3_600_000;
  const st = $derived(taskEffectState(tasks, allSessions));
  /** タスク単位のときの 2 つの時間と比(効いているか と同じ関数。セッション単位の値は使わない) */
  const times = $derived(st.mode === 'tasks' ? effectTimes(st, agg.overall, judged) : null);
  const cost = $derived(st.mode === 'tasks' ? effectCost(st, [], allSessions, tasks) : null);
  /** タスク単位で出せないときの費用: セッションが紐づいたタスクすべての分(AI が動いた時間と同じ母集団) */
  const linkedCost = $derived(costTally(allSessions, linkedShare(tasks)));
  const tally = $derived(cost ? cost.tally : linkedCost);
  const why = $derived(taskTabWhyText(st));
  const aiMs = $derived(times ? (times.aiMs ?? 0) : tasks.summary.aiActiveMsAll);
  const aiH = $derived(aiMs / H);
  /** 申告の時間(版 24 からの埋め込みで、どれかのタスクに申告があるときだけ)。合計は、2 つの申告がそろった完了タスクだけ */
  const rep = $derived(hasReported(tasks) ? tasks.summary.reported! : null);
  const repOn = $derived(rep != null && rep.tasks > 0);
  const repWhy = $derived(rep ? reportedWhyText(rep) : '');
  /** 棒の物差し: 母集団の違う値を同じ物差しに並べないよう、LLM の推定と記録の組と、申告の組で別に取る */
  const scale = $derived(times?.human ? Math.max(times.human.high ?? 0, times.human.hours, aiH) || 1 : 1);
  const repScale = $derived(repOn && rep ? Math.max(rep.estimateHours, rep.actualHours) || 1 : 1);
  const pct = (v: number, m: number): number => Math.max(0, Math.min(100, (v / m) * 100));
  const w = (v: number, m: number): string => (v > 0 ? `max(2px, ${pct(v, m)}%)` : '0');
  const parts = (t: string): { t: string; num: boolean }[] =>
    t
      .split(/([\d,.]+)/)
      .filter(Boolean)
      .map((x) => ({ t: x, num: /^[\d,.]+$/.test(x) }));
  const scopeText = $derived(times ? effectTimesScopeText(times, { shown: 0, included: st.mode === 'tasks' ? st.included : undefined }) : `AI が動いた時間は、セッションが紐づいたタスク ${int(tasks.summary.tasks)} 件すべての合計`);
</script>

{#snippet big(t: string)}
  {#each parts(t) as p, i (i)}<span class={p.num ? 'num' : 'unit'}>{p.t}</span>{/each}
{/snippet}

<section class="section" id="task-effect" aria-labelledby="task-effect-h" data-testid="task-summary" data-mode={st.mode} data-reported={rep ? 'on' : 'off'}>
  <div class="section-head explained">
    <h2 id="task-effect-h">タスクの効果</h2>
    {#if times}
      <p data-testid="task-summary-lead">完了した比べられるタスクの合計です(集計したときの値)。</p>
    {:else}
      <p data-testid="task-summary-lead">セッションが紐づいたタスクすべての、AI が動いた時間と費用です(集計したときの値)。</p>
    {/if}
    <Explain of="タスクの効果" testid="task-summary-explain">
      <p>数え方は<a href="#effect">効いているか</a>のタスク単位と同じで、値は集計したときのもの(上の絞り込みに従いません)。「人手でやった場合(LLM の推定)」は紐づいたセッションの推定人手工数の合計、「AI が動いた時間(記録)」は同じセッションの実働の合計です。完了した比べられるタスクが下限({int(tasks.summary.ratioMin)} 件)に届かないとき、そのタスクに数える推定と実働の記録の両方があるセッションが {int(EFFORT_RATIO_MIN_SESSIONS)} 件に届かないときは、人手の推定と比を出さず、AI が動いた時間と費用はセッションが紐づいたタスクすべての分を出します。</p>
      {#if rep}
        <p data-testid="task-summary-reported-defs">「申告」の札の値は、作業者が管理ツールに入れた時間で、記録でも LLM の推定でもありません。「人手でやった場合(申告)」は推定人手工数(AI を使わずに人がやった場合の見込み)、「AI を使って終えるまで(申告)」は実稼働時間です。合計と比(推定人手工数(申告)÷ 実稼働時間(申告))と浮いた時間(その差)は、セッションが紐づいた完了タスクのうち、2 つの申告がそろったものだけで数え、そのタスクが下限({int(rep.min)} 件)に届かなければ比を出しません。片方だけのタスクは比べません(推定人手工数の申告 {int(rep.withEstimate)} 件・実稼働時間の申告 {int(rep.withActual)} 件)。申告と LLM の推定は、同じタスクでの合計を並べるだけで、差を 1 つの点数にしません。</p>
      {/if}
    </Explain>
  </div>
  {#if why}<p class="why" data-testid="task-summary-why">{why}。</p>{/if}
  <div class="card">
    <div class="hero">
      <div class="times" class:four={rep != null}>
        {#if rep}
          <div class="time" data-testid="task-summary-time-reported-human">
            <span class="time-k"><span class="swatch dec" aria-hidden="true"></span>人手でやった場合(申告)<span class="dec-tag">申告</span></span>
            {#if repOn}
              <span class="time-v" data-testid="task-summary-reported-human">{@render big(hoursText(rep.estimateHours))}</span>
              <span class="time-sub" data-testid="task-summary-reported-n">申告がそろった完了タスク {int(rep.tasks)} 件</span>
              <span class="track" aria-hidden="true"><span class="bar dec" style="width:{w(rep.estimateHours, repScale)}"></span></span>
            {:else}
              <span class="time-v off" data-testid="task-summary-reported-human">—</span>
              <span class="time-sub off">{repWhy}</span>
            {/if}
          </div>
        {/if}
        <div class="time">
          <span class="time-k"><span class="swatch est" aria-hidden="true"></span>人手でやった場合(LLM の推定)<span class="est-tag">推定</span></span>
          {#if times?.human}
            <span class="time-v" data-testid="task-summary-human">{@render big(hoursText(times.human.hours))}</span>
            {#if times.human.low != null && times.human.high != null}
              <span class="time-sub" data-testid="task-summary-human-range">幅 {hoursRangeText(times.human.low, times.human.high)}</span>
            {:else}
              <span class="time-sub off">{taskRangeWhyText(st.mode === 'tasks' ? st.rangeWhy : null) || '幅は出していません'}</span>
            {/if}
            <span class="track" aria-hidden="true">
              <span class="bar est" style="width:{w(times.human.hours, scale)}"></span>
              {#if times.human.low != null && times.human.high != null}<span class="whisker" style="left:{pct(times.human.low, scale)}%;width:{pct(times.human.high, scale) - pct(times.human.low, scale)}%"></span>{/if}
            </span>
          {:else}
            <span class="time-v off" data-testid="task-summary-human">—</span>
          {/if}
        </div>
        {#if rep}
          <div class="time" data-testid="task-summary-time-reported-actual">
            <span class="time-k"><span class="swatch dec" aria-hidden="true"></span>AI を使って終えるまで(申告)<span class="dec-tag">申告</span></span>
            {#if repOn}
              <span class="time-v" data-testid="task-summary-reported-actual">{@render big(hoursText(rep.actualHours))}</span>
              <span class="time-sub">申告がそろった完了タスク {int(rep.tasks)} 件</span>
              <span class="track" aria-hidden="true"><span class="bar dec" style="width:{w(rep.actualHours, repScale)}"></span></span>
            {:else}
              <span class="time-v off" data-testid="task-summary-reported-actual">—</span>
            {/if}
          </div>
        {/if}
        <div class="time">
          <span class="time-k"><span class="swatch rec-ai" aria-hidden="true"></span>AI が動いた時間(記録)</span>
          <span class="time-v" data-testid="task-summary-ai">{@render big(times ? hoursText(aiH) : activeTotal(aiMs))}</span>
          {#if times?.human}<span class="track" aria-hidden="true"><span class="bar rec" style="width:{w(aiH, scale)}"></span></span>{/if}
        </div>
      </div>
      <p class="times-of" data-testid="task-summary-times-of">{rep ? '「推定」と「記録」は、' : ''}{scopeText}(絞り込みに従いません)。{#if times?.human}{EFFECT_ESTIMATE_NOTE}。{/if}</p>
      {#if repOn && rep}
        <!-- 申告どうしの比と浮いた時間(何と何で割ったかを言葉で。LLM の推定の比とは別の行) -->
        <p class="ratio" data-testid="task-summary-reported-ratio-line">
          <span class="ratio-k">推定人手工数(申告)÷ 実稼働時間(申告)</span>
          <span class="ratio-v"><strong data-testid="task-summary-reported-ratio">{plainRatioText(rep.ratio)}</strong></span>
          {#if rep.ratio == null}<span class="ratio-why" data-testid="task-summary-reported-why">{repWhy}</span>{/if}
          <span class="ratio-saved">浮いた時間(申告)<strong data-testid="task-summary-reported-saved">{savedHoursText(rep.savedHours)}</strong></span>
        </p>
      {/if}
      {#if times?.ratio != null}
        <p class="ratio" data-testid="task-summary-ratio-line">
          <a class="ratio-k" href="glossary.html#human-vs-ai">推定人手工数(LLM の推定)÷ AI の実働(記録)</a>
          <span class="ratio-v"><strong data-testid="task-summary-ratio">{ratioText(times.ratio)}</strong>{#if times.range}<span class="ratio-range">({ratioRangeText(times.range)})</span>{/if}</span>
          {#if times.short}<span class="warn-mark" data-testid="task-summary-ratio-short"><Icon name="warn" /><span><span class="sr-only">注意: </span>{SHORT_ACTIVE_TEXT}</span></span>{/if}
        </p>
      {/if}
      {#if rep && rep.pairTasks > 0}
        <!-- 人手の 2 つ(申告と LLM の推定)を、両方を出せる同じタスクで並べる(差を点数にしない) -->
        <p class="pair" data-testid="task-summary-pair">
          人手を申告と LLM の推定の両方で出せる完了タスク {int(rep.pairTasks)} 件では、申告 <strong data-testid="task-summary-pair-reported">{hoursText(rep.pairReportedHours)}</strong>・LLM の推定 <strong data-testid="task-summary-pair-llm">{hoursText(rep.pairLlmHours)}</strong>
        </p>
      {/if}
    </div>
    <div class="facts">
      <div class="fact">
        <a class="fk" href="glossary.html#ai-cost">AI の費用(定価換算の目安)</a>
        <span class="fv" class:off={tally.usd == null} data-testid="task-summary-cost">{tally.usd == null ? '記録なし' : usdText(tally.usd)}</span>
        <span class="fn"
          >{costScopeShortText(tally, int)}({cost ? '比べられる完了タスクの分' : 'セッションが紐づいたタスクすべての分'}。タスクの数で等分){#if costPartial(tally)}。<span class="warn-mark" data-testid="task-summary-cost-partial"><Icon name="warn" /><span><span class="sr-only">注意: </span>{COST_PARTIAL_SHORT}</span></span>{/if}</span
        >
      </div>
      {#if cost}
        <div class="fact">
          <span class="fk">推定人手 1 時間あたりの AI の費用</span>
          <span class="fv" class:off={cost.perHour.perHour == null} data-testid="task-summary-cost-per-hour">{usdText(cost.perHour.perHour)}</span>
          <span class="fn">{perHourShortText(cost.perHour, int)}{#if cost.perHour.perHour != null}(タスクの数で等分){/if}</span>
        </div>
      {/if}
    </div>
  </div>
</section>

<style>
  .why {
    margin: -4px 0 8px;
    font-size: var(--fs-table);
    color: var(--ink-2);
    max-width: 120ch;
  }
  /* 概況の「効いているか」の枠と同じ作法(面 1 枚。広い幅は左に 2 つの時間、右に費用の欄。狭い幅は縦に積む) */
  .card {
    container-type: inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 16px 32px;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: 16px 24px 12px;
  }
  @media (min-width: 1000px) {
    .card {
      grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
    }
  }
  .hero {
    container-type: inline-size;
    min-width: 0;
  }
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
  }
  .time + .time {
    margin-top: 12px;
  }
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
    .time-v .num {
      font-size: min(var(--fs-hero), 12.5cqi);
    }
  }
  .time-k {
    align-self: end;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .time-v {
    display: block;
    font-weight: 600;
    line-height: 1.1;
    white-space: nowrap;
  }
  .time-v .num {
    font-size: min(var(--fs-hero), 20cqi);
    letter-spacing: -0.02em;
  }
  .time-v .unit {
    font-size: var(--fs-field);
  }
  .time-v.off {
    font-size: var(--fs-metric);
    color: var(--ink-3);
    line-height: 1.25;
  }
  .time-sub {
    grid-row: 3;
    font-size: var(--fs-table);
    font-weight: 600;
    color: var(--ink-2);
    font-variant-numeric: tabular-nums;
  }
  .time-sub.off {
    font-size: var(--fs-note);
    font-weight: 400;
    color: var(--ink-3);
  }
  .track {
    grid-row: 4;
    position: relative;
    display: block;
    height: 8px;
    margin-top: 6px;
  }
  .bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    border-radius: 0 var(--r-bar) var(--r-bar) 0;
  }
  .bar.rec {
    background: var(--s1);
  }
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
  .whisker {
    position: absolute;
    top: 50%;
    height: 12px;
    transform: translateY(-50%);
    border-left: 1.5px solid var(--s2);
    border-right: 1.5px solid var(--s2);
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
  .times-of {
    margin: 10px 0 0;
    font-size: var(--fs-note);
    color: var(--ink-2);
    max-width: 60ch;
  }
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
  .ratio + .ratio {
    margin-top: 4px;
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
  /* 費用の小さな欄(縦の 1px の線で区切る。カードを入れ子にしない) */
  .facts {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(13em, 1fr));
    align-content: start;
    gap: 8px 0;
    min-width: 0;
    border-top: 1px solid var(--rule);
    padding-top: 12px;
  }
  @media (min-width: 1000px) {
    .facts {
      border-top: 0;
      padding-top: 0;
    }
  }
  .fact {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    padding: 0 14px 4px 0;
  }
  .fact + .fact {
    padding-left: 14px;
    border-left: 1px solid var(--rule);
  }
  .fk {
    display: inline-flex;
    align-items: center;
    min-height: 20px;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  a.fk {
    width: fit-content;
    min-height: 24px;
    text-decoration-color: var(--rule-strong);
  }
  a.fk:hover {
    color: var(--accent);
  }
  .fv {
    font-size: 1.125rem;
    font-weight: 600;
    line-height: 1.3;
  }
  .fv.off {
    color: var(--ink-3);
  }
  .fn {
    font-size: var(--fs-note);
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }
  .warn-mark {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    color: var(--warn);
  }
  .ratio .warn-mark {
    font-size: var(--fs-note);
  }
  .warn-mark :global(svg.icon) {
    align-self: center;
    flex: none;
  }
  @media (max-width: 720px) {
    .card {
      padding: 16px 16px 12px;
    }
    .fact + .fact {
      padding-left: 0;
      border-left: 0;
      border-top: 1px solid var(--rule);
      padding-top: 6px;
    }
  }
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
