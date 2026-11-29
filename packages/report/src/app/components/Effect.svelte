<script lang="ts">
  import Icon from './Icon.svelte';
  import type { Aggregate } from '../../lib/aggregate.ts';
  import { activeTotal, dec, int, percent } from '../../lib/format.ts';
  import { judgmentOrigins, judgmentOriginText } from '../../lib/judgment-labels.ts';
  import { judgeHint } from '../../lib/hints.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, effortRatioRange, gatedEffortRatio, hoursPairText, hoursRangeText, hoursShareText, hoursText, ratioRangeText, ratioScopeText, ratioText, ratioWhyText } from '../../lib/effort-ratio.ts';
  import { COST_PARTIAL_TEXT, costPartial, costRecordText, perHourText, usdText } from '../../lib/cost.ts';
  import { REASON_LABEL, RETENTION_MIN_SESSIONS } from '../../lib/retention.ts';
  import { doneAtSourceText, taskIncludedNote, workHoursText } from '../../lib/tasks.ts';
  import { effectCost, taskEffectState, taskQuality, taskRangeWhyText, taskRatioScopeText, taskRetention, taskSessionsFewText } from '../../lib/task-effect.ts';
  import type { ReportData, SessionSummary, TasksReport } from '../../lib/types.ts';
  import Explain from './Explain.svelte';

  // 概況の最初の節「効いているか」。上長が投資を続けるかを決める主役の枠。
  // 主役の比はどちらの単位でも同じ物差しの「推定人手工数 ÷ AI の実働」。
  // 管理ツールのタスクの記録があり、比べられる完了タスク(と、そのうち実働の記録があるタスク)が下限以上なら、タスク単位(比べられる完了タスクの合計どうし)。
  // そうでなければ、セッション単位(比と棒は、合計に入れた推定と実働の記録の両方があるセッション(集計の ratioBase)だけで数える)。
  // タスクの所要(開始〜完了の経過)は待ち・並行を含み工数ではないので、比に入れず参考の行に出す。
  // タスクの値は集計したときのもの(tasks.items)で絞り込みに従わず、セッションの値は絞り込み後の集計(agg)から。
  // 枠の下段に費用(定価換算の目安)と、タスク単位のときは成果の扱い(LLM の判定)と AI の変更の残存(VCS の記録)を別々の欄に置く(1 つの点数にしない)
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
  /** 比の幅(推定の幅の下端・上端 ÷ AI の実働)。比を出すときだけ */
  const range = $derived(gated.ratio != null ? effortRatioRange(o) : null);
  const rb = $derived(o.ratioBase);
  /** 比の母集団(推定と実働の記録の両方がある)が、合計に入れた推定より少ないか(少なければ、合計に入れた推定の合計を別の札で出す) */
  const partial = $derived(rb.sessions < o.humanSessions);
  /**
   * 2 本の棒の値。比の母集団(推定と実働の記録の両方があるセッション)で数え、比と同じ棒に母集団の違う値を並べない。
   * 母集団が無い(合計に入れた推定のどれにも実働の記録が無い)ときは、人手の推定は合計に入れた推定の合計で、AI の実働は記録なし
   */
  const bar = $derived.by((): { human: number; low: number; high: number; ai: number | null } =>
    rb.sessions > 0 ? { human: rb.hours, low: rb.low, high: rb.high, ai: rb.activeMs / H } : { human: o.humanHours, low: o.humanLow, high: o.humanHigh, ai: null },
  );
  /** 但し書きの札があるか(偏り・確信度の低い推定・中央値・合計に入れた推定の合計。推定のあるときだけ) */
  const hasChips = $derived(mode === 'estimate' && (!!o.humanSkew || o.humanUncertain.sessions > 0 || o.humanMedian != null || partial));
  const aiH = $derived(bar.ai ?? 0);
  /** 物差しの最大(幅の上端が収まるように) */
  const max = $derived(Math.max(bar.high, bar.human, aiH) || 1);
  const pct = (v: number, m: number): number => Math.max(0, Math.min(100, (v / m) * 100));
  /** 棒の幅。0 より大きい値は、物差しに比べて小さくても 2px は描く(0 と、ごく小さい値を分ける) */
  const w = (v: number, m: number): string => (v > 0 ? `max(2px, ${pct(v, m)}%)` : '0');
  /** 判定の出所(表示中の判定済みセッションの、各判定の記録から数えた件数) */
  const provenance = $derived(judgmentOriginText(judgmentOrigins(sessions), meta));
  const coverShare = $derived(o.sessions > 0 ? o.judgedSessions / o.sessions : 0);
  /** 実働の記録が無いセッション(推定が覆う範囲を実働で見るときは、分母にも分子にも入れない) */
  const noActive = $derived(Math.max(0, o.sessions - o.sessionsWithActive));
  const aiScope = $derived(rb.sessions > 0 ? `2 本とも、推定と実働の記録がある ${int(rb.sessions)} セッションの合計` : `合計に入れた推定 ${int(o.humanSessions)} セッションのどれにも実働の記録がありません`);
  const barsLabel = $derived(
    `人手でやった場合の推定 ${hoursPairText(bar.human, [aiH])}(幅 ${hoursRangeText(bar.low, bar.high)})、AI の実働 ${bar.ai == null ? '記録なし' : hoursPairText(aiH, [bar.human])}(${aiScope})。` +
      (gated.ratio != null ? `推定人手工数 ÷ AI の実働は ${ratioText(gated.ratio)}(${ratioRangeText(range)})。` : ratioWhyText(gated, o)),
  );

  // タスク単位(比べられる完了タスクのうち実働の記録があるタスクの、推定人手工数と AI の実働。値はタスクごとの集計 tasks.items を足したもの)
  const ts = $derived(tasks?.summary ?? null);
  const taskWh = $derived(tasks ? workHoursText(tasks.workHours) : '');
  const taskBars = $derived.by(() => {
    if (tm.mode !== 'tasks') return null;
    const human = tm.hours;
    const ai = tm.activeMs / H;
    const low = tm.low ?? human;
    const high = tm.high ?? human;
    return { human, ai, low, high, max: Math.max(human, ai, high) || 1 };
  });
  /** タスクの組の値(同じ物差しの棒の横。1 時間未満は分・秒に時間を添える) */
  const taskText = $derived(taskBars ? { human: hoursPairText(taskBars.human, [taskBars.ai]), ai: hoursPairText(taskBars.ai, [taskBars.human]) } : null);
  const taskAiScope = $derived(tm.mode === 'tasks' ? `2 本とも、実働の記録がある比べられる完了タスク ${int(tm.base)} 件の合計` : '');
  const taskLabel = $derived(
    tm.mode === 'tasks' && taskText && taskBars
      ? `推定人手工数 ${taskText.human}(${tm.low != null && tm.high != null ? `幅 ${hoursRangeText(tm.low, tm.high)}` : '幅は出していません'})、AI の実働 ${taskText.ai}(${taskAiScope})。推定人手工数 ÷ AI の実働は ${ratioText(tm.ratio)}${tm.range ? `(${ratioRangeText(tm.range)})` : ''}。`
      : '',
  );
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

{#snippet perHour()}
  <!-- 推定人手 1 時間あたりの AI の費用: 人件費の単価と比べられる物差しとして、主役の数字の近くに置く(母集団は比と同じ) -->
  <div class="hero-per" data-testid="effect-cost-per-hour">
    <span class="per-k">推定人手 1 時間あたりの AI の費用</span>
    <span class="per-v" class:off={cost.perHour.perHour == null} data-testid="effect-cost-per-hour-usd">{usdText(cost.perHour.perHour)}</span>
    <span class="per-n" data-testid="effect-cost-per-hour-scope">{perHourWhy}</span>
  </div>
{/snippet}

<section class="section effect" id="effect" aria-labelledby="effect-h" data-mode={tm.mode} data-state={tm.mode === 'tasks' ? 'tasks' : mode === 'estimate' ? (gated.ratio != null ? 'ratio' : gated.why) : mode} data-testid="effect">
  <div class="section-head explained">
    <h2 id="effect-h">効いているか</h2>
    <Explain of="効いているか" testid="effect-explain">
      {#if tm.mode === 'tasks'}
        <p>管理ツールのタスクのうち、比べられる完了タスク(完了の時刻が分かり、紐づいたセッションに確信度の低くない推定人手工数があるもの)について、推定人手工数(紐づいたセッションの LLM の推定)の合計を、AI の実働(同じセッションの実働の記録)の合計で割った比です。セッションの単位の比と同じ物差しです。紐づいたセッションのどれかに実働の記録が無いタスクは比に入れません(実働の記録が無いセッションの推定を分子に入れると、比が膨らむため)。いくつかのタスクに数えるセッションの値は、タスクの数で等分します。比べられる完了タスク(と、そのうち比に入れるタスク)が下限({int(ts?.ratioMin ?? 0)} 件)に届かないときと、比に入れるタスクに数えるセッション(推定と実働の記録の両方があるもの。いくつかのタスクに数えるセッションも 1 件)がセッションの単位の比と同じ下限({int(EFFORT_RATIO_MIN_SESSIONS)} 件)に届かないときは、セッションの単位で出します(1 つのセッションをいくつかのタスクに等分すると、タスクの数が足りても、数件のセッションの推定で比が決まるため)。</p>
        <p>比の幅は、比に入れたタスクに数えるセッションの推定の幅の下端・上端を、同じ決まり(タスクの数で等分。確信度の低い推定は入れない)で足し、同じ AI の実働で割ったものです。</p>
        <p>タスクの所要(最初のセッションの開始から完了を確認した時刻までの、稼働時間帯に入る時間)は、AI を使っていない時間(待ち・ほかの作業)と並行したタスクの時間を含み、工数ではないので比に入れず、参考として出します。所要で割った比は<a href="#tasks">管理ツールのタスク</a>の節にあります。</p>
      {:else}
        <p>推定人手工数は、同じ成果を人が AI なしで出す場合の時間を LLM に推定させた値です(推定であり実測ではありません)。AI の実働は記録から数えた、同じセッションの実働時間です。</p>
        <p>未判定のセッションは両側の比較から除いています。比と 2 本の棒は、合計に入れた推定と実働の記録の両方があるセッションだけで数えます(実働の記録が無いセッションの推定を分子に入れると、比が膨らむため)。比は、そのセッションが {int(EFFORT_RATIO_MIN_SESSIONS)} 件以上のときだけ出します(数件の比は、その数件の推定でほぼ決まるため)。比の幅は、推定の幅の下端と上端を同じ AI の実働で割ったものです。</p>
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
        <!-- 項目名は用語の説明へのリンク(比が何を含まないかを、そこで読める)。どちらの単位でも同じ物差し・同じ言葉 -->
        <a class="hero-k" href="glossary.html#human-vs-ai">推定人手工数 ÷ AI の実働</a>
        {#if tm.mode === 'tasks'}
          <span class="hero-v" data-testid="effect-ratio">{ratioText(tm.ratio)}</span>
          {#if tm.range}<span class="hero-range" data-testid="effect-ratio-range">{ratioRangeText(tm.range)}</span>{:else}<span class="hero-range off" data-testid="effect-ratio-range-why">{taskRangeWhyText(tm.rangeWhy) || '幅は出していません'}</span>{/if}
          <p class="hero-scope" data-testid="effect-ratio-scope">{taskRatioScopeText(tm)}</p>
          {@render perHour()}
          <p class="hero-note" data-testid="effect-ratio-note">LLM の推定で、実測ではありません。人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です。1 を超えるほど、人手より短い時間で済んだと推定されます。</p>
          <p class="hero-fixed" data-testid="effect-tasks-fixed">タスクの値は集計したときのもので、上の絞り込みに従いません。</p>
        {:else if mode === 'estimate'}
          {#if gated.ratio != null}
            <span class="hero-v" data-testid="effect-ratio">{ratioText(gated.ratio)}</span>
            {#if range}<span class="hero-range" data-testid="effect-ratio-range">{ratioRangeText(range)}</span>{/if}
            <!-- 大きな数字だけを読む人が全体の比と受け取らないよう、どのセッションの比か(表示中のうち比の母集団・合計に入れた推定・判定済みの違い)を幅のすぐ下に置く -->
            <p class="hero-scope" data-testid="effect-ratio-scope">{ratioScopeText(o)}</p>
          {:else}
            <span class="hero-v off" data-testid="effect-ratio">—</span>
            <p class="hero-why" data-testid="effect-ratio-why">{ratioWhyText(gated, o)}</p>
          {/if}
          {@render perHour()}
          <!-- 限定の文は用語の説明(human-vs-ai)の言い方のまま。比を出さないときは、比の読み方の文を出さない -->
          <p class="hero-note" data-testid="effect-ratio-note">LLM の推定で、実測ではありません。人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です。{#if gated.ratio != null}1 を超えるほど、人手より短い時間で済んだと推定されます。{/if}</p>
          <p class="hero-src">{provenance}</p>
        {:else if mode === 'unjudged'}
          <span class="hero-v off" data-testid="effect-ratio">未判定</span>
          <p class="hero-note" data-testid="effect-unjudged">LLM による推定はまだありません。{judgeHint('工数', { editable })}</p>
          {@render perHour()}
        {:else if mode === 'none-in-filter'}
          <span class="hero-v off" data-testid="effect-ratio">—</span>
          <p class="hero-note" data-testid="effect-none">この絞り込みには判定済みのセッションがありません(判定済み {int(meta.items)} セッション)。</p>
          {@render perHour()}
          <p class="hero-src">{provenance}</p>
        {:else}
          <span class="hero-v off" data-testid="effect-ratio">—</span>
          <p class="hero-note" data-testid="effort-uncertain">LLM の推定。判定済み {int(o.judgedSessions)} セッションはどれも確信度の低い推定(計 {dec(o.humanUncertain.hours)} 時間)なので、合計にしていません</p>
          {@render perHour()}
          <p class="hero-src">{provenance}</p>
        {/if}
      </div>

      <div class="right">
        {#if tm.mode === 'tasks' && taskBars && taskText && ts}
          <!-- タスク単位: 比に入れたタスクの推定人手工数と AI の実働を、同じ物差しの棒で並べる(セッション単位の 2 本と同じ描き分け) -->
          <div class="bars" role="img" aria-label={taskLabel} data-testid="effect-bars">
            <div class="row">
              <span class="name">人手でやった場合(LLM の推定)<span class="est-tag">推定</span></span>
              <span class="track">
                <span class="bar est" style="width:{w(taskBars.human, taskBars.max)}"></span>
                {#if tm.low != null && tm.high != null}<span class="whisker" style="left:{pct(taskBars.low, taskBars.max)}%;width:{pct(taskBars.high, taskBars.max) - pct(taskBars.low, taskBars.max)}%"></span>{/if}
              </span>
              <span class="val"><strong data-testid="cover-tasks-human">{taskText.human}</strong><span class="sub" data-testid="cover-tasks-human-range">{tm.low != null && tm.high != null ? `幅 ${hoursRangeText(tm.low, tm.high)}` : '幅は出していません'}</span></span>
            </div>
            <div class="row">
              <span class="name">AI の実働(記録)</span>
              <span class="track"><span class="bar rec" style="width:{w(taskBars.ai, taskBars.max)}"></span></span>
              <span class="val"><strong data-testid="cover-tasks-active">{taskText.ai}</strong><span class="sub">{taskAiScope}</span></span>
            </div>
          </div>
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
        {:else if mode === 'estimate'}
          <div class="bars" role="img" aria-label={barsLabel} data-testid="effect-bars">
            <div class="row">
              <span class="name">人手でやった場合(LLM の推定)<span class="est-tag">推定</span></span>
              <span class="track">
                <span class="bar est" style="width:{w(bar.human, max)}"></span>
                <span class="whisker" style="left:{pct(bar.low, max)}%;width:{pct(bar.high, max) - pct(bar.low, max)}%"></span>
              </span>
              <span class="val"><strong data-testid="effect-human">{hoursPairText(bar.human, [aiH])}</strong><span class="sub">幅 {hoursRangeText(bar.low, bar.high)}</span></span>
            </div>
            <div class="row">
              <span class="name">AI の実働(記録)</span>
              <span class="track"><span class="bar rec" style="width:{w(aiH, max)}"></span></span>
              <span class="val"><strong class:off={bar.ai == null} data-testid="effect-ai">{bar.ai == null ? '記録なし' : hoursPairText(aiH, [bar.human])}</strong><span class="sub" data-testid="effect-ai-scope">{aiScope}</span></span>
            </div>
          </div>
        {:else}
          <div class="ai-only">
            <span class="name">AI の実働(記録)</span>
            <strong class="ai-total" data-testid="effect-ai-total">{activeTotal(o.activeMs)}</strong>
            <span class="sub">表示中 {int(o.sessions)} セッションの合計。人手の推定が無いので、対比の棒は描いていません</span>
          </div>
        {/if}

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
                  <!-- 比の母集団より広い、合計に入れた推定全体の合計(棒とは母集団が違うので、棒の行に並べず札にする) -->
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
      </div>

      <!-- 棒の下: 費用(どちらの単位でも)と、タスク単位のときは成果の扱い(LLM の判定)と AI の変更の残存(VCS の記録)。面の中を 1px の線で区切る(カードを入れ子にしない)。
           広い面では左の主役の列が縦に長いので、右の列の棒の下の空きに置いて枠を低く保つ(最初の 1 画面に「どこで効くか」の頭まで入れる)。
           中くらいの面では左右の列の下に幅いっぱいで置く -->
      <div class="foot">
        <div class="facts" data-testid="effect-facts">
          <div class="fact" data-testid="effect-cost">
            <a class="fk" href="glossary.html#ai-cost">AI の費用(定価換算の目安)</a>
            <span class="fv" class:off={cost.tally.usd == null} data-testid="effect-cost-usd">{cost.tally.usd == null ? '記録なし' : usdText(cost.tally.usd)}</span>
            <span class="fn" data-testid="effect-cost-scope">{costScope}。{costRecordText(cost.tally, int)}</span>
            {#if costPart}
              <span class="fn warn-mark" data-testid="effect-cost-partial"><Icon name="warn" /><span><span class="sr-only">注意: </span>{COST_PARTIAL_TEXT}</span></span>
            {/if}
          </div>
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
        <div class="foot-row">
          <p class="facts-note" data-testid="effect-cost-note">費用は 1 AIU = 1 AI クレジット($0.01)とみなした目安です。プランに含まれる枠と割引を引いていないので、請求額ではありません。{#if quality}成果の扱い(LLM の判定)と AI の変更の残存(VCS の記録)は別の数え方で、1 つの点数にしません。{/if}</p>
          <a class="trust-link" href="#trust" data-testid="effect-trust-link">数字の確かさは 信じてよいか<Icon name="arrow-right" class="trail" /></a>
        </div>
      </div>
    </div>
  </div>
</section>

<style>
  /* 概況の最初の節。タブの帯のすぐ下なので、節の間の既定より上を詰める(最初の 1 画面に主役の枠と「どこで効くか」の頭を収める) */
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
  /* 主役の枠: 1 枚の面。広い幅では左に主役の数字、右に対比の棒(4 : 8。中くらいの幅は半分ずつ)。狭い幅は縦に並べる */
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
  }
  .right {
    grid-area: right;
  }
  .foot {
    grid-area: foot;
    min-width: 0;
  }
  /* 面の幅が中くらい(1024px の画面など)では左右を半分ずつにし、費用の欄は 2 つの列の下に幅いっぱいで置く。
     4 : 8 のままだと左の列が細く、限定の文が 5 行に折れて枠が縦に伸びる */
  @container (min-width: 700px) {
    .main {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      grid-template-areas: 'hero right' 'foot foot';
    }
  }
  /* 広い面では、費用の欄を右の列の棒の下に置く(主役の列が縦に長く、右の列の下が空くため)。残りの高さは下の行が受け、欄は上に詰める */
  @container (min-width: 1000px) {
    .main {
      grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
      grid-template-rows: auto 1fr;
      grid-template-areas: 'hero right' 'hero foot';
      row-gap: 0;
    }
    .foot {
      align-self: start;
    }
  }
  /* 主役の数字の大きさは、左の列の幅でも抑える(数と単位の間は改行しないので、文字を大きくしたときに右の列へはみ出さないように) */
  .hero {
    container-type: inline-size;
    min-width: 0;
  }
  .hero-k {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    font-size: var(--fs-note);
    color: var(--ink-2);
    text-decoration-color: var(--rule-strong);
  }
  .hero-k:hover {
    color: var(--accent);
  }
  .hero-range {
    display: block;
    margin-top: 2px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--ink-2);
  }
  /* 幅を出さないときの理由(幅の場所に、幅より 1 段弱く) */
  .hero-range.off {
    font-size: var(--fs-note);
    font-weight: 400;
    color: var(--ink-3);
    max-width: 44ch;
  }
  /* 比の幅の下の、どのセッション・タスクの比か(幅より 1 段弱く) */
  .hero-scope {
    margin: 2px 0 0;
    font-size: var(--fs-table);
    font-weight: 400;
    color: var(--ink-2);
    max-width: 44ch;
  }
  /* この画面でいちばん大きい字(1 画面に 1 つ)。等幅数字にしない */
  .hero-v {
    display: block;
    margin-top: 2px;
    font-size: min(var(--fs-hero), 20cqi);
    font-weight: 600;
    line-height: 1.1;
    letter-spacing: -0.02em;
  }
  /* 比を出さないときの「—」「未判定」は、主役の大きさにしない(空の値を大きな字で見せない) */
  .hero-v.off {
    font-size: var(--fs-metric);
    color: var(--ink-3);
    letter-spacing: 0;
    line-height: 1.25;
  }
  /* 推定人手 1 時間あたりの AI の費用(主役の数字の近く。項目名と値を 1 行に、母集団はその下に淡墨で) */
  .hero-per {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 8px;
    margin: 8px 0 0;
    padding-top: 6px;
    border-top: 1px solid var(--rule);
    max-width: 44ch;
  }
  .per-k {
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .per-v {
    font-size: 1.125rem;
    font-weight: 600;
    line-height: 1.3;
    font-variant-numeric: tabular-nums;
  }
  .per-v.off {
    color: var(--ink-3);
  }
  .per-n {
    flex-basis: 100%;
    font-size: var(--fs-note);
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }
  .hero-why,
  .hero-note,
  .hero-fixed {
    margin: 6px 0 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    max-width: 44ch;
  }
  .hero-why,
  .hero-fixed {
    color: var(--ink);
  }
  .hero-src {
    margin: 6px 0 0;
    font-size: var(--fs-note);
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }
  .right {
    container-type: inline-size;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  /* 対比の棒: 名前 | 棒 | 値 の 3 列。値は墨の字(系列の色を字に付けない)。
     列の幅は中身から決め(文字を大きくしても値がはみ出さない)、行どうしは subgrid で同じ列にそろえる(棒の根元を同じ位置にする)。
     狭い幅では、名前と値を 1 行に並べ、その下に棒を幅いっぱいに置く(3 つを縦に積むと、棒の組が倍の高さになる) */
  .bars {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px 12px;
  }
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, max-content);
    grid-template-areas: 'name val' 'track track';
    gap: 2px 12px;
    align-items: baseline;
  }
  .row > .name {
    grid-area: name;
  }
  .row > .track {
    grid-area: track;
  }
  /* 値は太字の数を名前の行の右に、補足(幅・記録のある件数)を棒の下の行に置く(補足まで名前の行に並べると、名前が折れて行が伸びる) */
  .row > .val {
    display: contents;
  }
  .row > .val > strong {
    grid-area: val;
    text-align: right;
  }
  .row > .val > .sub {
    grid-area: sub;
  }
  .row:has(> .val > .sub) {
    grid-template-areas: 'name val' 'track track' 'sub sub';
  }
  @container (min-width: 640px) {
    .bars {
      grid-template-columns: minmax(8em, max-content) minmax(96px, 1fr) minmax(7em, max-content);
      gap: 6px 12px;
    }
    .row {
      grid-column: 1 / -1;
      grid-template-columns: subgrid;
      grid-template-areas: none;
      align-items: center;
    }
    .row:has(> .val > .sub) {
      grid-template-areas: none;
    }
    .row > :is(.name, .track, .val) {
      grid-area: auto;
    }
    .row > .val {
      display: flex;
    }
    .row > .val > :is(strong, .sub) {
      grid-area: auto;
      text-align: left;
    }
  }
  .name {
    font-size: 0.8125rem;
    color: var(--ink);
    min-width: 0;
  }
  .track {
    position: relative;
    display: block;
    height: 20px;
  }
  /* 棒の根元は直角、値の側の端だけ角 4px */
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
  .val {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 8px;
    min-width: 0;
  }
  .val strong {
    font-size: 0.9375rem;
    font-weight: 600;
  }
  /* 縦に並ぶ値の列は数字の幅をそろえる */
  .val {
    font-variant-numeric: tabular-nums;
  }
  .sub {
    font-size: var(--fs-note);
    color: var(--ink-3);
  }
  .ai-only {
    display: grid;
    gap: 2px;
  }
  .ai-total {
    font-size: var(--fs-field);
    font-weight: 600;
    line-height: 1.25;
  }
  /* 参考の行(タスクの所要。比に入れない値なので棒にせず、棒の下に 1 行で。名前のリンクは押す的 24px 以上) */
  .ref-line {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 8px;
    margin: 0;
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
    margin: 2px 0 0;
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
  /* 実働の記録が無いときの「記録なし」(値の場所に淡墨で) */
  .val strong.off {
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

  /* 棒の下の、費用と成果の扱い・残存の小さな欄。上を 1px の線で区切り、欄の間は縦の線(カードを入れ子にしない)。
     欄が 1 つならその幅、3 つ(タスク単位)なら面の幅に応じて 2〜3 列 */
  .facts {
    position: relative;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(13em, 1fr));
    margin: 6px 0 0 -14px;
    /* 行の先頭の欄の左の線(margin-left: -1px で外へ出したもの)を切り落とす。欄の字は棒の根元にそろう */
    overflow: clip;
  }
  /* 上の区切りの線は、棒の列の幅だけ(左へはみ出した 14px には引かない) */
  .facts::before {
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
    padding: 8px 14px 6px;
    border-left: 1px solid var(--rule);
    /* 折り返した行の先頭の欄でも、左の線を外枠の外へ逃がして見せない */
    margin-left: -1px;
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
  /* 記録が一部だけのときの注意(印 + 言葉 + warn の色。良し悪しの色は付けない) */
  .fn.warn-mark {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    color: var(--warn);
  }
  .fn.warn-mark :global(svg.icon) {
    align-self: center;
    flex: none;
  }
  /* 欄の下の 1 行と、右端の「信じてよいか」へのリンク */
  .foot-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 16px;
  }
  .facts-note {
    flex: 1 1 24em;
    margin: 0;
    padding: 2px 0 0;
    font-size: var(--fs-note);
    color: var(--ink-3);
    max-width: none;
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
    .facts::before {
      left: 0;
    }
    .fact {
      margin-left: 0;
      padding-left: 0;
      border-left: 0;
      border-top: 1px solid var(--rule);
    }
    .fact:first-child {
      border-top: 0;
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
