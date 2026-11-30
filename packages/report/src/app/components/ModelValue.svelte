<script lang="ts">
  import { effortLabel } from '../../lib/exec-labels.ts';
  import { dec, int, modelLabel, percent } from '../../lib/format.ts';
  import { LOW_CONFIDENCE } from '../../lib/aggregate.ts';
  import { adoptRate, aiu, effortFindings, helpfulRate, keptShare, MIN_SESSIONS, mean, modelValue, ratio, type ValueRow } from '../../lib/model-value.ts';
  import { lowConfidenceVerdicts, VERDICT_RATE_MIN_TURNS } from '../../lib/verdicts.ts';
  import { enoughMeasured, RETENTION_MIN_SESSIONS } from '../../lib/retention.ts';
  import type { SessionSummary } from '../../lib/types.ts';
  import Explain from './Explain.svelte';

  let { sessions }: { sessions: readonly SessionSummary[] } = $props();

  let split = $state(true);
  /** 人で絞る。人の記録が 2 人以上あるときだけ選べる。読み取りも、選んだ人のセッションだけで作る(none は人の記録が無いセッション) */
  type PersonPick = { kind: 'all' } | { kind: 'none' } | { kind: 'person'; name: string };
  let pick = $state<PersonPick>({ kind: 'all' });
  const people = $derived.by(() => {
    const n = new Map<string, number>();
    let none = 0;
    for (const s of sessions) {
      if (s.person) n.set(s.person, (n.get(s.person) ?? 0) + 1);
      else none++;
    }
    return { list: [...n].map(([name, c]) => ({ name, sessions: c })).sort((a, b) => a.name.localeCompare(b.name)), none };
  });
  const byPerson = $derived(people.list.length >= 2);
  // 上の絞り込みで選んでいた人がいなくなったときと、人が 1 人以下になって選択欄が消えたときは、すべてに戻す
  $effect(() => {
    const p = pick;
    if (p.kind === 'all') return;
    const gone = !byPerson || (p.kind === 'none' ? people.none === 0 : !people.list.some((x) => x.name === p.name));
    if (gone) pick = { kind: 'all' };
  });
  /** 選択欄の値(選択肢の位置で表す。名前を値にしないので、どんな名前とも重ならない) */
  const pickValue = $derived(pick.kind === 'all' ? 'all' : pick.kind === 'none' ? 'none' : `p${people.list.findIndex((x) => x.name === (pick as { name: string }).name)}`);
  function choose(v: string): void {
    if (v === 'all') pick = { kind: 'all' };
    else if (v === 'none') pick = { kind: 'none' };
    else {
      const x = people.list[Number(v.slice(1))];
      pick = x ? { kind: 'person', name: x.name } : { kind: 'all' };
    }
  }
  const mine = $derived(!byPerson || pick.kind === 'all' ? sessions : sessions.filter((s) => (pick.kind === 'none' ? !s.person : pick.kind === 'person' && s.person === pick.name)));
  const rows = $derived(modelValue(mine, split));
  const findings = $derived(effortFindings(modelValue(mine, true), modelValue(mine, false)));
  // 記録の無い効果の列は出さない
  const hasJudged = $derived(rows.some((r) => r.completed.weight > 0 || r.quality.weight > 0 || r.hours.weight > 0));
  const hasVerdicts = $derived(rows.some((r) => r.turns.judged > 0));
  /** 確信度が低く、採用率・役に立った率から外した依頼ごとの判定(按分しない数) */
  const lowVerdicts = $derived(hasVerdicts ? lowConfidenceVerdicts(mine) : 0);
  const hasRetention = $derived(rows.some((r) => r.retention.withAi > 0));
  const effects = $derived((hasJudged ? 4 : 0) + (hasVerdicts ? 2 : 0) + (hasRetention ? 2 : 0) + 1);

  const perRequest = (r: ValueRow): number | null => (r.nanoAiu > 0 ? ratio(aiu(r.nanoAiu), r.requests) : null);
  const perSession = (r: ValueRow): number | null => (r.nanoAiu > 0 ? ratio(aiu(r.nanoAiu), r.weight) : null);
  const hoursPerAiu = (r: ValueRow): number | null => ratio(r.hours.sum, aiu(r.judgedNanoAiu));
  const pct = (part: number, whole: number): string => (whole > 0 ? percent(part, whole) : '—');
  const shareText = (x: number | null): string => (x == null ? '—' : percent(x, 1));
  const w = (x: number): string => dec(Math.round(x * 10) / 10);
  const effortName = (r: ValueRow): string => (r.effort == null ? '強度の記録なし' : effortLabel(r.effort));
</script>

<section class="section" id="model-value" aria-labelledby="model-value-h">
  <!-- 説明は最初の 1 文だけを見せ、数え方は「読み方」に畳む。差や相関の読み違いを防ぐ但し書きは、表の下に畳まずに見せる -->
  <div class="section-head explained">
    <h2 id="model-value-h">モデルと推論強度の効果</h2>
    <!-- 見出しの横の操作は 1 つのまとまりにする(格子の 2 列目に並べる。ばらばらに置くと次の行の右端に回る) -->
    <div class="controls">
      <div class="seg" role="group" aria-label="行の分け方">
        <button type="button" aria-pressed={!split} onclick={() => (split = false)}>モデルごと</button>
        <button type="button" aria-pressed={split} onclick={() => (split = true)}>推論強度で分ける</button>
      </div>
      {#if byPerson}
        <label class="who">
          <span>人</span>
          <select value={pickValue} onchange={(e) => choose(e.currentTarget.value)} data-testid="model-value-person">
            <option value="all">すべて({int(sessions.length)})</option>
            {#each people.list as p, i (p.name)}<option value={`p${i}`}>{p.name}({int(p.sessions)})</option>{/each}
            {#if people.none > 0}<option value="none">(人の記録なし)({int(people.none)})</option>{/if}
          </select>
        </label>
      {/if}
    </div>
    <p>モデル{split ? '・推論強度' : ''}ごとの効果を、セッションの効果をリクエストの割合で按分して並べます。</p>
    <Explain of="モデルと推論強度の効果" testid="model-value-explain">
      <p>推論強度はリクエストごとに決まりますが、効果の記録(セッションの判定・依頼の判定・AI の変更の残存・ツールの失敗)はセッションごとにしかありません。そこで、セッションの効果を、そのセッションのリクエストに占めるモデル{split ? ' × 推論強度' : ''}の割合で按分して数えています(1 セッションの重みの合計は 1)。コスト(リクエスト・AIU)は按分せず、そのモデル{split ? ' × 推論強度' : ''}のリクエストの実数です。{#if hasRetention}AI の変更の残存は、照合できたまとまり(照合不可を除く)のうち残っている(そのまま + 直されて)割合で、「比べる」と同じ数え方です。照合できたセッションが {RETENTION_MIN_SESSIONS} 件未満の行は割合を出しません。{/if}</p>
      {#if byPerson}<p>人によって作業の中身や結果が似るので、人で絞ると人の違いの影響を減らして読めます(人で絞ると件数が減り、※ の行が増えます)。</p>{/if}
      <p>表の上の読み取りは、セッションが {MIN_SESSIONS} 件以上の強度どうしで、効果はその記録があるセッションが按分して {MIN_SESSIONS} 件分以上あるものだけを並べます(「比べる」で割合と平均を出す件数と同じ)。「比べる」の推論強度(本体の推論強度が決まったセッションだけを並べます)で差の幅が出るのは、手戻りのないセッションの割合やテストの結果の割合など、セッションを単位にした割合と平均の行だけです(達成率・品質・採用率の行は無く、ツールの失敗率と AI の変更の残存の割合には幅を出しません)。</p>
      {#if hasVerdicts}<p>採用率は判定できた作業の依頼のうち「そのまま採用」の割合、役に立った率は判定できた質問の依頼のうち「役に立った」の割合で、「採用(LLM の判定)」の表と同じ定義です(判定不能と、確信度が {Math.round(LOW_CONFIDENCE * 100)}% 以下の判定は分母に入れません)。按分した分母が {VERDICT_RATE_MIN_TURNS} 件分に届かない行は「—」です。</p>{/if}
      <p>難しい作業ほど強い推論強度や上位のモデルを選びやすいので、差がそのまま強度やモデルの効果とは限りません。按分した値は、セッションを単位にした差の幅(95%)を出せないので、読み取りは値を並べるだけで、差があるとは言えません。{#if hasVerdicts && lowVerdicts > 0}<span data-testid="model-value-low-verdicts">確信度が {Math.round(LOW_CONFIDENCE * 100)}% 以下の依頼ごとの判定 {int(lowVerdicts)} 件は、採用率と役に立った率に入れていません。</span>{/if}</p>
      {#if !hasJudged || !hasVerdicts}<p>{#if !hasJudged}セッションの判定(atlas judge)をすると、達成率・品質・手戻り・人手工数あたりのコストも出ます。{/if}{#if !hasVerdicts}依頼の判定をすると、採用率と役に立った率も出ます。{/if}</p>{/if}
    </Explain>
  </div>
  {#if byPerson && pick.kind !== 'all'}
    <p class="note" data-testid="model-value-person-note">{pick.kind === 'none' ? '人の記録が無いセッション' : `${pick.name} のセッション`}({int(mine.length)} 件)だけで表と読み取りを作っています。</p>
  {/if}
  {#if rows.length === 0}
    <p class="note">モデル別のリクエストの記録があるセッションがありません。</p>
  {:else}
    {#if findings.length > 0}
      <ul class="findings" data-testid="model-value-findings">
        {#each findings as f (f)}<li>{f}</li>{/each}
      </ul>
    {/if}
    <div class="table-scroll">
      <table class="ledger" data-testid="model-value-table">
        <thead>
          <tr>
            <th scope="col" rowspan="2">モデル</th>
            {#if split}<th scope="col" rowspan="2">推論強度</th>{/if}
            <th scope="colgroup" colspan="4" class="grp">使った量とコスト</th>
            <th scope="colgroup" colspan={effects} class="grp">効果</th>
          </tr>
          <tr>
            <th scope="col" class="num" title="このモデル{split ? '・強度' : ''}を使ったセッションの数(括弧はリクエストの割合で按分した数)">セッション</th>
            <th scope="col" class="num">リクエスト</th>
            <th scope="col" class="num" title="1 リクエストあたりの AIU">AIU / リクエスト</th>
            <th scope="col" class="num" title="按分した 1 セッションあたりの AIU">AIU / セッション</th>
            {#if hasJudged}
              <th scope="col" class="num" title="セッションの判定で、依頼を達成したとされた割合">達成率</th>
              <th scope="col" class="num" title="セッションの判定の成果の質(1〜5)の平均">品質</th>
              <th scope="col" class="num" title="セッションの判定の手戻りの多さ(0〜5)の平均。小さいほど良い">手戻り</th>
              <th scope="col" class="num" title="推定人手工数(時間)÷ AIU。1 AIU で何時間分の作業をしたか。確信度の低い推定は入れていません">人手工数 / AIU</th>
            {/if}
            {#if hasVerdicts}
              <th scope="col" class="num" title="そのまま採用 ÷ 判定できた作業の依頼(按分。判定不能と確信度の低い判定を除く)。分母が {VERDICT_RATE_MIN_TURNS} 件分未満なら —">採用率</th>
              <th scope="col" class="num" title="役に立った ÷ 判定できた質問の依頼(按分。判定不能と確信度の低い判定を除く)。分母が {VERDICT_RATE_MIN_TURNS} 件分未満なら —">役に立った率</th>
            {/if}
            {#if hasRetention}
              <th scope="col" class="num" title="AI の変更があったセッションのうち、VCS と照合できたセッションの数(残っている割合の分母になるセッション)">照合できた / AI の変更あり</th>
              <th scope="col" class="num" title="照合できたまとまり(照合不可を除く)のうち、残っている(そのまま + 直されて)割合。まとまりの単位で、「比べる」と同じ数え方。照合できたセッションが {RETENTION_MIN_SESSIONS} 件未満なら —">残っている割合</th>
            {/if}
            <th scope="col" class="num" title="ツールの呼び出しのうち失敗した割合。小さいほど良い">ツール失敗率</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as r (r.key)}
            <tr class:thin={r.sessions < MIN_SESSIONS}>
              <th scope="row" class="model" title={r.model}>{modelLabel(r.model)}</th>
              {#if split}<td>{effortName(r)}</td>{/if}
              <td class="num" title="按分したセッション {w(r.weight)}{r.sessions < MIN_SESSIONS ? `。${MIN_SESSIONS} 件未満なので、ばらつきが大きい` : ''}">{int(r.sessions)}{#if r.sessions < MIN_SESSIONS}<span class="mark" aria-hidden="true">※</span><span class="sr-only">(件数が少ない)</span>{/if}</td>
              <td class="num req">{int(r.requests)}</td>
              <td class="num">{dec(perRequest(r), '—')}</td>
              <td class="num">{dec(perSession(r), '—')}</td>
              {#if hasJudged}
                <td class="num" title="判定のあるセッション {w(r.completed.weight)}(按分)">{pct(r.completed.sum, r.completed.weight)}</td>
                <td class="num" title="判定のあるセッション {w(r.quality.weight)}(按分)">{dec(mean(r.quality), '—')}</td>
                <td class="num" title="判定のあるセッション {w(r.rework.weight)}(按分)">{dec(mean(r.rework), '—')}</td>
                <td class="num" title="推定人手工数 {w(r.hours.sum)} 時間(按分)÷ {dec(aiu(r.judgedNanoAiu))} AIU">{dec(hoursPerAiu(r), '—')}</td>
              {/if}
              {#if hasVerdicts}
                <td class="num" title="判定できた作業の依頼 {w(r.turns.workDecided)}・判定した依頼 {w(r.turns.judged)}(うち確信度が低い {w(r.turns.lowConfidence)})・そのセッション {w(r.turns.weight)}(按分)">{shareText(adoptRate(r))}</td>
                <td class="num" title="判定できた質問の依頼 {w(r.turns.questionDecided)}(按分)">{shareText(helpfulRate(r))}</td>
              {/if}
              {#if hasRetention}
                <td class="num" title="照合できたセッション {int(r.retention.sessions)} / AI の変更があったセッション {int(r.retention.withAi)}">{r.retention.withAi > 0 ? `${int(r.retention.sessions)} / ${int(r.retention.withAi)}` : '—'}</td>
                <td class="num" title="照合できたまとまり {w(r.retention.measured)}・そのセッション {w(r.retention.weight)}(按分){enoughMeasured(r.retention.sessions) ? '' : `。照合できたセッションが ${RETENTION_MIN_SESSIONS} 件未満なので出しません`}">{shareText(keptShare(r))}</td>
              {/if}
              <td class="num" title="ツールの呼び出し {w(r.tools.calls)}(按分)">{pct(r.tools.failures, r.tools.calls)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <!-- 差や相関を読み違えないための但し書きと、表の印(※)の意味は畳まずに見せる -->
    <p class="note" data-testid="model-value-caveat">
      差は相関で、強度やモデルの効果とは限りません(差の幅は出せません)。※ はセッションが {MIN_SESSIONS} 件未満の行です。
    </p>
  {/if}
</section>

<style>
  .who {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .who select {
    font: inherit;
    font-size: 0.8125rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--control);
    border-radius: var(--r-ctl);
    padding: 3px 8px;
    height: 32px;
    max-width: 16em;
  }
  .who select:hover {
    border-color: var(--accent);
  }
  /* モデルの名前は短いので、ハイフンの所で折らない(折ると行の高さがそろわず、表を見渡しにくい) */
  .model {
    white-space: nowrap;
  }
  .thin td,
  .thin th {
    color: var(--ink-2);
  }
  .mark {
    margin-left: 2px;
    font-size: 0.75rem;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px 12px;
  }
  /* 狭い幅では見出しの下の行に回る(base.css の .section-head)ので、左にそろえる */
  @media (max-width: 767.98px) {
    .controls {
      justify-content: flex-start;
    }
  }
  /* 読み取りの箇条書き(表の上。表との間を空ける) */
  .findings {
    margin: 0 0 var(--gap-grid);
    padding: 14px 20px 14px 36px;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    font-size: 0.8125rem;
    display: grid;
    gap: 4px;
  }
</style>
