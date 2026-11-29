<script lang="ts">
  import Icon from './Icon.svelte';
  import type { Aggregate } from '../../lib/aggregate.ts';
  import { activeTotal, dec, int, percent } from '../../lib/format.ts';
  import { judgmentOrigins, judgmentOriginText } from '../../lib/judgment-labels.ts';
  import { judgeHint } from '../../lib/hints.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, SHORT_ACTIVE_TEXT, gatedEffortRatio, hoursRangeText, hoursShareText, hoursText, ratioRangeText, ratioScopeText, ratioText, ratioWhyText } from '../../lib/effort-ratio.ts';
  import { COST_PARTIAL_TEXT, costPartial, costRecordText, perHourText, usdText } from '../../lib/cost.ts';
  import { REASON_LABEL, RETENTION_MIN_SESSIONS } from '../../lib/retention.ts';
  import { doneAtSourceText, taskIncludedNote, workHoursText } from '../../lib/tasks.ts';
  import { effectCost, effectTimes, effectTimesScopeText, taskEffectState, taskQuality, taskRangeWhyText, taskRatioScopeText, taskRetention, taskSessionsFewText } from '../../lib/task-effect.ts';
  import type { ReportData, SessionSummary, TasksReport } from '../../lib/types.ts';
  import Explain from './Explain.svelte';

  // 概況の最初の節「効いているか」。上長が投資を続けるかを決める主役の枠。
  // 主役は 2 つの時間の組: 「人手でやった場合(LLM の推定)」の推定人手工数と「AI が動いた時間(記録)」の AI の実働。同じ重さで並べ、
  // 「推定人手工数 ÷ AI の実働」の比は組の下の小さな 1 行に下げる(分母の実働が短いと比は数百倍にもなり、生産性の倍率と読まれやすいため)。
  // 2 つの時間と比は同じ母集団で数える(lib/task-effect.ts の effectTimes):
  // 管理ツールのタスクの記録があり、比べられる完了タスク(と、そのうち実働の記録があるタスク)が下限以上なら、タスク単位(比べられる完了タスクの合計どうし)。
  // そうでなければ、セッション単位(合計に入れた推定と実働の記録の両方があるセッション(集計の ratioBase)だけで数える)。
  // 比を出さない(未判定・判定済みが無い・下限未満)ときは、人手の推定を「未判定」「—」と理由にし、AI の時間は表示中の全セッションの実働の合計を出す。
  // タスクの所要(開始〜完了の経過)は待ち・並行を含み工数ではないので、比にも主役にも入れず参考の行に出す。
  // タスクの値は集計したときのもの(tasks.items)で絞り込みに従わず、セッションの値は絞り込み後の集計(agg)から。
  // 右の列に費用(定価換算の目安)と、タスク単位のときは成果の扱い(LLM の判定)と AI の変更の残存(VCS の記録)を別々の欄に置く(1 つの点数にしない)
  let {
    agg,
    sessions = [],
    allSessions = [],
    judged,
    meta,
    editable = false,
    tasks = null,
    retention = false,
    personFiltered = false,
  }: {
    agg: Aggregate;
    /** 絞り込み後のセッション(判定の出所・費用の母集団) */
    sessions?: readonly SessionSummary[];
    /** 全セッション(タスク単位の比の幅・費用・残存。タスクの値と同じく絞り込みに従わない) */
    allSessions?: readonly SessionSummary[];
    judged: boolean;
    meta: ReportData['judgments'];
    /** serve から開き、判定のボタンがある(案内の文を分ける) */
    editable?: boolean;
    tasks?: TasksReport | null;
    /** AI の変更の残存を照合してあるか */
    retention?: boolean;
    /** 絞り込みの「人」が効いているか(人の評価に使わない旨の 1 文を出す) */
    personFiltered?: boolean;
  } = $props();

  const o = $derived(agg.overall);
  const H = 3_600_000;
  const tm = $derived(taskEffectState(tasks, allSessions));
  /** セッション単位のときの形: 比まで出す / 推定はあるが比は下限などで出さない / 未判定 / この絞り込みに判定済みが無い / どれも確信度の低い推定 */
  const mode = $derived.by((): 'estimate' | 'unjudged' | 'none-in-filter' | 'uncertain' => {
    if (!judged) return 'unjudged';
    if (o.judgedSessions === 0) return meta.items > 0 ? 'none-in-filter' : 'unjudged';
    if (o.humanSessions === 0) return 'uncertain';
    return 'estimate';
  });
  const gated = $derived(gatedEffortRatio(o));
  /** 主役の組の 2 つの時間と比(同じ母集団) */
  const times = $derived(effectTimes(tm, o, judged));
  const aiH = $derived((times.aiMs ?? 0) / H);
  const rb = $derived(o.ratioBase);
  /** 比の母集団(推定と実働の記録の両方がある)が、合計に入れた推定より少ないか(少なければ、合計に入れた推定の合計を別の札で出す) */
  const partial = $derived(rb.sessions < o.humanSessions);
  /** 但し書きの札があるか(偏り・確信度の低い推定・中央値・合計に入れた推定の合計。推定のあるときだけ) */
  const hasChips = $derived(mode === 'estimate' && (!!o.humanSkew || o.humanUncertain.sessions > 0 || o.humanMedian != null || partial));
  /** 2 つの時間の下の細い棒の物差しの最大(推定の幅の上端が収まるように) */
  const scale = $derived(times.human ? Math.max(times.human.high ?? 0, times.human.hours, aiH) || 1 : 1);
  const pct = (v: number, m: number): number => Math.max(0, Math.min(100, (v / m) * 100));
  /** 棒の幅。0 より大きい値は、物差しに比べて小さくても 2px は描く(0 と、ごく小さい値を分ける) */
  const w = (v: number, m: number): string => (v > 0 ? `max(2px, ${pct(v, m)}%)` : '0');
  /** 主役の組の値を、数と単位に分ける(単位は 1 段小さい字で、数を主役の大きさにする) */
  const parts = (t: string): { t: string; num: boolean }[] =>
    t
      .split(/([\d,.]+)/)
      .filter(Boolean)
      .map((x) => ({ t: x, num: /^[\d,.]+$/.test(x) }));
  /** AI が動いた時間の値。比を出すときは比と同じ書き方(hoursText)、出さないときは規模と推移の実働時間と同じ値・同じ書き方 */
  const aiText = $derived(times.aiMs == null ? '記録なし' : times.base === 'shown' ? activeTotal(times.aiMs) : hoursText(aiH));
  /** 2 つの時間の値の直下の、母集団の短い 1 行(人手と AI で同じ言葉) */
  const timesOf = $derived(effectTimesScopeText(times));
  /** 判定の出所(表示中の判定済みセッションの、各判定の記録から数えた件数) */
  const provenance = $derived(judgmentOriginText(judgmentOrigins(sessions), meta));
  const coverShare = $derived(o.sessions > 0 ? o.judgedSessions / o.sessions : 0);
  /** 実働の記録が無いセッション(推定が覆う範囲を実働で見るときは、分母にも分子にも入れない) */
  const noActive = $derived(Math.max(0, o.sessions - o.sessionsWithActive));
  /** 比を出さないときの AI の時間の母集団 */
  const shownScope = $derived(
    o.sessionsWithActive > 0
      ? `AI が動いた時間は、判定の有無に関わらず表示中の全 ${int(o.sessions)} セッションの実働の合計です${noActive > 0 ? `(実働の記録が無い ${int(noActive)} セッションは除く)` : ''}。`
      : `表示中の ${int(o.sessions)} セッションには、実働の記録がありません。`,
  );

  // タスク単位
  const ts = $derived(tasks?.summary ?? null);
  const taskWh = $derived(tasks ? workHoursText(tasks.workHours) : '');
  /** タスク単位にしなかった理由(タスクの記録があるとき)。件数と下限 */
  const taskWhy = $derived.by(() => {
    if (tm.mode !== 'sessions' || tm.why === 'none' || !ts) return '';
    if (tm.why === 'few') return `管理ツールのタスクは、比べられる完了タスクが ${int(tm.included)} 件で下限 ${int(tm.min)} 件に届かないので、セッションの単位で出しています(${taskIncludedNote(ts)})。`;
    if (tm.why === 'fewActive') return `管理ツールのタスクは、比べられる完了タスク ${int(tm.included)} 件のうち、紐づいたセッションのすべてに実働の記録があるものが ${int(tm.base)} 件で下限 ${int(tm.min)} 件に届かないので、セッションの単位で出しています。`;
    if (tm.why === 'fewSessions') return `管理ツールのタスクは、${taskSessionsFewText(tm)}。数件のセッションの推定で比が決まるので、セッションの単位で出しています(比に入れるタスクは ${int(tm.base)} 件。いくつかのタスクに紐づいたセッションは、タスクの数で等分しています)。`;
    return `管理ツールのタスクは、比べられる完了タスク ${int(tm.included)} 件の AI の実働の合計が 0 なので、セッションの単位で出しています。`;
  });

  // 費用(定価換算の目安)。主の額は記録のある全体(セッション単位なら表示中のセッション全体)、1 時間あたりは比の母集団で
  const cost = $derived(effectCost(tm, sessions, allSessions, tasks));
  const costScope = $derived(cost.mode === 'tasks' ? '比べられる完了タスクに紐づいたセッション(タスクの数で等分)' : '表示中のセッション全体');
  const costPart = $derived(costPartial(cost.tally));
  const perHourScope = $derived(
    cost.mode === 'tasks' ? `比の母集団(実働の記録がある比べられる完了タスク ${int(cost.base)} 件に数えるセッション。タスクの数で等分)` : `比の母集団(推定と実働の記録の両方がある ${int(cost.base)} セッション)`,
  );
  const perHourWhy = $derived(perHourText(cost.perHour, perHourScope, int));
  const quality = $derived(tm.mode === 'tasks' && tasks ? taskQuality(tasks, allSessions) : null);
  const kept = $derived(tm.mode === 'tasks' && tasks && retention ? taskRetention(tasks, allSessions) : null);
  const keptWhy = $derived.by(() => {
    if (!kept) return '';
    const scope = `照合できたセッション ${int(kept.measured)} / AI の変更があった ${int(kept.withAi)} セッション`;
    const reasons = kept.unattributable.length ? `。照合不可: ${kept.unattributable.map(([k, n]) => `${REASON_LABEL[k]} ${int(n)}`).join('・')}` : '';
    const base = kept.measured > 0 ? `。開始時の基準は記録 ${int(kept.baseline.observed)}・推定 ${int(kept.baseline.estimated)}` : '';
    if (kept.why === 'few') return `${scope}。照合できたセッションが下限 ${RETENTION_MIN_SESSIONS} 件に届かないので、割合は出していません${reasons}`;
    if (kept.why === 'mixed') return `${scope}。比べた版が混ざっているので、割合は出していません${reasons}`;
    if (kept.why === 'none') return `照合できたまとまりがありません(AI の変更があった ${int(kept.withAi)} セッション)${reasons}`;
    return `残っている(そのまま + 直されて)÷ 照合できたまとまり ${int(kept.hunks)}。${scope}${base}${reasons}`;
  });
</script>

{#snippet big(t: string)}
  {#each parts(t) as p, i (i)}<span class={p.num ? 'num' : 'unit'}>{p.t}</span>{/each}
{/snippet}

<section class="section effect" id="effect" aria-labelledby="effect-h" data-mode={tm.mode} data-state={tm.mode === 'tasks' ? 'tasks' : mode === 'estimate' ? (gated.ratio != null ? 'ratio' : gated.why) : mode} data-testid="effect">
  <div class="section-head explained">
    <h2 id="effect-h">効いているか</h2>
    <Explain of="効いているか" testid="effect-explain">
      {#if tm.mode === 'tasks'}
        <p>管理ツールのタスクのうち、比べられる完了タスク(完了の時刻が分かり、紐づいたセッションに確信度の低くない推定人手工数があるもの)について、「人手でやった場合」は推定人手工数(紐づいたセッションの LLM の推定)の合計、「AI が動いた時間」は AI の実働(同じセッションの実働の記録)の合計です。下の小さな行の比は、前者を後者で割ったもので、セッションの単位の比と同じ物差しです。紐づいたセッションのどれかに実働の記録が無いタスクは、2 つの時間にも比にも入れません(実働の記録が無いセッションの推定を入れると、比が膨らむため)。いくつかのタスクに数えるセッションの値は、タスクの数で等分します。比べられる完了タスク(と、そのうち比に入れるタスク)が下限({int(ts?.ratioMin ?? 0)} 件)に届かないときと、比に入れるタスクに数えるセッション(推定と実働の記録の両方があるもの。いくつかのタスクに数えるセッションも 1 件)がセッションの単位の比と同じ下限({int(EFFORT_RATIO_MIN_SESSIONS)} 件)に届かないときは、セッションの単位で出します(1 つのセッションをいくつかのタスクに等分すると、タスクの数が足りても、数件のセッションの推定で比が決まるため)。</p>
        <p>推定の幅と比の幅は、比に入れたタスクに数えるセッションの推定の幅の下端・上端を、同じ決まり(タスクの数で等分。確信度の低い推定は入れない)で足したものと、それを同じ AI の実働で割ったものです。AI の実働の合計が分・秒で書くほど短いときは、比が数十秒の違いで大きく動くので、比の行に注意を添え、「1 を超えるほど」の読み方の文は出しません。2 つの時間の値のすぐ下には、どの母集団の値か(何件分か)を短く添えます。</p>
        <p>タスクの所要(最初のセッションの開始から完了を確認した時刻までの、稼働時間帯に入る時間)は、AI を使っていない時間(待ち・ほかの作業)と並行したタスクの時間を含み、工数ではないので比に入れず、参考として出します。所要で割った比は<a href="#tasks">管理ツールのタスク</a>の節にあります。</p>
      {:else}
        <p>「人手でやった場合」は、同じ成果を人が AI なしで出す場合の時間を LLM に推定させた推定人手工数です(推定であり実測ではありません)。「AI が動いた時間」は記録から数えた、同じセッションの AI の実働です。下の小さな行の比は、前者を後者で割ったものです。</p>
        <p>未判定のセッションは両側の比較から除いています。2 つの時間と比は、合計に入れた推定と実働の記録の両方があるセッションだけで数えます(実働の記録が無いセッションの推定を入れると、比が膨らむため)。比と 2 つの時間の組は、そのセッションが {int(EFFORT_RATIO_MIN_SESSIONS)} 件以上のときだけ出します(数件の比は、その数件の推定でほぼ決まるため)。出さないときの「AI が動いた時間」は、判定の有無に関わらず表示中の全セッションの実働の合計です。推定の幅と比の幅は、推定の幅の下端と上端と、それを同じ AI の実働で割ったものです。AI の実働の合計が分・秒で書くほど短いときは、比が数十秒の違いで大きく動くので、比の行に注意を添え、「1 を超えるほど」の読み方の文は出しません。2 つの時間の値のすぐ下には、どの母集団の値か(何件分か)を短く添えます。</p>
        <p>推定が覆う範囲の「実働では」は、判定済みのセッションの実働 ÷ 表示中のセッションの実働です(実働の記録が無いセッションは、どちらにも入れません)。件数の割合と大きく違えば、判定が実働の長い(または短い)セッションに偏っています。</p>
        <p>確信度の低い推定は、合計にも比にも入れていません。それぞれの値は、セッション一覧と詳細ページにそのまま出ています。</p>
      {/if}
      <p>AI の費用は、AIU の合計を 1 AIU = 1 AI クレジット($0.01)とみなして USD にした定価換算の目安です。プランに含まれる枠や割引を引いていないので、実際の請求額ではありません。主の額は、{tm.mode === 'tasks' ? '比べられる完了タスクに紐づいたセッション(タスクの数で等分)' : '表示中のセッション全体'}のうち AIU の記録がある分の合計で、記録の無いセッションは足さずに件数を書きます。推定人手 1 時間あたりの費用は、比と同じ母集団で数えます(<a href="glossary.html#ai-cost">用語の説明</a>)。</p>
    </Explain>
  </div>
  {#if personFiltered}
    <p class="person-note" data-testid="effect-person-note">人で絞っています。このレポートは人の評価には使いません(作業や設定の比べ方に使ってください)。</p>
  {/if}
  {#if tm.mode === 'sessions'}
    <!-- タスク単位で出せないときの案内(タスクの記録が無い / 比べられる完了タスクが下限に届かない) -->
    <p class="task-hint" data-testid="effect-task-hint">
      {#if tm.why === 'none'}管理ツールのタスクの XML を設定すると、タスクごとの効果が出ます(<a href="glossary.html#task-tool">設定の仕方</a>)。{:else}{taskWhy}{/if}
    </p>
  {/if}

  <div class="card">
    <div class="main">
      <div class="hero">
        <!-- 主役の組: 2 つの時間を同じ重さで並べる(広い列は横、狭い列は縦)。どちらの単位でも同じ言葉。
             値の下の細い棒は同じ物差し(推定 = 淡い塗りと線と幅のひげ、記録 = 濃い塗り)で、大きさの違いを目で見せる(値の字は繰り返さない) -->
        <div class="times" data-testid="effect-times">
          <div class="time" data-testid="effect-time-human">
            <span class="time-k"><span class="swatch est" aria-hidden="true"></span>人手でやった場合(LLM の推定)<span class="est-tag">推定</span></span>
            {#if times.human}
              <span class="time-v" data-testid="effect-human">{@render big(hoursText(times.human.hours))}</span>
              <span class="time-of" data-testid="effect-human-of">{timesOf}</span>
              {#if times.human.low != null && times.human.high != null}
                <span class="time-sub" data-testid="effect-human-range">幅 {hoursRangeText(times.human.low, times.human.high)}</span>
              {:else}
                <span class="time-sub off" data-testid="effect-ratio-range-why">{taskRangeWhyText(tm.mode === 'tasks' ? tm.rangeWhy : null) || '幅は出していません'}</span>
              {/if}
              <span class="track" aria-hidden="true">
                <span class="bar est" style="width:{w(times.human.hours, scale)}"></span>
                {#if times.human.low != null && times.human.high != null}<span class="whisker" style="left:{pct(times.human.low, scale)}%;width:{pct(times.human.high, scale) - pct(times.human.low, scale)}%"></span>{/if}
              </span>
            {:else}
              <span class="time-v off" data-testid="effect-human">{mode === 'unjudged' ? '未判定' : '—'}</span>
            {/if}
          </div>
          <div class="time" data-testid="effect-time-ai">
            <span class="time-k"><span class="swatch rec-ai" aria-hidden="true"></span>AI が動いた時間(記録)</span>
            <span class="time-v" class:off={times.aiMs == null} data-testid={times.base === 'shown' ? 'effect-ai-total' : 'effect-ai'}>{@render big(aiText)}</span>
            <!-- 母集団の短い 1 行(規模と推移の実働時間(表示中の全セッション)と違って見えるのを防ぐ)。人手の側にも同じ形の行を置き、段をそろえる -->
            <span class="time-of" data-testid="effect-ai-of">{timesOf}</span>
            {#if times.human}
              <span class="track" aria-hidden="true"><span class="bar rec" style="width:{w(aiH, scale)}"></span></span>
            {/if}
          </div>
        </div>

        {#if tm.mode === 'tasks'}
          <p class="hero-scope" data-testid="effect-ratio-scope">{taskRatioScopeText(tm)}</p>
          <p class="hero-note" data-testid="effect-ratio-note">LLM の推定で、実測ではありません。人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です。</p>
          <p class="hero-fixed" data-testid="effect-tasks-fixed">タスクの値は集計したときのもので、上の絞り込みに従いません。</p>
        {:else if mode === 'estimate'}
          {#if times.base === 'sessions'}
            <!-- 大きな数字だけを読む人が全体の値と受け取らないよう、どのセッションの値か(表示中のうち比の母集団・合計に入れた推定・判定済みの違い)を組のすぐ下に置く -->
            <p class="hero-scope" data-testid="effect-ratio-scope">{ratioScopeText(o)}</p>
          {:else}
            <p class="hero-why" data-testid="effect-ratio-why">{ratioWhyText(gated, o)}</p>
            <p class="hero-scope" data-testid="effect-ai-scope">{shownScope}</p>
          {/if}
          <!-- 限定の文は用語の説明(human-vs-ai)の言い方のまま -->
          <p class="hero-note" data-testid="effect-ratio-note">LLM の推定で、実測ではありません。人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です。</p>
        {:else if mode === 'unjudged'}
          <p class="hero-note" data-testid="effect-unjudged">LLM による推定はまだありません。{judgeHint('工数', { editable })}</p>
          <p class="hero-scope" data-testid="effect-ai-scope">{shownScope}</p>
        {:else if mode === 'none-in-filter'}
          <p class="hero-note" data-testid="effect-none">この絞り込みには判定済みのセッションがありません(判定済み {int(meta.items)} セッション)。</p>
          <p class="hero-scope" data-testid="effect-ai-scope">{shownScope}</p>
        {:else}
          <p class="hero-note" data-testid="effort-uncertain">LLM の推定。判定済み {int(o.judgedSessions)} セッションはどれも確信度の低い推定(計 {dec(o.humanUncertain.hours)} 時間)なので、合計にしていません</p>
          <p class="hero-scope" data-testid="effect-ai-scope">{shownScope}</p>
        {/if}

        {#if times.ratio != null}
          <!-- 比は小さな 1 行(項目名は用語の説明へのリンク。比が何を含まないかを、そこで読める)。AI の実働が短いときは、横に注意 -->
          <div class="ratio" data-testid="effect-ratio-line">
            <p class="ratio-row">
              <a class="ratio-k" href="glossary.html#human-vs-ai">推定人手工数 ÷ AI の実働</a>
              <span class="ratio-v"><strong data-testid="effect-ratio">{ratioText(times.ratio)}</strong>{#if times.range}<span class="ratio-range">(<span data-testid="effect-ratio-range">{ratioRangeText(times.range)}</span>)</span>{/if}</span>
              {#if times.short}
                <span class="warn-mark" data-testid="effect-ratio-short"><Icon name="warn" /><span><span class="sr-only">注意: </span>{SHORT_ACTIVE_TEXT}</span></span>
              {/if}
            </p>
            <!-- 分母が短く注意を出すときは、比を倍率として読む手がかりの文を出さない -->
            {#if !times.short}<p class="ratio-n" data-testid="effect-ratio-hint">1 を超えるほど、人手より短い時間で済んだと推定されます。</p>{/if}
          </div>
        {/if}
        {#if tm.mode !== 'tasks' && mode !== 'unjudged'}
          <p class="hero-src">{provenance}</p>
        {/if}
      </div>

      <!-- 右の列の先頭: 費用の欄(記録のある全体の額と、その隣に推定人手 1 時間あたりの費用)。面の中を 1px の線で区切る(カードを入れ子にしない) -->
      <div class="right">
        <div class="facts" data-testid="effect-facts">
          <div class="fact" data-testid="effect-cost">
            <a class="fk" href="glossary.html#ai-cost">AI の費用(定価換算の目安)</a>
            <span class="fv" class:off={cost.tally.usd == null} data-testid="effect-cost-usd">{cost.tally.usd == null ? '記録なし' : usdText(cost.tally.usd)}</span>
            <span class="fn" data-testid="effect-cost-scope">{costScope}。{costRecordText(cost.tally, int)}</span>
            {#if costPart}
              <span class="fn warn-mark" data-testid="effect-cost-partial"><Icon name="warn" /><span><span class="sr-only">注意: </span>{COST_PARTIAL_TEXT}</span></span>
            {/if}
          </div>
          <!-- 推定人手 1 時間あたりの AI の費用: 人件費の単価と比べられる物差しとして、費用の欄の隣に置く(母集団は比と同じ) -->
          <div class="fact" data-testid="effect-cost-per-hour">
            <span class="fk">推定人手 1 時間あたりの AI の費用</span>
            <span class="fv" class:off={cost.perHour.perHour == null} data-testid="effect-cost-per-hour-usd">{usdText(cost.perHour.perHour)}</span>
            <span class="fn" data-testid="effect-cost-per-hour-scope">{perHourWhy}</span>
          </div>
        </div>
        <p class="facts-note" data-testid="effect-cost-note">費用は 1 AIU = 1 AI クレジット($0.01)とみなした目安です。プランに含まれる枠と割引を引いていないので、請求額ではありません。</p>
      </div>

      <!-- 費用の欄の下: 推定が覆う範囲の帯と札(セッション単位)/ 参考の行と成果の扱い・残存の欄(タスク単位)と、「信じてよいか」へのリンク。
           広い面では右の列の費用の欄の下に、中くらいの面では 2 つの列の下に幅いっぱいで置く -->
      <div class="foot">
        {#if tm.mode === 'sessions' && judged && meta.items > 0}
          <div class="cover" data-testid="effect-cover">
            <span class="cover-k">推定が覆う範囲</span>
            <span class="band" aria-hidden="true"><span class="band-fill" style="width:{pct(coverShare, 1)}%"></span></span>
            <span class="cover-v">判定済み <strong>{int(o.judgedSessions)}</strong> / {int(o.sessions)} セッション({percent(o.judgedSessions, o.sessions)})<span class="sep" aria-hidden="true">・</span><span data-testid="effect-cover-active">{#if o.sessionsWithActive > 0}実働では {hoursShareText(o.judgedActive.ms / H, o.activeMs / H, noActive > 0 ? `実働の記録が無い ${int(noActive)} セッションは除く` : '')}{:else}実働の記録はありません{/if}</span></span>
          </div>
          <!-- 但し書きの札(あるときだけ)と、右端に内訳へのリンク -->
          <div class="notes-row">
            {#if hasChips}
              <ul class="chips">
                {#if o.humanSkew}
                  <li class="chip">
                    <Icon name="warn" />
                    <span><span class="sr-only">注意: </span><span data-testid="effort-skew">合計の {percent(o.humanSkew.hours, o.humanHours)} は上位 {int(o.humanSkew.sessions)} セッションの推定です</span></span>
                  </li>
                {/if}
                {#if partial}
                  <!-- 比の母集団より広い、合計に入れた推定全体の合計(主役の組とは母集団が違うので、組に並べず札にする) -->
                  <li class="chip"><span data-testid="effort-total">合計に入れた推定 {int(o.humanSessions)} セッションの推定人手工数は計 {hoursText(o.humanHours)}(幅 {hoursRangeText(o.humanLow, o.humanHigh)})</span></li>
                {/if}
                {#if o.humanUncertain.sessions > 0}
                  <li class="chip"><span data-testid="effort-uncertain">確信度の低い推定 {int(o.humanUncertain.sessions)} セッション(計 {dec(o.humanUncertain.hours)} 時間)は入れていません</span></li>
                {/if}
                {#if o.humanMedian != null}
                  <li class="chip">推定人手工数の中央値 {dec(o.humanMedian)} 時間 / セッション</li>
                {/if}
              </ul>
            {/if}
            <p class="more"><a href="#judgments">プロジェクトごとの内訳<Icon name="arrow-right" class="trail" /></a></p>
          </div>
        {/if}

        {#if tm.mode === 'tasks' && ts}
          <!-- 参考: タスクの所要は比に入れない(待ち・並行を含み、工数ではない)。棒にせず 1 行で -->
          <p class="ref-line" data-testid="effect-task-work">
            <span class="ref-k">参考: <a href="glossary.html#task-work-hours">タスクの所要</a>(開始〜完了の経過。待ち・並行を含み、工数ではない)</span>
            <strong data-testid="cover-tasks-work">{hoursText(ts.workMs / H)}</strong>
            <span class="ref-n">比べられる完了タスク {int(ts.included)} 件の合計(稼働時間帯 {taskWh} で数えた)。比には入れていません</span>
          </p>
          <p class="task-count" data-testid="effect-task-count">
            比べられる完了タスク <strong data-testid="cover-tasks-included">{int(ts.included)}</strong> 件 / 紐づいたタスク {int(ts.tasks)} 件{#if doneAtSourceText(ts.includedSources)}<span class="sep" aria-hidden="true">・</span><span data-testid="cover-tasks-sources">{doneAtSourceText(ts.includedSources)}</span>{/if}
            <a class="more-link" href="#tasks">タスクごとの値<Icon name="arrow-right" class="trail" /></a>
          </p>
          {#if quality || kept}
            <div class="facts sep" data-testid="effect-quality">
              {#if quality}
                <div class="fact" data-testid="effect-quality-verdicts">
                  <span class="fk">成果の扱い(LLM の判定): 直し・不採用の割合</span>
                  <span class="fv" class:off={quality.rate == null} data-testid="effect-quality-rate">{quality.rate == null ? '—' : percent(quality.rate, 1)}</span>
                  <span class="fn">{#if quality.judgedSessions === 0}比べられる完了タスクに紐づいたセッションに、依頼ごとの判定がありません{:else}比べられる完了タスクに紐づいた {int(quality.sessions)} セッション(判定のある {int(quality.judgedSessions)} セッション。1 セッションを 1 回だけ数える)の、判定できた作業の依頼 {int(quality.workDecided)} 件のうち、直し {int(quality.fix)}・不採用 {int(quality.rejected)}{#if quality.rate == null}。下限 {int(quality.min)} 件に届かないので割合は出していません{/if}{/if}</span>
                </div>
              {/if}
              {#if kept}
                <div class="fact" data-testid="effect-quality-retention">
                  <span class="fk">AI の変更の残存(VCS の記録。まとまり)</span>
                  <span class="fv" class:off={kept.rate == null} data-testid="effect-quality-kept">{kept.rate == null ? '—' : percent(kept.rate, 1)}</span>
                  <span class="fn">{keptWhy}。残っているかの記録で、良し悪しではありません</span>
                </div>
              {/if}
            </div>
          {/if}
        {/if}
        <!-- 最後の行: (成果の扱い・残存の欄があれば)1 つの点数にしない旨と、右端に「信じてよいか」へのリンク -->
        <div class="foot-row">
          {#if quality || kept}
            <p class="facts-note" data-testid="effect-quality-note">成果の扱い(LLM の判定)と AI の変更の残存(VCS の記録)は別の数え方で、1 つの点数にしません。</p>
          {/if}
          <a class="trust-link" href="#trust" data-testid="effect-trust-link">数字の確かさは 信じてよいか<Icon name="arrow-right" class="trail" /></a>
        </div>
      </div>
    </div>
  </div>
</section>

<style>
  /* 概況の最初の節。絞り込みの行のすぐ下なので、節の間の既定より上を詰める(最初の 1 画面に主役の枠と「どこで効くか」の頭を収める) */
  .effect {
    margin-top: 12px;
  }
  /* タスク単位で出せないときの案内・人で絞っているときの 1 文(見出しの下の 1 文) */
  .task-hint,
  .person-note {
    margin: -4px 0 8px;
    font-size: var(--fs-table);
    color: var(--ink-2);
    max-width: 120ch;
  }
  .person-note {
    color: var(--ink);
  }
  .person-note + .task-hint {
    margin-top: 0;
  }
  /* 主役の枠: 1 枚の面。面の幅 700px 以上で左に主役の組、右に費用などの欄(700〜1000px は半分ずつ、1000px 以上は 5 : 7)。狭い幅は縦に並べる */
  .card {
    container-type: inline-size;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: 16px 24px 12px;
  }
  .main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'hero' 'right' 'foot';
    gap: 16px 32px;
  }
  .hero {
    grid-area: hero;
    /* 2 つの時間を横に並べるか縦に積むかは、この列の幅で決める */
    container-type: inline-size;
    min-width: 0;
  }
  .right,
  .foot {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    /* 欄の列の数は、置き場の幅で決める */
    container-type: inline-size;
  }
  .right {
    grid-area: right;
    /* 縦に並ぶ狭い幅では、主役の列との間を 1px の線で区切る */
    border-top: 1px solid var(--rule);
    padding-top: 12px;
  }
  .foot {
    grid-area: foot;
  }
  /* 中くらいの面(1024px の画面など): 左に主役の組(2 つの時間を横に並べられる幅)、右に費用の欄。帯・札・参考の行・成果の扱いの欄は 2 つの列の下に幅いっぱい */
  @container (min-width: 700px) {
    .main {
      grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
      grid-template-areas: 'hero right' 'foot foot';
    }
    .right {
      border-top: 0;
      padding-top: 0;
    }
  }
  /* 広い面: 左に主役の組、右の列に費用の欄とその下の帯・札・参考の行・成果の扱いの欄(主役の列が縦に長いので、右の列の下の空きに置いて枠を低く保つ) */
  @container (min-width: 1000px) {
    .main {
      grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
      grid-template-rows: auto 1fr;
      grid-template-areas: 'hero right' 'hero foot';
      row-gap: 10px;
    }
  }

  /* 主役の組: 2 つの時間。各列は 項目名・値・母集団・幅・細い棒 の 5 段で、横に並べたときは段をそろえる(subgrid。項目名の行数が違っても、値と棒の高さがそろう。
     AI の側の幅の段は空けておき、棒の段が人手の側とそろう) */
  .times {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2px 24px;
  }
  .time {
    display: grid;
    grid-template-rows: subgrid;
    grid-row: span 5;
    min-width: 0;
    /* container-type を付けない(包含のある要素は subgrid にならず、段がそろわない)。字の大きさは主役の列の幅(.hero)で抑える */
  }
  /* 縦に積むときは、2 つの時間の間を空ける */
  .time + .time {
    margin-top: 12px;
  }
  /* 横に並べるのは、主役の列が 2 つの値を主役に近い大きさで置ける幅のとき(列の幅は px で決める。em は列の字の大きさで変わるため) */
  @container (min-width: 340px) {
    .times {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .time + .time {
      margin-top: 0;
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
  /* 値の直下の母集団の 1 行(人手と AI で同じ形。幅の行より 1 段弱く) */
  .time-of {
    grid-row: 3;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .time-sub {
    grid-row: 4;
  }
  /* 2 つの時間の細い棒(同じ物差し。値の字は繰り返さない)。値の段がそろうよう、5 段目に置く */
  .track {
    grid-row: 5;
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

  /* 組の下の、どのセッション・タスクの値かの 1 文 */
  .hero-scope {
    margin: 10px 0 0;
    font-size: var(--fs-table);
    font-weight: 400;
    color: var(--ink-2);
    max-width: 52ch;
  }
  .hero-why,
  .hero-note,
  .hero-fixed {
    margin: 6px 0 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    max-width: 52ch;
  }
  .times + :is(.hero-why, .hero-note) {
    margin-top: 10px;
  }
  .hero-why + .hero-scope {
    margin-top: 6px;
  }
  .hero-why,
  .hero-fixed {
    color: var(--ink);
  }
  /* 比の小さな 1 行: 上の 1px の線で区切り、項目名(用語のリンク)・墨の値・幅を 1 行に。補足はその下に淡墨で */
  .ratio {
    margin: 10px 0 0;
    padding-top: 6px;
    border-top: 1px solid var(--rule);
    max-width: 52ch;
  }
  .ratio-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 8px;
    margin: 0;
    font-size: var(--fs-table);
  }
  .ratio-k {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    color: var(--ink-2);
    text-decoration-color: var(--rule-strong);
  }
  .ratio-k:hover {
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
  .ratio-n {
    margin: 0;
    font-size: var(--fs-note);
    color: var(--ink-3);
  }
  .hero-src {
    margin: 6px 0 0;
    font-size: var(--fs-note);
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }

  /* 参考の行(タスクの所要。比に入れない値なので棒にせず 1 行で。名前のリンクは押す的 24px 以上) */
  .ref-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 8px;
    margin: 0;
    padding-top: 6px;
    border-top: 1px solid var(--rule);
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .ref-line strong {
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  .ref-k a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    color: inherit;
    text-decoration-color: var(--rule-strong);
  }
  .ref-k a:hover {
    color: var(--accent);
  }
  .ref-n {
    color: var(--ink-3);
  }
  /* タスク単位の件数と、タスクの節へのリンク */
  .task-count {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 8px;
    margin: -4px 0 0;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .task-count strong {
    color: var(--ink);
  }
  .task-count .more-link {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    margin-left: auto;
    font-size: 0.8125rem;
  }

  /* 推定が覆う範囲: 判定済み ÷ 表示中のセッションの細い帯 */
  .cover {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    padding-top: 8px;
    border-top: 1px solid var(--rule);
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .cover-k {
    color: var(--ink-2);
  }
  .band {
    position: relative;
    flex: 0 1 200px;
    min-width: 80px;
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
    /* 覆う範囲は系列ではなく割合なので、系列の色(青・橙)を使わず墨で塗る(橙の濃い塗りは、人手の推定の値にも注意の色にも見える) */
    background: var(--ink-2);
    border-radius: var(--r-bar);
    transition: var(--bar-move);
  }
  .cover-v strong {
    color: var(--ink);
  }
  .sep {
    margin: 0 0.3em;
    color: var(--ink-3);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .notes-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 12px;
  }
  .more {
    margin: 0 0 0 auto;
    font-size: 0.8125rem;
  }
  .more a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
  }

  /* 費用と成果の扱い・残存の小さな欄。欄の間は縦の 1px の線(カードを入れ子にしない)。置き場の幅に応じて 1〜3 列 */
  .facts {
    position: relative;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(13em, 1fr));
    margin: 0 0 0 -14px;
    /* 行の先頭の欄の左の線(margin-left: -1px で外へ出したもの)を切り落とす。欄の字は列の左端にそろう */
    overflow: clip;
  }
  /* 2 つ目の欄の組(成果の扱い・残存)は、上を 1px の線で区切る(左へはみ出した 14px には引かない) */
  .facts.sep::before {
    content: '';
    position: absolute;
    top: 0;
    left: 14px;
    right: 0;
    border-top: 1px solid var(--rule);
  }
  .fact {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    padding: 0 14px 4px;
    border-left: 1px solid var(--rule);
    /* 折り返した行の先頭の欄でも、左の線を外枠の外へ逃がして見せない */
    margin-left: -1px;
  }
  .facts.sep .fact {
    padding-top: 8px;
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
  /* 注意(記録が一部だけ・AI の実働が短い)。印 + 言葉 + warn の色。良し悪しの色は付けない */
  .warn-mark {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    color: var(--warn);
  }
  .fn.warn-mark {
    font-size: var(--fs-note);
  }
  .ratio-row .warn-mark {
    font-size: var(--fs-note);
  }
  .warn-mark :global(svg.icon) {
    align-self: center;
    flex: none;
  }
  .facts-note {
    margin: -2px 0 0;
    font-size: var(--fs-note);
    color: var(--ink-3);
    max-width: none;
  }
  /* 最後の行: 1 つの点数にしない旨と、右端の「信じてよいか」へのリンク */
  .foot-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 16px;
    margin-top: auto;
  }
  .foot-row .facts-note {
    flex: 1 1 24em;
    margin: 0;
  }
  .trust-link {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    margin-left: auto;
    font-size: 0.8125rem;
  }
  @media (max-width: 720px) {
    .card {
      padding: 16px 16px 12px;
    }
  }
  /* 狭い幅で欄が 1 列になったら、縦の線をやめて上の線で区切る */
  @container (max-width: 26em) {
    .facts {
      margin-left: 0;
    }
    .facts.sep::before {
      left: 0;
    }
    .fact {
      margin-left: 0;
      padding-left: 0;
      border-left: 0;
      border-top: 1px solid var(--rule);
      padding-top: 6px;
    }
    .fact:first-child {
      border-top: 0;
      padding-top: 0;
    }
    .facts.sep .fact:first-child {
      padding-top: 8px;
    }
  }
  /* ハイコントラスト(forced-colors): 塗りが消えるので、記録は塗り、推定は破線の枠、帯は枠で描く */
  @media (forced-colors: active) {
    .bar,
    .whisker,
    .band,
    .band-fill {
      forced-color-adjust: none;
    }
    .bar.rec,
    .band-fill {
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
    .band {
      background: Canvas;
      border-color: CanvasText;
    }
  }
</style>
