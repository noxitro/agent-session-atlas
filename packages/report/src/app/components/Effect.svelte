<script lang="ts">
  import Icon from './Icon.svelte';
  import type { Aggregate } from '../../lib/aggregate.ts';
  import { activeTotal, dec, int, percent } from '../../lib/format.ts';
  import { judgmentOrigins, judgmentOriginText } from '../../lib/judgment-labels.ts';
  import { judgeHint } from '../../lib/hints.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, effortRatioRange, gatedEffortRatio, hoursPairText, hoursRangeText, hoursShareText, hoursText, ratioRangeText, ratioScopeText, ratioText, ratioWhyText } from '../../lib/effort-ratio.ts';
  import { doneAtSourceText, taskIncludedNote, workHoursText } from '../../lib/tasks.ts';
  import type { ReportData, SessionSummary, TasksReport } from '../../lib/types.ts';
  import Explain from './Explain.svelte';

  // 概況の最初の節「AI の効果(推定)」。推定人手工数と、同じセッションの AI の実働を同じ物差しの棒で並べ、その比を主役の数字にする。
  // 比と 2 本の棒は、合計に入れた推定と実働の記録の両方があるセッション(集計の ratioBase)だけで数える(分子と分母の母集団をそろえる)。
  // 値はどれも絞り込み後の集計(agg)から。管理ツールのタスクの組だけは集計したときの値(tasks.summary)をそのまま出す(タスクの節と同じ)。
  // AI の変更の残存は LLM の判定と別の数なので、ここには混ぜない(AGENTS.md)
  let {
    agg,
    sessions = [],
    judged,
    meta,
    editable = false,
    tasks = null,
  }: {
    agg: Aggregate;
    /** 絞り込み後のセッション(判定の出所を、各判定の記録から数える) */
    sessions?: readonly SessionSummary[];
    judged: boolean;
    meta: ReportData['judgments'];
    /** serve から開き、判定のボタンがある(案内の文を分ける) */
    editable?: boolean;
    tasks?: TasksReport | null;
  } = $props();

  const o = $derived(agg.overall);
  const H = 3_600_000;
  /** どの形で出すか: 比まで出す / 推定はあるが比は下限などで出さない / 未判定 / この絞り込みに判定済みが無い / どれも確信度の低い推定 */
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

  // 管理ツールのタスクの組(比べられる完了タスクの 3 つの時間。比は出さない)
  const ts = $derived(tasks?.summary ?? null);
  const taskWh = $derived(tasks ? workHoursText(tasks.workHours) : '');
  const taskBars = $derived.by(() => {
    if (!ts || !ts.included) return null;
    const work = ts.workMs / H;
    const human = ts.humanHours;
    const ai = ts.aiActiveMs / H;
    return { work, human, ai, max: Math.max(work, human, ai) || 1 };
  });
  /** タスクの組の 3 つの値(同じ物差しの棒の横。1 時間未満は分・秒に時間を添える) */
  const taskText = $derived(taskBars ? { work: hoursPairText(taskBars.work, [taskBars.human, taskBars.ai]), human: hoursPairText(taskBars.human, [taskBars.work, taskBars.ai]), ai: hoursPairText(taskBars.ai, [taskBars.work, taskBars.human]) } : null);
  const taskLabel = $derived(ts && taskText ? `タスクの所要 ${taskText.work}、推定人手工数 ${taskText.human}(幅の記録なし)、AI の実働 ${taskText.ai}(比べられる完了タスク ${ts.included} 件の合計)` : '');
</script>

<section class="section effect" id="effect" aria-labelledby="effect-h" data-state={mode === 'estimate' ? (gated.ratio != null ? 'ratio' : gated.why) : mode} data-testid="effect">
  <div class="section-head explained">
    <h2 id="effect-h">AI の効果(推定)</h2>
    <Explain of="AI の効果(推定)" testid="effect-explain">
      <p>推定人手工数は、同じ成果を人が AI なしで出す場合の時間を LLM に推定させた値です(推定であり実測ではありません)。AI の実働は記録から数えた、同じセッションの実働時間です。</p>
      <p>未判定のセッションは両側の比較から除いています。比と 2 本の棒は、合計に入れた推定と実働の記録の両方があるセッションだけで数えます(実働の記録が無いセッションの推定を分子に入れると、比が膨らむため)。比は、そのセッションが {int(EFFORT_RATIO_MIN_SESSIONS)} 件以上のときだけ出します(数件の比は、その数件の推定でほぼ決まるため)。比の幅は、推定の幅の下端と上端を同じ AI の実働で割ったものです。</p>
      <p>推定が覆う範囲の「実働では」は、判定済みのセッションの実働 ÷ 表示中のセッションの実働です(実働の記録が無いセッションは、どちらにも入れません)。件数の割合と大きく違えば、判定が実働の長い(または短い)セッションに偏っています。</p>
      <p>確信度の低い推定は、合計にも比にも入れていません。それぞれの値は、セッション一覧と詳細ページにそのまま出ています。</p>
    </Explain>
  </div>

  <div class="card">
    <div class="main">
      <div class="hero">
        <!-- 項目名は用語の説明へのリンク(比が何を含まないかを、そこで読める) -->
        <a class="hero-k" href="glossary.html#human-vs-ai">推定人手工数 ÷ AI の実働</a>
        {#if mode === 'estimate'}
          {#if gated.ratio != null}
            <span class="hero-v" data-testid="effect-ratio">{ratioText(gated.ratio)}</span>
            {#if range}<span class="hero-range" data-testid="effect-ratio-range">{ratioRangeText(range)}</span>{/if}
            <!-- 大きな数字だけを読む人が全体の比と受け取らないよう、どのセッションの比か(比の母集団・合計に入れた推定・判定済みの違い)を幅のすぐ下に置く -->
            <p class="hero-scope" data-testid="effect-ratio-scope">{ratioScopeText(o)}</p>
          {:else}
            <span class="hero-v off" data-testid="effect-ratio">—</span>
            <p class="hero-why" data-testid="effect-ratio-why">{ratioWhyText(gated, o)}</p>
          {/if}
          <!-- 限定の文は用語の説明(human-vs-ai)の言い方のまま。比を出さないときは、比の読み方の文を出さない -->
          <p class="hero-note" data-testid="effect-ratio-note">LLM の推定で、実測ではありません。人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です。{#if gated.ratio != null}1 を超えるほど、人手より短い時間で済んだと推定されます。{/if}</p>
          <p class="hero-src">{provenance}</p>
        {:else if mode === 'unjudged'}
          <span class="hero-v off" data-testid="effect-ratio">未判定</span>
          <p class="hero-note" data-testid="effect-unjudged">LLM による推定はまだありません。{judgeHint('工数', { editable })}{#if editable}Copilot の AI クレジットを使う方法と、M365 Copilot などのチャットに貼る方法があります。{/if}</p>
        {:else if mode === 'none-in-filter'}
          <span class="hero-v off" data-testid="effect-ratio">—</span>
          <p class="hero-note" data-testid="effect-none">この絞り込みには判定済みのセッションがありません(判定済み {int(meta.items)} セッション)。</p>
          <p class="hero-src">{provenance}</p>
        {:else}
          <span class="hero-v off" data-testid="effect-ratio">—</span>
          <p class="hero-note" data-testid="effort-uncertain">LLM の推定。判定済み {int(o.judgedSessions)} セッションはどれも確信度の低い推定(計 {dec(o.humanUncertain.hours)} 時間)なので、合計にしていません</p>
          <p class="hero-src">{provenance}</p>
        {/if}
      </div>

      <div class="right">
        {#if mode === 'estimate'}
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

        {#if judged && meta.items > 0}
          <div class="cover" data-testid="effect-cover">
            <span class="cover-k">推定が覆う範囲</span>
            <span class="band" aria-hidden="true"><span class="band-fill" style="width:{pct(coverShare, 1)}%"></span></span>
            <span class="cover-v">判定済み <strong>{int(o.judgedSessions)}</strong> / {int(o.sessions)} セッション({percent(o.judgedSessions, o.sessions)})<span class="sep" aria-hidden="true">・</span><span data-testid="effect-cover-active">{#if o.sessionsWithActive > 0}実働では {hoursShareText(o.judgedActive.ms / H, o.activeMs / H, noActive > 0 ? `実働の記録が無い ${int(noActive)} セッションは除く` : '')}{:else}実働の記録はありません{/if}</span></span>
          </div>
        {/if}

        {#if judged && meta.items > 0}
          <!-- 但し書きの札(あるときだけ)と、右端に内訳へのリンク -->
          <div class="notes-row">
          {#if hasChips}
          <ul class="chips">
            {#if mode === 'estimate' && o.humanSkew}
              <li class="chip">
                <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 1.8 15 14H1z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" /><path d="M8 6.2v3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /><circle cx="8" cy="11.8" r="0.9" fill="currentColor" /></svg>
                <span><span class="sr-only">注意: </span><span data-testid="effort-skew">合計の {percent(o.humanSkew.hours, o.humanHours)} は上位 {int(o.humanSkew.sessions)} セッションの推定です</span></span>
              </li>
            {/if}
            {#if mode === 'estimate' && partial}
              <!-- 比の母集団より広い、合計に入れた推定全体の合計(棒とは母集団が違うので、棒の行に並べず札にする) -->
              <li class="chip"><span data-testid="effort-total">合計に入れた推定 {int(o.humanSessions)} セッションの推定人手工数は計 {hoursText(o.humanHours)}(幅 {hoursRangeText(o.humanLow, o.humanHigh)})</span></li>
            {/if}
            {#if mode === 'estimate' && o.humanUncertain.sessions > 0}
              <li class="chip"><span data-testid="effort-uncertain">確信度の低い推定 {int(o.humanUncertain.sessions)} セッション(計 {dec(o.humanUncertain.hours)} 時間)は入れていません</span></li>
            {/if}
            {#if mode === 'estimate' && o.humanMedian != null}
              <li class="chip">推定人手工数の中央値 {dec(o.humanMedian)} 時間 / セッション</li>
            {/if}
          </ul>
          {/if}
          <p class="more"><a href="#judgments">プロジェクトごとの内訳<Icon name="arrow-right" class="trail" /></a></p>
          </div>
        {/if}
        {#if ts}
          <!-- 管理ツールのタスクの工数: 比べられる完了タスクの 3 つの時間を同じ物差しで並べる。値はタスクの節と同じ summary で、比は出さない -->
          <div class="tasks" data-testid="cover-tasks">
            <div class="section-head explained tasks-head">
              <h3 class="tasks-h">管理ツールのタスクの工数(比べられる完了タスク <span data-testid="cover-tasks-included">{int(ts.included)}</span> 件){#if taskBars}<span class="scale-note" data-testid="cover-tasks-scale">物差しは上の 2 本と別です</span>{/if}</h3>
              <Explain of="管理ツールのタスクの工数" testid="cover-tasks-more">
                <p>タスクの所要は稼働時間帯({taskWh})に入る時間で、並行して進めたタスクにはそれぞれに同じ時間が入るので、合計が実際の勤務時間を超えることがあります。タスクごとの値は<a href="#tasks">管理ツールのタスク</a>にあります。</p>
              </Explain>
            </div>
            {#if taskBars}
              <div class="bars" role="img" aria-label={taskLabel}>
                <div class="row">
                  <span class="name"><a href="glossary.html#task-work-hours">タスクの所要</a>(記録)</span>
                  <span class="track"><span class="bar task" style="width:{w(taskBars.work, taskBars.max)}"></span></span>
                  <span class="val"><strong data-testid="cover-tasks-work">{taskText?.work}</strong></span>
                </div>
                <div class="row">
                  <span class="name">推定人手工数<span class="est-tag">推定</span></span>
                  <span class="track"><span class="bar est" style="width:{w(taskBars.human, taskBars.max)}"></span></span>
                  <!-- タスクの集計(summary)は推定の幅を持たないので、ひげを描かず「幅の記録なし」と書く(点の値に見せない) -->
                  <span class="val"><strong data-testid="cover-tasks-human">{taskText?.human}</strong><span class="sub" data-testid="cover-tasks-human-range">幅の記録なし</span></span>
                </div>
                <div class="row">
                  <span class="name">AI の実働(記録)</span>
                  <span class="track"><span class="bar rec" style="width:{w(taskBars.ai, taskBars.max)}"></span></span>
                  <span class="val"><strong data-testid="cover-tasks-active">{taskText?.ai}</strong></span>
                </div>
              </div>
            {:else}
              <!-- 比べられる完了タスクが 0 件: 棒は描かず、3 つの時間を「—」で 1 行に並べる -->
              <p class="tasks-zero"><span><a href="glossary.html#task-work-hours">タスクの所要</a> <strong class="off" data-testid="cover-tasks-work">—</strong></span><span>推定人手工数 <strong class="off" data-testid="cover-tasks-human">—</strong></span><span>AI の実働 <strong class="off" data-testid="cover-tasks-active">—</strong></span></p>
            {/if}
            <p class="tasks-note" data-testid="cover-tasks-note">{#if ts.included}比べられる完了タスクの合計{#if doneAtSourceText(ts.includedSources)}<span data-testid="cover-tasks-sources">({doneAtSourceText(ts.includedSources)})</span>{/if}。{:else}<span data-testid="cover-tasks-why">{taskIncludedNote(ts)}</span>。{/if}集計したときの値で、上の絞り込みに従いません。</p>
          </div>
        {/if}
      </div>
    </div>
  </div>
</section>

<style>
  /* 概況の最初の節。タブの帯のすぐ下なので、節の間の既定より上を詰める(最初の 1 画面に主役の枠と指標の 4 枚を収める) */
  .effect {
    margin-top: 12px;
  }
  /* 主役の枠: 1 枚の面。広い幅では左に主役の数字、右に対比の棒(4 : 8。中くらいの幅は半分ずつ)。狭い幅は縦に並べる。
     上下の余白は 16px(最初の 1 画面に、タスクの組があっても指標の 4 枚まで収める) */
  .card {
    container-type: inline-size;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: 16px 24px;
  }
  .main {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px 32px;
  }
  /* 面の幅が中くらい(1024px の画面など)では左右を半分ずつにする。4 : 8 のままだと左の列が細く、限定の文が 5 行に折れて枠が縦に伸びる */
  @container (min-width: 700px) {
    .main {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
  }
  @container (min-width: 1000px) {
    .main {
      grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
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
  /* 比の幅の下の、どのセッションの比か(幅より 1 段弱く) */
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
  .hero-why,
  .hero-note {
    margin: 8px 0 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
    max-width: 44ch;
  }
  .hero-why {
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
  /* 名前の中のリンク(タスクの所要 → 用語の説明)。押す的は 24px 以上 */
  .name a,
  .tasks-zero a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    color: inherit;
    text-decoration-color: var(--rule-strong);
  }
  .name a:hover {
    color: var(--accent);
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
  /* タスクの所要(記録): 中立の濃い灰(緑は良否に見えるため使わない)。地に対して 3:1 以上 */
  .bar.task {
    background: var(--ink-3);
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
  .cover-v .sep {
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
  .tasks-zero {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 20px;
    margin: 0;
    font-size: 0.8125rem;
  }
  .tasks-zero a {
    color: inherit;
    text-decoration-color: var(--rule-strong);
  }
  .tasks-zero .off {
    color: var(--ink-3);
    font-weight: 600;
  }
  .more a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
  }

  /* タスクの組: 主役の枠の下段(棒の列の下)。細い線で区切る */
  .tasks {
    padding-top: 8px;
    border-top: 1px solid var(--rule);
    display: grid;
    gap: 4px;
  }
  .tasks-head {
    margin-bottom: 0;
  }
  .tasks-h {
    margin: 0;
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .scale-note {
    margin-left: 8px;
    font-size: var(--fs-note);
    font-weight: 400;
    color: var(--ink-3);
  }
  .tasks-note {
    margin: 0;
    font-size: var(--fs-note);
    color: var(--ink-3);
  }
  @media (max-width: 720px) {
    .card {
      padding: 16px;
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
    .bar.task,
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
