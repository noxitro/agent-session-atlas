<script lang="ts">
  // 概況の「信じてよいか」: 上の 3 つの問いの数字が、どれだけの記録と判定に支えられているかを 1 行ずつ並べる。
  // タスク単位が主役のときは、タスクの母集団(比べられる完了タスク / 紐づいたタスク、紐づけの出所)を先頭の行にする。
  // セッション単位のときは、推定が覆う範囲(帯)を先頭の行にし、続けて「効いているか」の 2 つの時間と比の母集団(比べた件数の内訳・
  // 確信度の低い推定・合計に入れた推定全体の合計)と、推定人手工数の偏り(中央値・上位のセッションへの偏り)を置く(主役の枠からここへ移したもの)。
  // 良し悪しの色は付けない(下限に届かない・比を出していない・記録が一部だけ・推定が偏っているときだけ、注意の印と言葉と warn の色)。値はどれも上の節と同じ計算から
  import Icon from './Icon.svelte';
  import Explain from './Explain.svelte';
  import { LOW_CONFIDENCE, type Aggregate } from '../../lib/aggregate.ts';
  import { dec, int, percent } from '../../lib/format.ts';
  import { COST_PARTIAL_TEXT, costPartial, perHourText } from '../../lib/cost.ts';
  import { gatedEffortRatio, hoursRangeText, hoursShareText, hoursText, ratioScopeText } from '../../lib/effort-ratio.ts';
  import { judgmentOrigins, judgmentOriginText } from '../../lib/judgment-labels.ts';
  import { judgeVersionCounts } from '../../lib/judgments.ts';
  import { doneAtSourceText, LINK_SOURCE_LABEL, linkTaskIds } from '../../lib/tasks.ts';
  import { taskSessionsFewText, type EffectCost, type TaskEffectState } from '../../lib/task-effect.ts';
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
    taskState = null,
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
    /** 主役をタスク単位で出したか(lib/task-effect.ts。主役の枠と同じ入力) */
    taskState?: TaskEffectState | null;
  } = $props();

  const o = $derived(agg.overall);
  const H = 3_600_000;
  const taskMode = $derived(taskState?.mode === 'tasks');
  const noActive = $derived(Math.max(0, o.sessions - o.sessionsWithActive));
  const gated = $derived(gatedEffortRatio(o));
  /** セッション単位の比を出していないときの注意(下限未満だけでなく、実働の記録が無い・合計に入れる推定が無いときも) */
  const coverWarn = $derived.by(() => {
    if (!judged || o.judgedSessions === 0) return '未判定のため、推定人手工数を使う値(比・推定人手 1 時間あたりの費用)は出ていません';
    if (taskMode || gated.ratio != null) return '';
    if (gated.why === 'few') return `推定と実働の記録の両方があるセッションが ${int(o.ratioBase.sessions)} 件で、比の下限に届かないので、比を出していません`;
    if (gated.why === 'noActive') return '合計に入れた推定のセッションに実働の記録が無い(または実働が 0)ので、比を出していません';
    return '合計に入れる推定(確信度の低くないもの)が無いので、比を出していません';
  });
  const vWork = $derived(verdicts ? workDecided(verdicts.total) : 0);
  const verdictWarn = $derived(verdicts && vWork < VERDICT_RATE_MIN_TURNS ? `判定できた作業の依頼が ${int(vWork)} 件で、採用率の下限 ${int(VERDICT_RATE_MIN_TURNS)} 件に届きません` : '');
  /** 推定人手 1 時間あたりの費用の母集団と件数の全文(主役の枠には件数だけの短い 1 行) */
  const perHourScope = $derived(
    cost.mode === 'tasks' ? `比の母集団(実働の記録がある比べられる完了タスク ${int(cost.base)} 件に数えるセッション。タスクの数で等分)` : `比の母集団(推定と実働の記録の両方がある ${int(cost.base)} セッション)`,
  );
  const perHourFull = $derived(`推定人手 1 時間あたりの費用は、${perHourText(cost.perHour, perHourScope, int)}`);
  const aiuPartial = $derived(costPartial(cost.tally));
  /** 推定が覆う範囲の帯の割合(判定済み ÷ 表示中のセッション) */
  const coverShare = $derived(o.sessions > 0 ? Math.min(1, o.judgedSessions / o.sessions) : 0);
  /** 2 つの時間と比の母集団の行・偏りの行を出すか(セッション単位で、合計に入れた推定があるとき) */
  const sessionBase = $derived(!taskMode && judged && o.humanSessions > 0);
  /** 比の母集団(推定と実働の記録の両方がある)が、合計に入れた推定より少ないか(少なければ、合計に入れた推定全体の合計を補足に) */
  const partialBase = $derived(o.ratioBase.sessions < o.humanSessions);
  const provenance = $derived(judgmentOriginText(judgmentOrigins(sessions), meta));
  /** 判定の版ごとのセッションの数と、判定の後に続いたセッションの数(表示中のセッションのうち、判定が 1 つでもあるもの) */
  const versions = $derived(judgeVersionCounts(sessions));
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
  /** タスクの母集団の注意(比べられる完了タスク・実働の記録があるタスクが下限に届かない) */
  const taskWarn = $derived.by(() => {
    if (!tasks) return '';
    const s = tasks.summary;
    if (s.included < s.ratioMin) return `比べられる完了タスクが ${int(s.included)} 件で、下限 ${int(s.ratioMin)} 件に届きません`;
    if (taskState?.mode === 'sessions' && taskState.why === 'fewActive') return `比べられる完了タスク ${int(s.included)} 件のうち、実働の記録があるものが ${int(taskState.base)} 件で、下限 ${int(taskState.min)} 件に届きません`;
    if (taskState?.mode === 'sessions' && taskState.why === 'fewSessions') return taskSessionsFewText(taskState);
    if (taskState?.mode === 'sessions' && taskState.why === 'noRatio') return '比べられる完了タスクの AI の実働の合計が 0 なので、タスク単位の比を出していません';
    return '';
  });
</script>

{#snippet taskRow()}
  {#if tasks && link}
    {@const s = tasks.summary}
    <tr data-testid="trust-tasks">
      <th scope="row">{taskMode ? 'タスクの母集団(主役の組と比)' : 'タスクの紐づけ'}</th>
      <td class="v">比べられる完了タスク <span data-testid="trust-tasks-included">{int(s.included)}</span> / 紐づいたタスク {int(s.tasks)} 件{#if taskState?.mode === 'tasks' && taskState.base < taskState.included}(比に入れたのは、実働の記録がある {int(taskState.base)} 件){/if}{#if taskState && taskState.sessions != null}<span data-testid="trust-tasks-sessions">。比に入れるタスクに数えるセッション(推定と実働の記録の両方があるもの){int(taskState.sessions)} 件(下限 {int(taskState.sessionMin)} 件)</span>{/if}</td>
      <td>
        紐づいたセッション {int(link.linked)} / {int(scoped.length)} セッション({percent(link.linked, scoped.length)})。紐づけの出所: {link.src}。{#if doneAtSourceText(s.includedSources)}{doneAtSourceText(s.includedSources)}。{/if}値は集計したときのもので、絞り込みに従いません。
        {#if taskWarn}<span class="warn-mark"><Icon name="warn" /><span class="sr-only">注意: </span>{taskWarn}</span>{/if}
      </td>
    </tr>
  {/if}
{/snippet}

<section class="section" id="trust" aria-labelledby="trust-h" data-testid="trust">
  <div class="section-head explained">
    <h2 id="trust-h">信じてよいか</h2>
    <p>上の数字を支える記録と判定の件数です。下限に届かないものには注意の印を付けます。</p>
    <Explain of="信じてよいか" testid="trust-explain">
      <p>どの行も、上の 3 つの節(効いているか・どこで効くか・何が効くか)と同じ計算から出した件数です。良し悪しの色は付けず、下限に届かない・比を出していない・記録が一部だけ・推定が偏っているときだけ、注意の印と言葉を添えます。</p>
      <p data-testid="trust-version-why">LLM の判定の版: 古い版の判定と、判定の後にセッションが続いたものは、次に「判定する…」で作る束に入ります。版の記録なしは前の版の atlas で取り込んだ判定で、判定し直しません(まだの工数や依頼だけを束に入れます)。</p>
      <p>費用の換算の前提: 1 AIU = 1 AI クレジット($0.01)とみなした定価換算の目安で、プランに含まれる枠と割引は引いていません(<a href="glossary.html#ai-cost">用語の説明</a>)。</p>
    </Explain>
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
        {#if taskMode}{@render taskRow()}{/if}
        <tr data-testid="trust-cover">
          <th scope="row">推定人手工数の判定が覆う範囲</th>
          <td class="v">
            {#if judged && meta.items > 0}
              <!-- 推定が覆う範囲の細い帯(判定済み ÷ 表示中のセッション。割合なので系列の色を使わず墨で塗る) -->
              <span class="cover"><span class="band" aria-hidden="true"><span class="band-fill" style="width:{coverShare * 100}%"></span></span><span>判定済み {int(o.judgedSessions)} / {int(o.sessions)} セッション({percent(o.judgedSessions, o.sessions)})</span></span>
            {:else}<span class="missing-value">未判定</span>{/if}
          </td>
          <td>
            {#if judged && meta.items > 0}{#if o.sessionsWithActive > 0}<span data-testid="trust-cover-active">実働では {hoursShareText(o.judgedActive.ms / H, o.activeMs / H, noActive > 0 ? `実働の記録が無い ${int(noActive)} セッションは除く` : '')}</span>。{:else}実働の記録はありません。{/if}{/if}
            {#if coverWarn}<span class="warn-mark"><Icon name="warn" /><span class="sr-only">注意: </span>{coverWarn}</span>{/if}
          </td>
        </tr>
        {#if sessionBase}
          <!-- 「効いているか」の 2 つの時間と比が、表示中のどのセッションで数えたか(主役の枠には件数と割合だけを出す) -->
          <tr data-testid="trust-base">
            <th scope="row">2 つの時間と比の母集団</th>
            <td class="v" data-testid="trust-ratio-scope">{#if gated.ratio != null}{ratioScopeText(o)}{:else}合計に入れた推定 {int(o.humanSessions)} セッション(そのうち実働の記録があるもの {int(o.ratioBase.sessions)} 件){/if}</td>
            <td>
              {#if o.humanUncertain.sessions > 0}<span data-testid="trust-uncertain">確信度の低い推定 {int(o.humanUncertain.sessions)} セッション(計 {dec(o.humanUncertain.hours)} 時間)は入れていません</span>。{/if}
              {#if partialBase}<span data-testid="effort-total">合計に入れた推定 {int(o.humanSessions)} セッションの推定人手工数は計 {hoursText(o.humanHours)}(幅 {hoursRangeText(o.humanLow, o.humanHigh)})</span>。実働の記録が無いセッションの推定は、2 つの時間と比に入れていません。{/if}
            </td>
          </tr>
          {#if o.humanMedian != null || o.humanSkew}
            <tr data-testid="trust-spread">
              <th scope="row">推定人手工数の偏り</th>
              <td class="v">{#if o.humanMedian != null}中央値 {dec(o.humanMedian)} 時間 / セッション{:else}<span class="missing-value">—</span>{/if}</td>
              <td>{#if o.humanSkew}<span class="warn-mark" data-testid="effort-skew"><Icon name="warn" /><span class="sr-only">注意: </span>合計の {percent(o.humanSkew.hours, o.humanHours)} は上位 {int(o.humanSkew.sessions)} セッションの推定です</span>{/if}</td>
            </tr>
          {/if}
        {/if}
        <tr data-testid="trust-verdicts">
          <th scope="row">依頼ごとの判定の割合</th>
          <td class="v">{#if verdicts}判定した依頼 {int(verdicts.judged)} / {int(turns.turns)} 依頼({percent(verdicts.judged, turns.turns)}){:else}<span class="missing-value">未判定</span>{/if}</td>
          <td>
            {#if verdicts}採用率の分母(判定できた作業の依頼)は {int(vWork)} 件。{#if verdicts.total.lowConfidence > 0}<span data-testid="trust-verdicts-low">確信度が {Math.round(LOW_CONFIDENCE * 100)}% 以下の判定 {int(verdicts.total.lowConfidence)} 件は、割合に入れていません。</span>{/if}{/if}
            {#if verdictWarn}<span class="warn-mark"><Icon name="warn" /><span class="sr-only">注意: </span>{verdictWarn}</span>{/if}
          </td>
        </tr>
        <tr data-testid="trust-judge-version">
          <th scope="row">LLM の判定の版</th>
          <td class="v">{#if versions.judged > 0}判定が 1 つでもある {int(versions.judged)} セッションのうち、今の版 <span data-testid="trust-version-current">{int(versions.current)}</span>・古い版 <span data-testid="trust-version-old">{int(versions.old)}</span>・版の記録なし <span data-testid="trust-version-none">{int(versions.none)}</span> セッション{:else}<span class="missing-value">未判定</span>{/if}</td>
          <td>
            {#if versions.judged > 0}判定の後にセッションが続いたもの <span data-testid="trust-continued">{int(versions.continued)}</span> セッション(古い版と合わせて、次の判定の束に入ります){/if}
          </td>
        </tr>
        <tr data-testid="trust-aiu">
          <th scope="row">AIU の記録の割合(費用の母集団)</th>
          <td class="v">{#if aiuPartial}<span class="warn-mark" data-testid="trust-aiu-partial"><Icon name="warn" /><span class="sr-only">注意: </span>AIU の記録がある {int(cost.tally.withAiu)} / {int(cost.tally.sessions)} セッション分({percent(cost.tally.withAiu, cost.tally.sessions)})</span>{:else}AIU の記録がある {int(cost.tally.withAiu)} / {int(cost.tally.sessions)} セッション分({percent(cost.tally.withAiu, cost.tally.sessions)}){/if}</td>
          <td>
            {cost.mode === 'tasks' ? '比べられる完了タスクに紐づいたセッション(タスクの数で等分)' : '表示中のセッション全体'}。{#if aiuPartial}{COST_PARTIAL_TEXT}。{/if}{#if cost.tally.premiumOnly > 0}<span data-testid="trust-aiu-premium">premium request だけの {int(cost.tally.premiumOnly)} セッションは金額にしていません</span>。{/if}
            {#if cost.perHour.why === 'few'}<span class="warn-mark" data-testid="trust-per-hour"><Icon name="warn" /><span class="sr-only">注意: </span>{perHourFull}</span>{:else}<span data-testid="trust-per-hour">{perHourFull}</span>。{/if}
          </td>
        </tr>
        {#if !taskMode}{@render taskRow()}{/if}
        <tr data-testid="trust-origin">
          <th scope="row">判定の出所</th>
          <td class="v" colspan="2">{#if judged && meta.items > 0}{provenance}{:else}<span class="missing-value">未判定</span>{/if}</td>
        </tr>
        <tr data-testid="trust-cost">
          <th scope="row">費用の換算の前提</th>
          <td class="v" colspan="2">1 AIU = $0.01 の定価換算の目安(請求額ではありません)。<a href="glossary.html#ai-cost">換算の前提</a></td>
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
  /* 値と補足の列は文が長いので、狭い幅でも数文字の幅に潰さない(表は .table-scroll の中で横に流す) */
  td.v {
    min-width: 12em;
  }
  tbody td:last-child {
    min-width: 16em;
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
  /* 推定が覆う範囲: 判定済み ÷ 表示中のセッションの細い帯と件数 */
  .cover {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
  .band {
    position: relative;
    flex: 0 1 120px;
    min-width: 64px;
    height: 8px;
    border-radius: var(--r-bar);
    background: var(--rule);
    /* 地との境目(帯の地は淡いので、枠線で帯の長さを見せる) */
    border: 1px solid var(--rule-strong);
    overflow: clip;
  }
  .band-fill {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    /* 覆う範囲は系列ではなく割合なので、系列の色(青・橙)を使わず墨で塗る */
    background: var(--ink-2);
    border-radius: var(--r-bar);
    transition: var(--bar-move);
  }
  /* ハイコントラスト(forced-colors): 塗りが消えるので、帯は枠と塗りで描く */
  @media (forced-colors: active) {
    .band,
    .band-fill {
      forced-color-adjust: none;
    }
    .band {
      background: Canvas;
      border-color: CanvasText;
    }
    .band-fill {
      background: CanvasText;
    }
  }
</style>
