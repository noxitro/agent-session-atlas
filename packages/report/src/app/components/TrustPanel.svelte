<script lang="ts">
  // 概況の「信じてよいか」: 上の 3 つの問いの数字が、どれだけの記録と判定に支えられているかを 1 行ずつ並べる。
  // 良し悪しの色は付けない(下限に届かないときだけ、注意の印と言葉と warn の色)。値はどれも上の節と同じ計算から
  import Icon from './Icon.svelte';
  import type { Aggregate } from '../../lib/aggregate.ts';
  import { int, percent } from '../../lib/format.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, hoursShareText } from '../../lib/effort-ratio.ts';
  import { judgmentOrigins, judgmentOriginText } from '../../lib/judgment-labels.ts';
  import { LINK_SOURCE_LABEL, linkTaskIds } from '../../lib/tasks.ts';
  import type { EffectCost } from '../../lib/task-effect.ts';
  import type { TurnAggregate } from '../../lib/turns.ts';
  import { VERDICT_RATE_MIN_TURNS, workDecided, type VerdictAggregate } from '../../lib/verdicts.ts';
  import type { ReportData, SessionSummary, TaskLinkSource, TasksReport } from '../../lib/types.ts';

  let {
    agg,
    sessions,
    scoped,
    judged,
    meta,
    turns,
    verdicts = null,
    cost,
    tasks = null,
  }: {
    agg: Aggregate;
    /** 絞り込み後のセッション */
    sessions: readonly SessionSummary[];
    /** 集計対象のセッション(タスクの紐づけの割合の分母。タスクの値は絞り込みに従わないので) */
    scoped: readonly SessionSummary[];
    judged: boolean;
    meta: ReportData['judgments'];
    turns: TurnAggregate;
    verdicts?: VerdictAggregate | null;
    /** 主役の枠の費用(母集団は主役と同じ) */
    cost: EffectCost;
    tasks?: TasksReport | null;
  } = $props();

  const o = $derived(agg.overall);
  const H = 3_600_000;
  const noActive = $derived(Math.max(0, o.sessions - o.sessionsWithActive));
  const coverWarn = $derived(!judged || o.judgedSessions === 0 ? '未判定のため、推定人手工数を使う値(比・推定人手 1 時間あたりの費用)は出ていません' : o.ratioBase.sessions < EFFORT_RATIO_MIN_SESSIONS ? `推定と実働の記録の両方があるセッションが ${int(o.ratioBase.sessions)} 件で、比の下限 ${int(EFFORT_RATIO_MIN_SESSIONS)} 件に届きません` : '');
  const vWork = $derived(verdicts ? workDecided(verdicts.total) : 0);
  const verdictWarn = $derived(verdicts && vWork < VERDICT_RATE_MIN_TURNS ? `判定できた作業の依頼が ${int(vWork)} 件で、採用率の下限 ${int(VERDICT_RATE_MIN_TURNS)} 件に届きません` : '');
  const aiuWarn = $derived(cost.perHour.why === 'few' ? `推定人手工数と AIU の記録の両方があるセッションが ${int(cost.perHour.sessions)} 件で、1 時間あたりの費用の下限 ${int(cost.perHour.min)} 件に届きません` : '');
  const provenance = $derived(judgmentOriginText(judgmentOrigins(sessions), meta));
  /** タスクの紐づけ: 集計対象のうちタスクに紐づいたセッションと、紐づけの出所ごとの数(どのタスクでもない、も手動の紐づけとして数える) */
  const link = $derived.by(() => {
    if (!tasks) return null;
    let linked = 0;
    const by: Record<TaskLinkSource, number> = { machine: 0, llm: 0, manual: 0 };
    for (const s of scoped) {
      const l = tasks.links[s.id];
      if (!l) continue;
      by[l.source] = (by[l.source] ?? 0) + 1;
      if (linkTaskIds(l).length > 0) linked++;
    }
    const src = (Object.keys(LINK_SOURCE_LABEL) as TaskLinkSource[]).map((k) => `${LINK_SOURCE_LABEL[k]} ${int(by[k])}`).join('・');
    return { linked, src };
  });
  const taskWarn = $derived(tasks && tasks.summary.included < tasks.summary.ratioMin ? `比べられる完了タスクが ${int(tasks.summary.included)} 件で、下限 ${int(tasks.summary.ratioMin)} 件に届きません` : '');
</script>

<section class="section" id="trust" aria-labelledby="trust-h" data-testid="trust">
  <div class="section-head">
    <h2 id="trust-h">信じてよいか</h2>
    <p>上の数字が、どれだけの記録と判定に支えられているかです。下限に届かないものには注意の印を付けます。</p>
  </div>
  <div class="table-scroll">
    <table class="ledger" data-testid="trust-table" aria-labelledby="trust-h">
      <thead>
        <tr>
          <th scope="col">項目</th>
          <th scope="col">値</th>
          <th scope="col">補足</th>
        </tr>
      </thead>
      <tbody>
        <tr data-testid="trust-cover">
          <th scope="row">推定人手工数の判定が覆う範囲</th>
          <td class="v">{#if judged && meta.items > 0}判定済み {int(o.judgedSessions)} / {int(o.sessions)} セッション({percent(o.judgedSessions, o.sessions)}){:else}<span class="missing-value">未判定</span>{/if}</td>
          <td>
            {#if judged && meta.items > 0 && o.sessionsWithActive > 0}実働では {hoursShareText(o.judgedActive.ms / H, o.activeMs / H, noActive > 0 ? `実働の記録が無い ${int(noActive)} セッションは除く` : '')}。{/if}
            {#if coverWarn}<span class="warn-mark"><Icon name="warn" /><span class="sr-only">注意: </span>{coverWarn}</span>{/if}
          </td>
        </tr>
        <tr data-testid="trust-verdicts">
          <th scope="row">依頼ごとの判定の割合</th>
          <td class="v">{#if verdicts}判定した依頼 {int(verdicts.judged)} / {int(turns.turns)} 依頼({percent(verdicts.judged, turns.turns)}){:else}<span class="missing-value">未判定</span>{/if}</td>
          <td>
            {#if verdicts}採用率の分母(判定できた作業の依頼)は {int(vWork)} 件。{/if}
            {#if verdictWarn}<span class="warn-mark"><Icon name="warn" /><span class="sr-only">注意: </span>{verdictWarn}</span>{/if}
          </td>
        </tr>
        <tr data-testid="trust-aiu">
          <th scope="row">AIU の記録の割合(費用の母集団)</th>
          <td class="v">AIU の記録あり {int(cost.tally.withAiu)} / {int(cost.tally.sessions)} セッション({percent(cost.tally.withAiu, cost.tally.sessions)})</td>
          <td>
            {cost.mode === 'tasks' ? '比べられる完了タスクに紐づいたセッション' : '比と同じ、推定と実働の記録があるセッション'}。{#if cost.tally.premiumOnly > 0}premium request だけの {int(cost.tally.premiumOnly)} セッションは金額にしていません。{/if}
            {#if aiuWarn}<span class="warn-mark"><Icon name="warn" /><span class="sr-only">注意: </span>{aiuWarn}</span>{/if}
          </td>
        </tr>
        {#if tasks && link}
          <tr data-testid="trust-tasks">
            <th scope="row">タスクの紐づけ</th>
            <td class="v">紐づいたセッション {int(link.linked)} / {int(scoped.length)} セッション({percent(link.linked, scoped.length)})</td>
            <td>
              紐づけの出所: {link.src}。比べられる完了タスク {int(tasks.summary.included)} 件(集計したときの値)。
              {#if taskWarn}<span class="warn-mark"><Icon name="warn" /><span class="sr-only">注意: </span>{taskWarn}</span>{/if}
            </td>
          </tr>
        {/if}
        <tr data-testid="trust-origin">
          <th scope="row">判定の出所</th>
          <td class="v" colspan="2">{#if judged && meta.items > 0}{provenance}{:else}<span class="missing-value">未判定</span>{/if}</td>
        </tr>
        <tr data-testid="trust-cost">
          <th scope="row">費用の換算の前提</th>
          <td class="v" colspan="2">1 AIU = 1 AI クレジット($0.01)とみなした定価換算の目安で、プランに含まれる枠と割引は引いていません(請求額ではありません)。<a href="glossary.html#ai-cost">換算の前提</a></td>
        </tr>
        <tr data-testid="trust-missing">
          <th scope="row">欠測の語</th>
          <td class="v" colspan="2">「記録なし」「推計不可」「未判定」「不明」「—」の使い分けは<a href="#missing-legend">集計明細の凡例</a>にあります。</td>
        </tr>
      </tbody>
    </table>
  </div>
</section>

<style>
  tbody th[scope='row'] {
    min-width: 12em;
    color: var(--ink-2);
  }
  td.v {
    color: var(--ink);
  }
  /* 下限に届かないときだけの注意(印 + 言葉 + warn の色。良し悪しの色は付けない) */
  .warn-mark {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    color: var(--warn);
  }
  .warn-mark :global(svg.icon) {
    align-self: center;
  }
  td a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    margin-left: 0.3em;
  }
</style>
