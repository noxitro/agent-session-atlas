<script lang="ts">
  // 概況の「どこで効くか」: 依頼ごとの LLM の判定があれば、先に「普段の工程」ごとの採用(効果の信号)。
  // 続けて「どこで動き、どこで詰まるか」の小見出しで、工程(使ったツールから決めるもの)ごとに、依頼・実働・AI の費用・詰まり・次の依頼で直しを並べる。
  // 判定が無ければ、その旨と判定の案内を先頭に 1 文。絞り込み後のセッションで集計し直す(lib/phase-value.ts)。
  // 詳しい表(詰まりの内訳・依頼の種類)は「工程と詰まり」の節にある
  import Icon from './Icon.svelte';
  import Explain from './Explain.svelte';
  import { activeTotal, int, missingCellWhy, percent } from '../../lib/format.ts';
  import { usdText, type CostTally } from '../../lib/cost.ts';
  import { LOW_CONFIDENCE } from '../../lib/aggregate.ts';
  import { phaseValue, rulePhaseVerdicts, usualPhaseRows } from '../../lib/phase-value.ts';
  import type { TurnTuple } from '../../lib/turns.ts';
  import { VERDICT_RATE_MIN_TURNS, type VerdictAggregate } from '../../lib/verdicts.ts';
  import { MISMATCH_LABEL } from '../../shared/turns.ts';
  import { judgeHint } from '../../lib/hints.ts';

  let {
    sessions,
    verdicts = null,
    editable = false,
    sessionCost = null,
    sameAsEffect = false,
  }: {
    sessions: readonly { turns: number; turnRows?: TurnTuple[] }[];
    verdicts?: VerdictAggregate | null;
    editable?: boolean;
    /** 表示中のセッション全体の費用(セッションの AIU の合計。依頼に割り振れた分との違いを書くため) */
    sessionCost?: CostTally | null;
    /** 「効いているか」の費用の主の額が、この表示中のセッション全体の額と同じ数え方か(セッション単位のとき) */
    sameAsEffect?: boolean;
  } = $props();

  const pv = $derived(phaseValue(sessions));
  const usual = $derived(verdicts ? usualPhaseRows(verdicts) : []);
  /** 規則の工程(この表の工程)ごとの採用(LLM の判定)。判定が無ければ列を出さない */
  const rule = $derived(verdicts && verdicts.judged > 0 ? rulePhaseVerdicts(verdicts) : null);
  /** 依頼ごとの記録と結べず、規則の工程の列に入らなかった判定 */
  const unlinked = $derived(verdicts && rule ? verdicts.judged - rule.total.judged : 0);
  const lowPercent = `${Math.round(LOW_CONFIDENCE * 100)}%`;
  const rateText = (x: number | null): string => (x == null ? '—' : percent(x, 1));
  const pctW = (x: number | null): string => `${Math.max(0, Math.min(100, (x ?? 0) * 100))}%`;
</script>

<!-- 判定の割合のセルの下の小さな行: 割合を出せば分母(n 件中)、「—」なら短い理由 -->
{#snippet denom(rate: number | null, n: number)}{rate == null ? missingCellWhy(n, '判定なし') : `${int(n)} 件中`}{/snippet}

<section class="section" id="where" aria-labelledby="where-h" data-testid="where">
  <div class="section-head explained">
    <h2 id="where-h">どこで効くか</h2>
    <p>工程ごとに、AI の成果がどう扱われ、AI がどれだけ動き、どれだけ費用が掛かり、どこで詰まったかを並べます。</p>
    <Explain of="どこで効くか" testid="where-explain">
      <p>「普段の工程」は、設定した工程名に LLM が当てはめたもので、依頼ごとの採用(LLM の判定)と一緒に判定します。「どこで動き、どこで詰まるか」の工程は、その依頼で AI が使ったツールから決めたものです(編集があれば実装、テスト・ビルドの実行があれば検証など。LLM は使っていません)。{int(pv.total.turns)} 依頼・{int(pv.sessions)} セッション。{#if pv.dropped > 0}工程の番号が分からない依頼 {int(pv.dropped)} 件は、どの工程にも合計にも入れていません。{/if}</p>
      <p>AI の費用は、AIU の記録がある依頼の AIU を 1 AIU = $0.01 とみなした定価換算の目安です(請求額ではありません)。割合は、分母の依頼が {int(pv.min)} 件に届かない工程では「—」です。</p>
      <p>推定人手工数はセッション単位の値で、依頼に割り振れないので、この表には出していません。工程ごとの効果は、「何が効くか」で主な工程を選ぶとセッションの単位で読めます。</p>
      {#if verdicts && usual.length > 0}
        <p data-testid="where-usual-note">「普段の工程ごとの採用」の「普段の工程」は、設定した工程名に LLM が当てはめたもので、「どこで動き、どこで詰まるか」の表の工程とは別です。採用率はそのまま採用 ÷ 判定できた作業の依頼、役に立った率は役に立った ÷ 判定できた質問で、セルの「n 件中」はその分母です。割合は分母が {int(VERDICT_RATE_MIN_TURNS)} 件に届かなければ「—」(件数不足)です。確信度が {lowPercent} 以下の判定は、割合といちばん多い合わなかった点に入れていません{#if verdicts.total.lowConfidence > 0}(<span data-testid="where-usual-low">{int(verdicts.total.lowConfidence)} 件</span>){/if}。</p>
      {/if}
      {#if rule}
        <p data-testid="where-rule-detail">採用率(LLM の判定)の列の定義と下限は「普段の工程」の表と同じ(そのまま採用 ÷ 判定できた作業の依頼。分母が {int(VERDICT_RATE_MIN_TURNS)} 件に届かなければ「—」)で、確信度が {lowPercent} 以下の判定{#if rule.total.lowConfidence > 0}({int(rule.total.lowConfidence)} 件){/if}は入れていません。同じ依頼が「普段の工程」の表と別の工程の行に入ることがあります。{#if unlinked > 0}依頼ごとの記録と結べない判定 {int(unlinked)} 件は、この列に入れていません。{/if}</p>
      {/if}
      {#if pv.total.turns > 0}
        <p data-testid="where-cost-detail">AI の費用の列の「記録 a / b」は、AIU の記録がある依頼 / 依頼です。費用の合計は依頼に割り振れた分 {pv.total.usd == null ? '記録なし' : usdText(pv.total.usd)}(記録のある {int(pv.total.aiuTurns)} / {int(pv.total.turns)} 依頼)です。{#if sessionCost}表示中のセッション全体の費用は {sessionCost.usd == null ? '記録なし' : usdText(sessionCost.usd)}(AIU の記録がある {int(sessionCost.withAiu)} / {int(sessionCost.sessions)} セッション分){#if sameAsEffect}で、<a href="#effect">効いているか</a>の費用と同じです{/if}。{/if}依頼ごとの AIU は、その依頼の間に記録されたリクエストの分だけで、最初の依頼より前と 201 依頼目以降の分、依頼ごとの記録が無いセッションの分を含まないので、セッション全体より少なく出ます。</p>
      {/if}
    </Explain>
  </div>
  {#if pv.total.turns === 0}
    <p class="note" data-testid="where-empty">依頼ごとの記録がありません。</p>
  {:else}
    {#if !verdicts}
      <p class="note lead" data-testid="where-no-verdicts">依頼ごとの採用(LLM の判定)はまだありません。{judgeHint('依頼ごとの採用', { editable })}</p>
    {:else if usual.length > 0}
      <h3 class="sub-h" id="where-usual-h">普段の工程ごとの採用(LLM の判定)</h3>
      <div class="table-scroll">
        <table class="ledger" data-testid="where-usual-table" aria-labelledby="where-usual-h">
          <thead>
            <tr>
              <th scope="col">工程(普段)</th>
              <th scope="col" class="num">判定した依頼</th>
              <th scope="col" class="num" title="そのまま採用 ÷ 判定できた作業の依頼(n 件中 = 判定できた作業の依頼)">採用率(そのまま採用)</th>
              <th scope="col" class="num" title="役に立った ÷ 判定できた質問(n 件中 = 判定できた質問)">役に立った率</th>
              <th scope="col">いちばん多い合わなかった点</th>
            </tr>
          </thead>
          <tbody>
            {#each usual as r (r.name)}
              <tr>
                <th scope="row">{r.name}</th>
                <td class="num">{int(r.judged)}</td>
                <td class="num">{rateText(r.adoptRate)}<span class="part"><span class="sr-only">、</span>{@render denom(r.adoptRate, r.workDecided)}</span></td>
                <td class="num">{rateText(r.helpfulRate)}<span class="part"><span class="sr-only">、</span>{@render denom(r.helpfulRate, r.questionDecided)}</span></td>
                <td>{#if r.topMismatch}{MISMATCH_LABEL[r.topMismatch.key]}<span class="part">{int(r.topMismatch.count)} 件</span>{:else}—{/if}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}

    <h3 class="sub-h" id="where-flow-h">どこで動き、どこで詰まるか</h3>
    <div class="table-scroll">
      <table class="ledger" data-testid="where-table" aria-labelledby="where-flow-h">
        <thead>
          <tr>
            <th scope="col">工程</th>
            <th scope="col" class="num">依頼</th>
            <th scope="col" class="num share-col">実働(全体に占める割合)</th>
            <th scope="col" class="num" title="AIU の記録がある依頼の AIU を 1 AIU = $0.01 とみなした定価換算の目安(記録 a / b = AIU の記録がある依頼 / 依頼)">AI の費用(目安)</th>
            <th scope="col" class="num" title="ツールの失敗・拒否・中断・エラー・前の依頼で編集したファイルの再編集・文脈圧縮のどれかがあった依頼">詰まりのあった依頼</th>
            <th scope="col" class="num" title="次の依頼が「直して」「戻して」などだった依頼 / 次の依頼があった依頼">次の依頼で直し・差し戻し</th>
            {#if rule}<th scope="col" class="num" title="依頼ごとの LLM の判定を、この表の工程(使ったツールから決めたもの)で数えた採用率。そのまま採用 ÷ 判定できた作業の依頼">採用率(LLM の判定)</th>{/if}
          </tr>
        </thead>
        <tbody>
          {#each pv.rows as r (r.phase)}
            <tr data-phase={r.phase}>
              <th scope="row">{r.label}</th>
              <td class="num">{int(r.turns)}<span class="part"><span class="sr-only">、</span>{percent(r.turns, pv.total.turns)}</span></td>
              <td class="num share-col">
                <span class="share-v">{activeTotal(r.activeMs)}<span class="part-inline">{r.activeShare == null ? '—' : percent(r.activeMs, pv.total.activeMs)}</span></span>
                <span class="cell-track" aria-hidden="true"><span class="cell-bar" style="width:{pctW(r.activeShare)}"></span></span>
              </td>
              <td class="num">{#if r.usd == null}<span class="missing-value">記録なし</span>{:else}{usdText(r.usd)}<span class="part"><span class="sr-only">、</span>記録 {int(r.aiuTurns)} / {int(r.turns)}</span>{/if}</td>
              <td class="num">{rateText(r.stuckRate)}<span class="part"><span class="sr-only">、</span>{int(r.stuck)} / {int(r.turns)}</span></td>
              <td class="num">{rateText(r.fixRate)}<span class="part"><span class="sr-only">、</span>{int(r.followedByFix)} / {int(r.withNext)}</span></td>
              {#if rule}{@const v = rule.byPhase[r.phase]}<td class="num" data-testid="where-rule-adopt">{rateText(v.adoptRate)}<span class="part"><span class="sr-only">、</span>{int(v.asIs)} / {int(v.workDecided)}</span></td>{/if}
            </tr>
          {/each}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">合計</th>
            <td class="num">{int(pv.total.turns)}</td>
            <td class="num share-col">{activeTotal(pv.total.activeMs)}</td>
            <td class="num" data-testid="where-total-cost">{#if pv.total.usd == null}<span class="missing-value">記録なし</span>{:else}{usdText(pv.total.usd)}<span class="part"><span class="sr-only">、</span>記録 {int(pv.total.aiuTurns)} / {int(pv.total.turns)}</span>{/if}</td>
            <td class="num">{rateText(pv.total.stuckRate)}<span class="part"><span class="sr-only">、</span>{int(pv.total.stuck)} / {int(pv.total.turns)}</span></td>
            <td class="num">{rateText(pv.total.fixRate)}<span class="part"><span class="sr-only">、</span>{int(pv.total.followedByFix)} / {int(pv.total.withNext)}</span></td>
            {#if rule}<td class="num" data-testid="where-rule-adopt-total">{rateText(rule.total.adoptRate)}<span class="part"><span class="sr-only">、</span>{int(rule.total.asIs)} / {int(rule.total.workDecided)}</span></td>{/if}
          </tr>
        </tfoot>
      </table>
    </div>
    {#if rule}
      <!-- 規則の工程ごとの採用率は、普段の工程(LLM が当てはめたもの)とは別の分け方(混ぜない) -->
      <p class="note" data-testid="where-rule-note">採用率(LLM の判定)の列は、この表の工程(使ったツールから決めたもの)で数え直したもので、「普段の工程」(LLM が当てはめたもの)とは別の分け方です。</p>
    {/if}
    <!-- 依頼ごとの費用の合計は、セッション全体の費用より少なく出る(数字の近くの短い注意。数え方の違いは「読み方」) -->
    <p class="note" data-testid="where-cost-note">費用の合計は依頼に割り振れた分だけで、{#if sessionCost && sessionCost.usd != null}表示中のセッション全体({usdText(sessionCost.usd)})より{:else}セッション全体より{/if}少なく出ます。</p>
  {/if}
  <p class="more"><a href="#phases" data-testid="where-more">詳しくは 工程と詰まり<Icon name="arrow-right" class="trail" /></a></p>
</section>

<style>
  .part {
    display: block;
    font-size: 0.6875rem;
    font-weight: normal;
    color: var(--ink-3);
  }
  .part-inline {
    margin-left: 6px;
    font-size: 0.6875rem;
    color: var(--ink-3);
  }
  tbody th[scope='row'] {
    min-width: 6em;
  }
  /* 実働の列: 値の下に、全体に占める割合の細い棒(割合なので系列の色でなく淡墨。根元は直角、値の側だけ角 2px) */
  .share-col {
    min-width: 11em;
  }
  .share-v {
    display: block;
  }
  .cell-track {
    display: block;
    height: 4px;
    margin-top: 4px;
    background: var(--grid);
  }
  .cell-bar {
    display: block;
    height: 100%;
    background: var(--ink-3);
    border-radius: 0 var(--r-bar-sm) var(--r-bar-sm) 0;
    transition: var(--bar-move);
  }
  tfoot th,
  tfoot td {
    font-weight: 600;
  }
  /* 判定が無いときの先頭の 1 文(節の説明のすぐ下) */
  .note.lead {
    margin-top: 0;
  }
  .more {
    margin: 8px 0 0;
    font-size: 0.8125rem;
  }
  .more a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
  }
  @media (forced-colors: active) {
    .cell-bar {
      forced-color-adjust: none;
      background: CanvasText;
    }
  }
</style>
