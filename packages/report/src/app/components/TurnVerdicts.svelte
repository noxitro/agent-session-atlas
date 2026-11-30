<script lang="ts">
  // 段階 2: 依頼ごとの LLM 判定の集計(「工程と詰まり」の中)。普段の工程別の採用と、合わなかった点 × 普段の工程。
  // 絞り込み後のセッションで集計し直す(lib/verdicts.ts)。判定は推定(次の依頼の文から LLM が決めたもの)。
  import { MISMATCH_LABEL, MISMATCHES } from '../../shared/turns.ts';
  import { dateTime, FEW_CELL, int, percent } from '../../lib/format.ts';
  import Explain from './Explain.svelte';
  import { LOW_CONFIDENCE } from '../../lib/aggregate.ts';
  import { mismatchShares, questionDecided, TURN_LIMIT, VERDICT_RATE_MIN_TURNS, verdictRate, workDecided, type OutcomeCounts, type VerdictAggregate } from '../../lib/verdicts.ts';
  import { judgeHint } from '../../lib/hints.ts';

  let {
    agg,
    model,
    ranAt,
    overLimit = { turns: 0, sessions: 0 },
    editable = false,
  }: { agg: VerdictAggregate | null; model: string | null; ranAt: string | null; overLimit?: { turns: number; sessions: number }; editable?: boolean } = $props();

  const rows = $derived(agg ? agg.phases.map((name, i) => ({ name, c: agg.byPhase[i] })).filter((r) => r.c.judged > 0) : []);
  /** 割合は、分母が VERDICT_RATE_MIN_TURNS 件に届かなければ「—」(人別の表・タスクの表と同じ下限。工程別の行も合計の行も同じ) */
  const pct = (part: number, whole: number): string => (verdictRate(part, whole) == null ? '—' : percent(part, whole));
  /** 最後の判定(モデルと日時の分かる方だけ) */
  const last = $derived([model ? `モデル ${model}` : '', ranAt ? dateTime(ranAt) : ''].filter(Boolean).join('、'));
  const anyMismatch = $derived(!!agg && MISMATCHES.some((m) => agg.total.byMismatch[m] > 0));
  const lowPercent = `${Math.round(LOW_CONFIDENCE * 100)}%`;
  /** 合わなかった点の表の列(工程と合計)。割合は、その列の合わなかった点のある依頼が VERDICT_RATE_MIN_TURNS 件に届かなければ出さず、件数だけにする */
  const mismatchCols = $derived(agg ? [...rows.map((r, i) => ({ key: `p${i}`, name: r.name, c: r.c })), { key: 'total', name: '合計', c: agg.total }].map((x) => ({ ...x, ...mismatchShares(x.c) })) : []);
  const anyShare = $derived(mismatchCols.some((x) => x.shares != null));
  const anyCountOnly = $derived(mismatchCols.some((x) => x.shares == null && x.base > 0));
</script>

{#snippet outcomeCells(c: OutcomeCounts)}
  <td class="num">{int(c.judged)}</td>
  <td class="num">{int(c.byOutcome.as_is)}</td>
  <td class="num">{int(c.byOutcome.fix_content)}</td>
  <td class="num">{int(c.byOutcome.fix_style)}</td>
  <td class="num">{int(c.byOutcome.rejected)}</td>
  <td class="num strong">{pct(c.byOutcome.as_is, workDecided(c))}<span class="part"><span class="sr-only">、</span>{int(c.byOutcome.as_is)} / {int(workDecided(c))}</span></td>
  <td class="num">{int(c.byOutcome.helpful)}</td>
  <td class="num">{int(c.byOutcome.follow_up)}</td>
  <td class="num">{int(c.byOutcome.off_target)}</td>
  <td class="num">{pct(c.byOutcome.helpful, questionDecided(c))}</td>
  <td class="num">{int(c.byOutcome.unknown)}</td>
  <td class="num">{#if c.lowConfidence}{int(c.lowConfidence)}{:else}<span class="zero">0</span>{/if}</td>
{/snippet}

<h3 class="sub" id="verdicts-h">採用(LLM の判定)<a class="term" href="glossary.html#turn-verdict">用語の説明</a></h3>
{#if overLimit.turns > 0}
  <p class="note" data-testid="verdicts-over-limit">1 セッションの先頭 {int(TURN_LIMIT)} 依頼までを判定の束に入れます。この条件では、上限を超えて束に入らなかった依頼が {int(overLimit.turns)} 件({int(overLimit.sessions)} セッション)あり、判定しません。</p>
{/if}
{#if !agg || agg.judged === 0}
  <p class="note" data-testid="verdicts-none">
    {#if agg}この条件の依頼はまだ判定していません。{:else}依頼ごとの採用はまだ判定していません(工数と同じ 1 回の判定で返してもらいます)。{/if}{judgeHint('依頼ごとの採用', { editable })}{#if editable}チャットに貼る方法と、ZIP にまとめてエージェントに渡す方法があります。{/if}
  </p>
{:else}
  <p class="note">{int(agg.judged)} 依頼({int(agg.sessions)} セッション)を LLM が判定した推定です。{last ? `最後の判定: ${last}。` : ''}</p>
  <Explain inline of="採用(LLM の判定)" testid="verdicts-explain">
    <p>次の依頼の文と拒否・中断から、AI の成果がどう扱われたかを LLM が判定したものです。採用率は、判定できた作業の依頼のうち「そのまま採用」の割合で、役に立った率は、判定できた質問の依頼のうち「役に立った」の割合です(判定不能は分母に入れません。分母が {int(VERDICT_RATE_MIN_TURNS)} 件に届かない割合は、人別の表・タスクの表と同じく「—」にします)。採用率のセルの下の「a / b」は、そのまま採用 / 判定できた作業の依頼です。</p>
    <p>確信度が {lowPercent} 以下の判定は、扱いの列にも割合の分子と分母にも入れず、「確信度が低い」の列に数えます{#if agg.total.lowConfidence > 0}(<span data-testid="verdicts-low">{int(agg.total.lowConfidence)} 件</span>){/if}。「工程(普段)」は、設定した普段の工程名に LLM が当てはめたもので、上の表の「工程」(使ったツールから決めたもの)とは別です。</p>
    {#if anyMismatch}
      <p data-testid="mismatch-note">合わなかった点の表: {#if anyShare}割合は、その列の合わなかった点のある依頼(中身・体裁の修正、不採用、的外れ)に占める種類ごとの割合で、下の行がその分母です。{/if}{#if anyCountOnly}分母が {int(VERDICT_RATE_MIN_TURNS)} 件に届かない列は、件数だけを出します(分母の行に「{FEW_CELL}」)。{/if}確信度が {lowPercent} 以下の判定は入れていません。</p>
    {/if}
  </Explain>
  <div class="table-scroll">
    <table class="ledger small" data-testid="verdict-table" aria-labelledby="verdicts-h">
      <colgroup><col /><col /></colgroup>
      <colgroup span="5"></colgroup>
      <colgroup span="4"></colgroup>
      <colgroup><col /><col /></colgroup>
      <thead>
        <tr>
          <th scope="col" rowspan="2">工程(普段)</th>
          <th scope="col" rowspan="2" class="num">判定</th>
          <th scope="colgroup" colspan="5" class="grp">作業の依頼</th>
          <th scope="colgroup" colspan="4" class="grp">質問の依頼</th>
          <th scope="col" rowspan="2" class="num">判定不能</th>
          <th scope="col" rowspan="2" class="num" title="確信度が {lowPercent} 以下の判定。扱いの列と割合に入れません">確信度が低い</th>
        </tr>
        <tr>
          <th scope="col" class="num">そのまま</th>
          <th scope="col" class="num">中身を修正</th>
          <th scope="col" class="num">体裁を修正</th>
          <th scope="col" class="num">不採用</th>
          <th scope="col" class="num">採用率</th>
          <th scope="col" class="num">役に立った</th>
          <th scope="col" class="num">追加で聞いた</th>
          <th scope="col" class="num">的外れ</th>
          <th scope="col" class="num">役に立った率</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as r (r.name)}
          <tr><th scope="row">{r.name}</th>{@render outcomeCells(r.c)}</tr>
        {/each}
      </tbody>
      <tfoot>
        <tr><th scope="row">合計</th>{@render outcomeCells(agg.total)}</tr>
      </tfoot>
    </table>
  </div>

  <h3 class="sub" id="mismatch-h">合わなかった点 × 工程(普段)</h3>
  {#if !anyMismatch}
    <p class="note">修正・不採用・的外れと判定された依頼はありません{#if agg.total.lowConfidence > 0}(確信度が {lowPercent} 以下の判定を除く){/if}。</p>
  {:else}
  <div class="table-scroll">
    <table class="ledger small" data-testid="mismatch-table" aria-labelledby="mismatch-h">
      <thead>
        <tr>
          <th scope="col">合わなかった点</th>
          {#each mismatchCols as x (x.key)}<th scope="col" class="num">{x.name}</th>{/each}
        </tr>
      </thead>
      <tbody>
        {#each MISMATCHES as m (m)}
          {#if agg.total.byMismatch[m] > 0}
            <tr>
              <th scope="row">{MISMATCH_LABEL[m]}</th>
              {#each mismatchCols as x (x.key)}
                <td class="num">
                  {#if x.shares}{#if x.c.byMismatch[m]}{percent(x.shares[m], 1)}{:else}<span class="zero">0%</span>{/if}<span class="part"><span class="sr-only">、</span>{int(x.c.byMismatch[m])} 件</span>{:else if x.c.byMismatch[m]}{int(x.c.byMismatch[m])} 件{:else}<span class="zero">0</span>{/if}
                </td>
              {/each}
            </tr>
          {/if}
        {/each}
      </tbody>
      <tfoot>
        <tr data-testid="mismatch-base">
          <th scope="row">合わなかった点のある依頼(分母)</th>
          {#each mismatchCols as x (x.key)}<td class="num">{int(x.base)}{#if x.shares == null && x.base > 0}<span class="part">{FEW_CELL}</span>{/if}</td>{/each}
        </tr>
      </tfoot>
    </table>
  </div>
  {/if}
{/if}

<style>
  /* 表のすぐ下に続く小見出しは、上の表との間を広く取る(base.css の .sub-h と同じ間) */
  .sub {
    margin: 28px 0 8px;
    font-size: 0.875rem;
  }
  .part {
    display: block;
    font-size: 0.6875rem;
    font-weight: normal;
    color: var(--ink-3);
  }
  .zero {
    color: var(--ink-3);
  }
  /* 小見出しの横の「用語の説明」。字が小さいので、押す的を 24px 以上に広げる */
  .term {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    margin-left: 8px;
    font-size: 0.75rem;
    font-weight: normal;
    vertical-align: middle;
  }
  .strong {
    font-weight: 600;
  }
  tfoot th,
  tfoot td {
    font-weight: 600;
  }
</style>
