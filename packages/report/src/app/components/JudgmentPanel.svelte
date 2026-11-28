<script lang="ts">
  import { LOW_CONFIDENCE, type Aggregate, type Bucket } from '../../lib/aggregate.ts';
  import { dateTime, dec, duration, int, percent } from '../../lib/format.ts';
  import { backendLabel, confidenceLabel } from '../../lib/judgment-labels.ts';
  import type { ReportData } from '../../lib/types.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, effortRatioRange, gatedEffortRatio, ratioRangeText, ratioText, ratioWhyText } from '../../lib/effort-ratio.ts';
  import Explain from './Explain.svelte';

  let { agg, meta }: { agg: Aggregate; meta: ReportData['judgments'] } = $props();

  const o = $derived(agg.overall);
  const rows = $derived([...agg.byProject].filter((b) => b.judgedSessions > 0).sort((a, b) => b.humanHours - a.humanHours || a.key.localeCompare(b.key)));
  const unjudgedProjects = $derived(agg.byProject.length - rows.length);

  // 推定人手工数 ÷ AI の実働は、概況の「AI の効果(推定)」と同じ関数と下限(lib/effort-ratio.ts)。同じページで出す所と出さない所が食い違わないように
  const overall = $derived(gatedEffortRatio(o));
  /** 下限に届かないプロジェクトの行(比を — にした行)があるか */
  const fewRows = $derived(rows.some((b) => gatedEffortRatio(b).why === 'few'));
  /** 比の幅(比を出す行だけ。主役の枠と同じ書き方) */
  const rangeOf = (b: Bucket): string => (gatedEffortRatio(b).ratio != null ? ratioRangeText(effortRatioRange(b)) : '');
  const range = (b: Bucket): string => `${dec(b.humanLow)}〜${dec(b.humanHigh)} 時間`;
  const lowPercent = `${Math.round(LOW_CONFIDENCE * 100)}%`;
</script>

<section class="section" id="judgments" aria-labelledby="judgments-h">
  <div class="section-head explained">
    <h2 id="judgments-h">AI 投入量 vs 推定人手工数</h2>
    <p>推定人手工数は、同じ成果を人が AI なしで出す場合の時間を LLM に推定させた値です(<strong>推定であり実測ではありません</strong>)。</p>
    <Explain of="AI 投入量 vs 推定人手工数">
      <p>判定: {backendLabel(meta.backend)}{meta.model ? `・${meta.model}` : ''}{meta.ranAt ? `・${dateTime(meta.ranAt)}` : ''}</p>
      <p>「推定人手工数 ÷ AI の実働」は、合計に入れた推定が {int(EFFORT_RATIO_MIN_SESSIONS)} 件以上のときだけ出します(全体もプロジェクトごとの行も同じ)。比の幅は、推定の幅の下端と上端を同じ AI の実働で割ったものです。</p>
    </Explain>
  </div>

  {#if o.judgedSessions === 0}
    <p class="note">この絞り込みには判定済みのセッションがありません(判定済み {int(meta.items)} セッション)。</p>
  {:else}
    <div class="fields" style="--cols:4">
      <div class="field">
        <span class="k">推定人手工数(判定済みの合計)</span>
        {#if o.humanSessions > 0}
          <span class="v">{dec(o.humanHours)} 時間</span>
          <span class="n">{int(o.humanSessions)} セッション・幅 {range(o)}・平均{confidenceLabel(o.judgedConfidence)}・中央値 {dec(o.humanMedian)} 時間 / セッション</span>
        {:else}
          <span class="v">—</span>
          <span class="n">合計に入れる推定がありません(下の注記)</span>
        {/if}
      </div>
      <div class="field">
        <span class="k">AI の実働時間(同じセッション)</span>
        <span class="v">{duration(o.judgedAi.activeMs, '—')}</span>
        <span class="n">実働の記録あり {int(o.judgedAi.activeKnown)} / {int(o.humanSessions)} セッション</span>
      </div>
      <div class="field">
        <span class="k">推定人手工数 ÷ AI の実働</span>
        <span class="v" data-testid="judgments-ratio">{ratioText(overall.ratio)}</span>
        <span class="n">{#if overall.ratio != null}<span data-testid="judgments-ratio-range">{rangeOf(o)}</span>。1 を超えるほど、人手より短い時間で済んだと推定される{:else}{ratioWhyText(overall, o.humanSessions)}{/if}</span>
      </div>
      <div class="field">
        <span class="k">AI に投入したトークン(同じセッション)</span>
        <span class="v">出力 {int(o.judgedAi.output)}</span>
        <span class="n">入力 {o.judgedAi.inputKnown ? int(o.judgedAi.input) : '記録なし'}(記録あり {int(o.judgedAi.inputKnown)} セッション)</span>
      </div>
    </div>
    <p class="note">判定済み {int(o.judgedSessions)} / {int(o.sessions)} セッション。未判定のセッションは両側の比較から除いています。</p>
    {#if o.humanUncertain.sessions > 0}
      <p class="note" data-testid="effort-uncertain-note">
        <strong>確信度が {lowPercent} 以下の推定 {int(o.humanUncertain.sessions)} セッション(計 {dec(o.humanUncertain.hours)} 時間、幅 {dec(o.humanUncertain.low)}〜{dec(o.humanUncertain.high)} 時間)は、合計にも「推定人手工数 ÷ AI の実働」にも入れていません。</strong>
        AI が大量に生成して動くかを確かめられないセッションなど、推定の根拠が弱いものです。それぞれの値は、セッション一覧と詳細ページにそのまま出ています(一覧を「推定人手工数」の順に並べると見つかります)。
      </p>
    {/if}
    {#if o.humanSkew}
      <p class="note" data-testid="effort-skew-note">
        <strong>合計の {percent(o.humanSkew.hours, o.humanHours)} は、推定の大きい上位 {int(o.humanSkew.sessions)} セッション(計 {dec(o.humanSkew.hours)} 時間)によるものです。</strong>
        合計と「推定人手工数 ÷ AI の実働」はこの数件で大きく変わるので、中央値({dec(o.humanMedian)} 時間 / セッション)と合わせて読んでください。どのセッションかは、セッション一覧を「推定人手工数」の順に並べると確かめられます。
      </p>
    {/if}

    <h3 class="sub-h" id="judgments-proj-h">プロジェクトごとの比較(判定済みセッションのみ)</h3>
    <div class="table-scroll">
      <table class="ledger" aria-labelledby="judgments-proj-h">
        <thead>
          <tr>
            <th scope="col">プロジェクト</th>
            <th scope="col" class="num">判定済み</th>
            <th scope="col" class="num">AI の実働</th>
            <th scope="col" class="num">出力トークン</th>
            <th scope="col" class="num">推定人手工数</th>
            <th scope="col" class="num">人手 ÷ AI 実働</th>
            <th scope="col" class="num">平均確信度</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as b (b.key)}
            <tr>
              <th scope="row" class="proj" title={b.key}>{b.label}</th>
              <td class="num">{int(b.judgedSessions)} / {int(b.sessions)}</td>
              <td class="num">{duration(b.judgedAi.activeMs, '—')}</td>
              <td class="num">{int(b.judgedAi.output)}</td>
              <td class="num">
                {#if b.humanSessions > 0}{dec(b.humanHours)} 時間<span class="part">{range(b)}</span>{:else}—{/if}
                {#if b.humanUncertain.sessions > 0}<span class="part">別枠 {dec(b.humanUncertain.hours)} 時間(確信度の低い {int(b.humanUncertain.sessions)} 件)</span>{/if}
              </td>
              <td class="num">{ratioText(gatedEffortRatio(b).ratio)}{#if rangeOf(b)}<span class="part">{rangeOf(b)}</span>{/if}</td>
              <td class="num">{b.judgedConfidence == null ? '—' : `${Math.round(b.judgedConfidence * 100)}%`}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if fewRows}
      <p class="note" data-testid="judgments-ratio-few">「人手 ÷ AI 実働」の — は、合計に入れた推定が {int(EFFORT_RATIO_MIN_SESSIONS)} 件に届かない行です(数件の比は、その数件の推定でほぼ決まるため)。</p>
    {/if}
    {#if unjudgedProjects > 0}
      <p class="note">判定済みのセッションが無いプロジェクト {int(unjudgedProjects)} 件は表に出していません。</p>
    {/if}
  {/if}
</section>

<style>
  .sub-h {
    margin: 16px 0 6px;
    font-size: 0.9375rem;
  }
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
</style>
