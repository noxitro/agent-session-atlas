<script lang="ts">
  import { LOW_CONFIDENCE, type Aggregate, type Bucket } from '../../lib/aggregate.ts';
  import { dec, int, missingCellWhy, percent } from '../../lib/format.ts';
  import { confidenceLabel, judgmentOrigins, judgmentOriginText } from '../../lib/judgment-labels.ts';
  import type { ReportData, SessionSummary } from '../../lib/types.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, SHORT_ACTIVE_CELL, SHORT_ACTIVE_TEXT, effortRatioRange, gatedEffortRatio, hoursRangeText, hoursText, ratioRangeText, ratioScopeText, ratioText, ratioWhyText, shortRatio } from '../../lib/effort-ratio.ts';
  import Explain from './Explain.svelte';
  import Icon from './Icon.svelte';

  let { agg, sessions = [], meta }: { agg: Aggregate; /** 絞り込み後のセッション(判定の出所を、各判定の記録から数える) */ sessions?: readonly SessionSummary[]; meta: ReportData['judgments'] } = $props();

  const H = 3_600_000;
  const o = $derived(agg.overall);
  const rows = $derived([...agg.byProject].filter((b) => b.judgedSessions > 0).sort((a, b) => b.humanHours - a.humanHours || a.key.localeCompare(b.key)));
  const unjudgedProjects = $derived(agg.byProject.length - rows.length);

  // 推定人手工数 ÷ AI の実働は、概況の「効いているか」と同じ関数・同じ母集団・同じ下限(lib/effort-ratio.ts)。同じページで出す所と出さない所が食い違わないように。
  // 比と同じ組(表の「比に入れたセッション」の列)には、比の母集団(合計に入れた推定と実働の記録の両方があるセッション)の値だけを置く
  const overall = $derived(gatedEffortRatio(o));
  /** 比を — にした行(比の母集団が下限に届かない行)があるか */
  const offRows = $derived(rows.some((b) => gatedEffortRatio(b).ratio == null));
  /** 比の幅(比を出す行だけ。主役の枠と同じ書き方) */
  const rangeOf = (b: Bucket): string => (gatedEffortRatio(b).ratio != null ? ratioRangeText(effortRatioRange(b)) : '');
  /** 比の母集団の時間(無ければ —) */
  const baseHuman = (b: Bucket): string => (b.ratioBase.sessions > 0 ? hoursText(b.ratioBase.hours) : '—');
  const baseAi = (b: Bucket): string => (b.ratioBase.sessions > 0 ? hoursText(b.ratioBase.activeMs / H) : '—');
  const lowPercent = `${Math.round(LOW_CONFIDENCE * 100)}%`;
  const provenance = $derived(judgmentOriginText(judgmentOrigins(sessions), meta));
</script>

<section class="section" id="judgments" aria-labelledby="judgments-h">
  <div class="section-head explained">
    <h2 id="judgments-h">AI 投入量 vs 推定人手工数</h2>
    <p>推定人手工数は、同じ成果を人が AI なしで出す場合の時間を LLM に推定させた値です(<strong>推定であり実測ではありません</strong>)。</p>
    <Explain of="AI 投入量 vs 推定人手工数">
      <p data-testid="judgments-origin">{provenance}</p>
      <p>未判定のセッションは両側の比較から除いています。比の横の件数は、推定と実働の記録の両方があるセッション(比の母集団)の数です。{#if o.ratioBase.sessions > 0}{ratioScopeText(o)}{/if}</p>
      {#if o.judgedSessions > 0 && overall.ratio != null && !shortRatio(o)}
        <p data-testid="judgments-ratio-hint">「推定人手工数 ÷ AI の実働」は、1 を超えるほど、人手より短い時間で済んだと推定されます。</p>
      {/if}
      {#if o.humanUncertain.sessions > 0}
        <p>確信度が {lowPercent} 以下の推定は、AI が大量に生成して動くかを確かめられないセッションなど、推定の根拠が弱いものです。それぞれの値は、セッション一覧と詳細ページにそのまま出ています(一覧を「推定人手工数」の順に並べると見つかります)。プロジェクトごとの表では、その件数と時間をセルの説明(マウスを重ねると出る)に「別枠」として出します。</p>
      {/if}
      {#if o.humanSkew}
        <p>推定が上位の数件に偏っているときは、合計と「推定人手工数 ÷ AI の実働」はこの数件で大きく変わるので、中央値({dec(o.humanMedian)} 時間 / セッション)と合わせて読んでください。どのセッションかは、セッション一覧を「推定人手工数」の順に並べると確かめられます。</p>
      {/if}
      <p>プロジェクトごとの表の「件数」は、推定と実働の記録の両方があるセッションの数 / 合計に入れた推定の数です。推定人手工数の幅と比の幅は、セルの説明(マウスを重ねると出る)にあります。</p>
      {#if offRows}
        <p data-testid="judgments-ratio-few">「人手 ÷ AI 実働」の —(件数不足)は、推定と実働の記録の両方があるセッションが {int(EFFORT_RATIO_MIN_SESSIONS)} 件に届かない行です(数件の比は、その数件の推定でほぼ決まるため)。</p>
      {/if}
      <p>「推定人手工数 ÷ AI の実働」は、合計に入れた推定と実働の記録の両方があるセッションだけで数え(分子と分母を同じセッションにします)、そのセッションが {int(EFFORT_RATIO_MIN_SESSIONS)} 件以上のときだけ出します(全体もプロジェクトごとの行も同じ)。比の幅は、推定の幅の下端と上端を同じ AI の実働で割ったものです。比の分母(AI の実働の合計)が分・秒で書くほど短いときは、比が数十秒の違いで大きく動くので、比の横に注意の印を添えます(表の行では「{SHORT_ACTIVE_CELL}」。比は消しません)。注意を添えるときは、「1 を超えるほど」の読み方の文は出しません。</p>
    </Explain>
  </div>

  {#if o.judgedSessions === 0}
    <p class="note">この絞り込みには判定済みのセッションがありません(判定済み {int(meta.items)} セッション)。</p>
  {:else}
    <div class="fields" style="--cols:4">
      <div class="field">
        <span class="k">推定人手工数(合計に入れた推定の合計)</span>
        {#if o.humanSessions > 0}
          <span class="v">{hoursText(o.humanHours)}</span>
          <span class="n">合計に入れた推定 {int(o.humanSessions)} セッション・幅 {hoursRangeText(o.humanLow, o.humanHigh)}・平均{confidenceLabel(o.judgedConfidence)}・中央値 {dec(o.humanMedian)} 時間 / セッション</span>
        {:else}
          <span class="v">—</span>
          <span class="n">合計に入れる推定がありません(下の注記)</span>
        {/if}
      </div>
      <div class="field">
        <span class="k">AI の実働(比に入れたセッション)</span>
        <span class="v" data-testid="judgments-ai">{baseAi(o)}</span>
        <span class="n">推定と実働の記録の両方がある {int(o.ratioBase.sessions)} / 合計に入れた推定 {int(o.humanSessions)} セッション{#if o.ratioBase.sessions > 0}。同じセッションの推定人手工数は {hoursText(o.ratioBase.hours)}{/if}</span>
      </div>
      <div class="field">
        <span class="k">推定人手工数 ÷ AI の実働</span>
        <!-- 比の分母(AI の実働)が短いときは、値の横に注意の印と言葉(効いているかの比の行と同じ判定・同じ言葉)。比は消さない -->
        <span class="v-row">
          <span class="v" data-testid="judgments-ratio">{ratioText(overall.ratio)}</span>
          {#if shortRatio(o)}<span class="warn-mark" data-testid="judgments-ratio-short"><Icon name="warn" /><span><span class="sr-only">注意: </span>{SHORT_ACTIVE_TEXT}</span></span>{/if}
        </span>
        <span class="n">{#if overall.ratio != null}<span data-testid="judgments-ratio-range">{rangeOf(o)}</span>。<span data-testid="judgments-ratio-scope">表示中 {int(o.sessions)} セッションのうち {int(o.ratioBase.sessions)} 件({percent(o.ratioBase.sessions, o.sessions)})で比べた値</span>{:else}{ratioWhyText(overall, o)}{/if}</span>
      </div>
      <div class="field">
        <span class="k">AI に投入したトークン(合計に入れた推定のセッション)</span>
        <span class="v">出力 {int(o.judgedAi.output)}</span>
        <span class="n">入力 {o.judgedAi.inputKnown ? int(o.judgedAi.input) : '記録なし'}(記録あり {int(o.judgedAi.inputKnown)} / {int(o.humanSessions)} セッション)</span>
      </div>
    </div>
    <p class="note">判定済み {int(o.judgedSessions)} / {int(o.sessions)} セッション({percent(o.judgedSessions, o.sessions)})。</p>
    {#if o.humanUncertain.sessions > 0}
      <p class="note" data-testid="effort-uncertain-note">
        <strong>確信度が {lowPercent} 以下の推定 {int(o.humanUncertain.sessions)} セッション(計 {dec(o.humanUncertain.hours)} 時間、幅 {dec(o.humanUncertain.low)}〜{dec(o.humanUncertain.high)} 時間)は、合計にも「推定人手工数 ÷ AI の実働」にも入れていません。</strong>
      </p>
    {/if}
    {#if o.humanSkew}
      <p class="note" data-testid="effort-skew-note">
        <strong>合計の {percent(o.humanSkew.hours, o.humanHours)} は、推定の大きい上位 {int(o.humanSkew.sessions)} セッション(計 {dec(o.humanSkew.hours)} 時間)によるものです。</strong>中央値は {dec(o.humanMedian)} 時間 / セッションです。
      </p>
    {/if}

    <h3 class="sub-h" id="judgments-proj-h">プロジェクトごとの比較(判定済みセッションのみ)</h3>
    <div class="table-scroll">
      <table class="ledger" aria-labelledby="judgments-proj-h">
        <thead>
          <tr>
            <th scope="col" rowspan="2">プロジェクト</th>
            <th scope="col" rowspan="2" class="num">判定済み</th>
            <th scope="col" rowspan="2" class="num">推定人手工数(合計に入れた推定)</th>
            <th scope="colgroup" colspan="4" class="grp">比に入れたセッション(推定と実働の記録の両方がある)</th>
            <th scope="col" rowspan="2" class="num">出力トークン(合計に入れた推定)</th>
            <th scope="col" rowspan="2" class="num">平均確信度</th>
          </tr>
          <tr>
            <th scope="col" class="num">件数</th>
            <th scope="col" class="num">推定人手工数</th>
            <th scope="col" class="num">AI の実働</th>
            <th scope="col" class="num">人手 ÷ AI 実働</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as b (b.key)}
            {@const cellTitle = [b.humanSessions > 0 ? `幅 ${hoursRangeText(b.humanLow, b.humanHigh)}` : '', b.humanUncertain.sessions > 0 ? `別枠 ${dec(b.humanUncertain.hours)} 時間(確信度の低い ${int(b.humanUncertain.sessions)} 件)` : ''].filter(Boolean).join('。')}
            <tr>
              <th scope="row" class="proj" title={b.key}>{b.label}</th>
              <td class="num">{int(b.judgedSessions)} / {int(b.sessions)}</td>
              <!-- 推定の幅と、別枠(確信度の低い推定)は title と読み上げに。セルの下には合計に入れた推定の件数だけ -->
              <td class="num" title={cellTitle || undefined}>
                {#if b.humanSessions > 0}{hoursText(b.humanHours)}<span class="part">{int(b.humanSessions)} 件</span>{:else}—{#if b.humanUncertain.sessions > 0}<span class="part">確信度が低い</span>{/if}{/if}
                {#if cellTitle}<span class="sr-only">、{cellTitle}</span>{/if}
              </td>
              <td class="num" data-testid="judgments-row-base">{int(b.ratioBase.sessions)} / {int(b.humanSessions)}</td>
              <td class="num">{baseHuman(b)}</td>
              <td class="num" data-testid="judgments-row-ai">{baseAi(b)}</td>
              <td class="num" data-testid="judgments-row-ratio" title={rangeOf(b) || undefined}>
                {ratioText(gatedEffortRatio(b).ratio)}{#if rangeOf(b)}<span class="sr-only">、{rangeOf(b)}</span>{:else}<span class="part">{missingCellWhy(b.ratioBase.sessions)}</span>{/if}
                {#if shortRatio(b)}<span class="part short" title={SHORT_ACTIVE_TEXT} data-testid="judgments-row-short"><Icon name="warn" /><span aria-hidden="true">{SHORT_ACTIVE_CELL}</span><span class="sr-only">、注意: {SHORT_ACTIVE_TEXT}</span></span>{/if}
              </td>
              <td class="num">{int(b.judgedAi.output)}</td>
              <td class="num">{b.judgedConfidence == null ? '—' : `${Math.round(b.judgedConfidence * 100)}%`}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if unjudgedProjects > 0}
      <p class="note">判定済みのセッションが無いプロジェクト {int(unjudgedProjects)} 件は表に出していません。</p>
    {/if}
  {/if}
</section>

<style>
  /* 小見出し(.sub-h)の形は base.css(上の表との間を広く取る) */
  .proj {
    font-weight: normal;
    min-width: 11em;
    max-width: 28em;
    overflow-wrap: anywhere;
  }
  .part {
    display: block;
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  /* 欄の値と、その横の注意(値の字の大きさは base.css の .field > .v と同じ。横に並ばない幅では下へ折り返す) */
  .v-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
    margin-top: 4px;
  }
  .v-row > .v {
    font-size: 1.375rem;
    font-weight: 600;
    line-height: 1.25;
    overflow-wrap: anywhere;
  }
  /* 注意(比の分母の AI の実働が短い)。印 + 言葉 + warn の色。良し悪しの色は付けない */
  .warn-mark {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    font-size: 0.75rem;
    color: var(--warn);
  }
  .warn-mark :global(svg.icon) {
    align-self: center;
  }
  .part.short {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
    color: var(--warn);
    white-space: nowrap;
  }
</style>
