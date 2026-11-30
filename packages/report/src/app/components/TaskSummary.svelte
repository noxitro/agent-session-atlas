<script lang="ts">
  // タスクのタブの先頭: 概況の「効いているか」と同じ形の要約(2 つの時間・比の 1 行・費用の目安)。
  // 数え方は「効いているか」のタスク単位と同じ関数(lib/task-effect.ts の taskEffectState・effectTimes・effectCost)で、同じ入力(集計したときのタスクの記録と全セッション)を渡す。
  // そのため、タスク単位で出すときは「効いているか」の値と食い違わない。タスク単位で出せない(比べられる完了タスクなどが下限に届かない)ときは、
  // 人手の推定と比を出さずに理由を 1 文で書き、AI が動いた時間と費用は、セッションが紐づいたタスクすべての分を出す(記録の値なので、件数で隠さない)。
  // 値は絞り込みに従わない(タスクの値は集計したときのもの)。
  // 管理ツールの XML に申告の時間(推定人手工数・実稼働時間)があれば、4 つの時間を 2 × 2 で並べる(人手: 申告 | LLM の推定、AI: 申告 | 記録)。
  // 時間の組と比の行は「効いているか」と同じ部品(EffectHours.svelte)で描く(申告の描き分け・棒の物差し・比の行の分け方も同じ)
  import Icon from './Icon.svelte';
  import Explain from './Explain.svelte';
  import EffectHours from './EffectHours.svelte';
  import { activeTotal, int } from '../../lib/format.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, hoursText } from '../../lib/effort-ratio.ts';
  import { COST_PARTIAL_SHORT, costPartial, costScopeShortText, costTally, perHourShortText, usdText } from '../../lib/cost.ts';
  import { EFFECT_ESTIMATE_NOTE, effectCost, effectTimes, effectTimesScopeText, linkedShare, taskEffectState, taskRangeWhyText, taskTabWhyText } from '../../lib/task-effect.ts';
  import { hasReported, reportedDefsText } from '../../lib/tasks.ts';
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
  const scopeText = $derived(times ? effectTimesScopeText(times, { shown: 0, included: st.mode === 'tasks' ? st.included : undefined }) : `AI が動いた時間は、セッションが紐づいたタスク ${int(tasks.summary.tasks)} 件すべての合計`);
</script>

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
        <p data-testid="task-summary-reported-defs">{reportedDefsText(rep)}</p>
      {/if}
    </Explain>
  </div>
  {#if why}<p class="why" data-testid="task-summary-why">{why}。</p>{/if}
  <div class="card">
    <div class="hero">
      <!-- 時間の組と比の行は、概況の「効いているか」と同じ部品(言葉・札・描き分け・棒の物差しを 1 か所に) -->
      <EffectHours id="task-summary" {times} aiHours={aiH} aiText={times ? hoursText(aiH) : activeTotal(aiMs)} aiTestid="task-summary-ai" rangeWhy={taskRangeWhyText(st.mode === 'tasks' ? st.rangeWhy : null)} {rep}>
        {#snippet scope()}
          <p class="times-of" data-testid="task-summary-times-of">{rep ? '「推定」と「記録」は、' : ''}{scopeText}(絞り込みに従いません)。{#if times?.human}{EFFECT_ESTIMATE_NOTE}。{/if}</p>
        {/snippet}
      </EffectHours>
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
  .times-of {
    margin: 10px 0 0;
    font-size: var(--fs-note);
    color: var(--ink-2);
    max-width: 60ch;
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
</style>
