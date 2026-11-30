<script lang="ts">
  // 概況の「何が効くか」: 設定(モデルと推論強度・llm-wiki の参照・skill・agent・MCP サーバー)の群ごとに、セッション単位の値を並べる(lib/setting-groups.ts)。
  // 工程を選ぶと、主な工程(実働のいちばん長い工程。lib/main-phase.ts)がその工程のセッションだけにする。
  // 差は相関なので、そのことを表の上に畳まずに書き、期間をそろえた比べ方は「比べる」の節に任せる。人の軸は作らない。
  // AI の変更の残存は群どうしで並べない(比べる版と日数・照合不可の理由・開始時の基準の記録 / 推定をそろえて出すのは「比べる」の節)
  import Icon from './Icon.svelte';
  import Explain from './Explain.svelte';
  import { dec, duration, FEW_CELL, int, missingCellWhy, percent } from '../../lib/format.ts';
  import { usdText } from '../../lib/cost.ts';
  import { SHORT_ACTIVE_CELL, SHORT_ACTIVE_TEXT, ratioRangeText, ratioText } from '../../lib/effort-ratio.ts';
  import { mainPhaseCounts, mainPhaseOf, outOfRangeTurns } from '../../lib/main-phase.ts';
  import { COMPARE_MIN_SESSIONS } from '../../lib/compare.ts';
  import { crossesZero, diffVerdictText, SETTING_AXES, SETTING_AXIS_LABEL, SETTING_NAMES_MAX, settingTable, splitFolded, wikiAnswer, type ComparePreset, type SettingAxis, type SettingRow, type ShareDiff } from '../../lib/setting-groups.ts';
  import { wikiStateBrief, type WikiState } from '../../lib/wiki.ts';
  import { PHASE_LABEL, PHASES, type Phase } from '../../shared/turns.ts';
  import type { SessionSummary } from '../../lib/types.ts';
  import { LOW_CONFIDENCE } from '../../lib/aggregate.ts';
  import { lowConfidenceVerdicts } from '../../lib/verdicts.ts';

  let {
    sessions,
    wiki,
    wikiPageNames = [],
    verdicts = false,
    retention = false,
    oncompare,
  }: {
    /** 絞り込み後のセッション */
    sessions: SessionSummary[];
    wiki: WikiState;
    wikiPageNames?: readonly string[];
    /** 依頼ごとの LLM の判定を取り込んだか(採用率の列を出す) */
    verdicts?: boolean;
    /** AI の変更の残存を照合してあるか(残存を条件で比べる「比べる」へのリンクを出す) */
    retention?: boolean;
    /** 「比べる」をその群の条件で開く */
    oncompare?: (p: NonNullable<ComparePreset>) => void;
  } = $props();

  let axis = $state<SettingAxis>('model');
  let phase = $state<'' | Phase>('');
  /** 選んでいた工程が、上の絞り込みで 0 件になって「すべて」に戻したときの知らせ(状態の行に出す) */
  let phaseReset = $state('');
  const counts = $derived(mainPhaseCounts(sessions));
  // 選んでいた工程のセッションが絞り込みで 0 件になったら「すべて」に戻す(select が空欄のまま残らないように)
  $effect(() => {
    const p = phase;
    if (p && counts.byPhase[p] === 0) {
      phase = '';
      phaseReset = `主な工程が${PHASE_LABEL[p]}のセッションが、この絞り込みに無いので、工程を「すべて」に戻しました。`;
    }
  });
  const pool = $derived(phase ? sessions.filter((s) => mainPhaseOf(s.turnRows) === phase) : sessions);
  const dropped = $derived(outOfRangeTurns(sessions));
  const wikiNote = $derived(wikiStateBrief(wiki));
  const table = $derived(axis === 'wiki' && wikiNote ? null : settingTable(pool, axis));
  /** 判断に使える列(手戻りなし・人手 ÷ 実働・採用率)の値が 1 つも出ない群は表の下に畳む(組は割らない) */
  const parts = $derived(table && !table.empty ? splitFolded(table.rows, verdicts) : { shown: [], folded: [] });
  const answer = $derived(wiki === 'counted' ? wikiAnswer(pool, wikiPageNames) : null);
  const min = COMPARE_MIN_SESSIONS;
  /** 確信度が低く、採用率(LLM)から外した依頼ごとの判定(この工程の選び方のセッション) */
  const lowVerdicts = $derived(verdicts ? lowConfidenceVerdicts(pool) : 0);

  const rateText = (x: number | null): string => (x == null ? '—' : percent(x, 1));
  /** 割合の差の符号つきの書き方(ポイント。丸めて 0 なら符号を付けない) */
  function pt(x: number): string {
    const v = Math.round(Math.abs(x) * 1000) / 10;
    return v === 0 ? '0' : `${x >= 0 ? '+' : '−'}${dec(v)}`;
  }
  function diffText(d: ShareDiff): string {
    const ci = d.ci ? `(95% の幅 ${pt(d.ci[0])}〜${pt(d.ci[1])} ポイント)` : '';
    return `差 ${pt(d.d)} ポイント${ci}`;
  }
  /** 「比べる」の条件をその群にしてから、リンクの行き先(#compare)へはブラウザがいつもどおり移る */
  const openCompare = (p: NonNullable<ComparePreset>): void => oncompare?.(p);
  /** 組の最後の行か(使った / 使わなかったの組の区切りの線) */
  const pairEnd = (rows: readonly SettingRow[], i: number): boolean => rows[i].side === 'unused' && axis !== 'wiki';
  const choosePhase = (): void => void (phaseReset = '');
</script>

{#snippet groupRow(r: SettingRow, rows: readonly SettingRow[], i: number)}
  {@const st = r.stats}
  {@const preset = r.compare}
  <tr class:pair-end={pairEnd(rows, i)} data-group={r.key}>
    <th scope="row" class="grp">
      {#if r.name}<span class="nm" class:dim={r.side === 'unused'} translate="no">{r.name}</span>{/if}
      <span class:side={!!r.name}>{r.label}</span>
      {#if preset && r.side !== 'unused'}<a class="cmp" href="#compare" onclick={() => openCompare(preset)} data-testid="what-compare">比べる<Icon name="arrow-right" class="trail" /></a>{/if}
    </th>
    <td class="num">{int(st.sessions)}</td>
    <td class="num">{rateText(st.noRework.rate)}<span class="part"><span class="sr-only">、</span>{int(st.noRework.clean)} / {int(st.noRework.scored)}</span></td>
    <!-- 差の 95% の幅は title と読み上げに(セルの下には、幅が 0 をまたがないときの印だけ) -->
    <td class="num" data-testid="what-diff" title={r.diff?.ci ? `95% の幅 ${pt(r.diff.ci[0])}〜${pt(r.diff.ci[1])} ポイント${crossesZero(r.diff.ci) ? '(0 をまたぐ)' : ''}` : undefined}>
      {#if r.diff}
        {pt(r.diff.d)} ポイント{#if r.diff.ci}<span class="sr-only">、幅 {pt(r.diff.ci[0])}〜{pt(r.diff.ci[1])}{crossesZero(r.diff.ci) ? '、0 をまたぐ' : ''}</span>{#if !crossesZero(r.diff.ci)}<span class="sig" data-testid="what-diff-sig"><span class="sig-mark" aria-hidden="true"></span>差あり(相関)</span>{/if}{/if}
      {:else if r.diff === null}—<span class="part">{FEW_CELL}</span>{/if}
    </td>
    <!-- 平均の母集団(記録のあるセッションの数)は title に。「—」のときだけ短い理由 -->
    <td class="num" title="実働の記録がある {int(st.active.n)} セッションの平均">{#if st.active.mean == null}—<span class="part">{missingCellWhy(st.active.n)}</span>{:else}{duration(st.active.mean)}{/if}</td>
    <td class="num" title="AIU の記録がある {int(st.cost.n)} セッションの平均{st.cost.premiumOnly ? `(premium request だけの ${int(st.cost.premiumOnly)} セッションは金額にしていません)` : ''}">{#if st.cost.mean == null}—<span class="part">{missingCellWhy(st.cost.n)}</span>{:else}{usdText(st.cost.mean)}{/if}</td>
    <td class="num" data-testid="what-ratio" title={st.range ? `${ratioRangeText(st.range)}(推定と実働の記録の両方がある ${int(st.ratioSessions)} セッション)` : `推定と実働の記録の両方がある ${int(st.ratioSessions)} セッション`}>
      {ratioText(st.ratio.ratio)}{#if st.ratio.ratio == null}<span class="part">{missingCellWhy(st.ratioSessions, '判定なし')}</span>{:else if st.range}<span class="sr-only">、{ratioRangeText(st.range)}</span>{/if}
      <!-- 比の分母(AI の実働)が短いとき: 印と短い言葉(全文は title と読み上げ。効いているかの比の行と同じ判定・同じ言葉)。比は消さない -->
      {#if st.ratioShort}<span class="part short" title={SHORT_ACTIVE_TEXT} data-testid="what-ratio-short"><Icon name="warn" /><span aria-hidden="true">{SHORT_ACTIVE_CELL}</span><span class="sr-only">、注意: {SHORT_ACTIVE_TEXT}</span></span>{/if}
    </td>
    {#if verdicts}<td class="num">{rateText(st.adopt.rate)}<span class="part"><span class="sr-only">、</span>{st.adopt.rate == null ? missingCellWhy(st.adopt.workDecided, '判定なし') : `${int(st.adopt.workDecided)} 件中`}</span></td>{/if}
  </tr>
{/snippet}

{#snippet groupHead()}
  <thead>
    <tr>
      <th scope="col">群</th>
      <th scope="col" class="num">セッション</th>
      <th scope="col" class="num" title="手戻りのないセッションの割合(記録。採点できたセッションのうち)">手戻りなし(記録)</th>
      <th scope="col" class="num" title="手戻りのないセッションの割合の差(この群 − {axis === 'model' ? 'ほかの群すべて' : '使わなかった側'})と、その 95% の幅(Newcombe)">差</th>
      <th scope="col" class="num" title="1 セッションあたりの実働(実働の記録があるセッションの平均)">実働 / 件</th>
      <th scope="col" class="num" title="1 セッションあたりの AI の費用(AIU の記録があるセッションの平均。定価換算の目安)">費用 / 件(目安)</th>
      <th scope="col" class="num" title="推定人手工数 ÷ AI の実働(推定と実働の記録の両方があるセッション)">人手 ÷ 実働(推定)</th>
      {#if verdicts}<th scope="col" class="num" title="依頼の採用率(LLM の判定。そのまま採用 ÷ 判定できた作業の依頼)">採用率(LLM)</th>{/if}
    </tr>
  </thead>
{/snippet}

<section class="section" id="what" aria-labelledby="what-h" data-testid="what">
  <div class="section-head explained">
    <h2 id="what-h">何が効くか</h2>
    <p>モデルと推論強度・llm-wiki・skill・agent・MCP の群ごとに、手戻り・実働・費用・推定の比を並べます。</p>
    <Explain of="何が効くか" testid="what-explain">
      <p data-testid="what-caution-detail">差は相関で、条件(期間・作業の中身・人)の違いが原因とは限りません。群が多いと、偶然の差も出ます。セッションの大きさ(実働)の違いもそのまま差に出ます。期間や工程をそろえて差の幅を見るには「比べる」の節を使ってください。</p>
      <p>セルの下の小さな行は、割合の分子 / 分母(手戻りなし)、分母(採用率の「n 件中」)、「—」の理由(件数不足 = 下限に届かない、記録なし・判定なし = 分母が 0)です。差の 95% の幅、実働 / 件と費用 / 件の平均に入れたセッションの数(premium request だけで金額にしていないセッションの数も)、人手 ÷ 実働の幅と母集団の件数は、そのセルの説明(マウスを重ねると出る)にあります。</p>
      {#if answer}
        <p data-testid="what-wiki-effects">llm-wiki の「役立ったか」は、読んだページの役立った率(役立った ÷(役立った + 役立たなかった)。ページ × セッションの延べ)です。参照したセッションの判定の wiki の効果: 役立った {int(answer.effects.helped)}・影響なし {int(answer.effects.none)}・邪魔 {int(answer.effects.hurt)}(判定のある {int(answer.effects.judged)} セッション)。</p>
      {/if}
      <p>列: 手戻りなし = 手戻りのないセッションの割合(記録)、差 = その割合の差と 95% の幅、実働 / 件 = 1 セッションあたりの実働、費用 / 件 = 1 セッションあたりの AI の費用(AIU の記録があるセッションの平均。定価換算の目安)、人手 ÷ 実働 = 推定人手工数 ÷ AI の実働(推定)、採用率(LLM)= 依頼の採用率(LLM の判定)。人手 ÷ 実働の分母(群の AI の実働の合計)が分・秒で書くほど短い群は、比が数十秒の違いで大きく動くので、比の下に注意の印と「{SHORT_ACTIVE_CELL}」を添えます(比は消しません)。</p>
      <p>どの値もセッションの単位です。手戻りのないセッションは「比べる」と同じ定義(依頼の記録が 2 件以上あるセッションのうち、2 件目以降に直し・差し戻しが無く、中断も無いもの)で、差はこの群とほかの群(使った / 使わなかったでは、使わなかった側)の差、幅は Newcombe の方法の 95% です。幅が 0 をまたがない差には「差あり(相関)」と印を付けます。どの値も、群のセッション(割る数)が {int(min)} 件に届かなければ「—」です。手戻りなし・人手 ÷ 実働{verdicts ? '・採用率' : ''}のどれも出ない群は、実働・費用だけでは群を比べられないので、表の下に畳みます(開けば、実働・費用の値も同じ列で見えます)。使った / 使わなかったの組は割らず、使った側にこれらの値が出ないときに組ごと畳みます。</p>
      <p>モデルと推論強度は、本体のリクエストの 90% 以上が同じ組なら、その組の群に入れます(決まらないものは「混在」、本体のリクエストの記録が無いものは「記録なし」)。skill・agent・MCP は、使ったセッションが {int(min)} 件以上ある名前を、使ったセッションの多い順に {int(SETTING_NAMES_MAX)} つまで並べます。群の「比べる」は、そのモデルにほかの推論強度の群があれば推論強度どうし、無ければモデルどうしで開きます。</p>
      <p>工程を選ぶと、主な工程(依頼ごとの工程のうち、実働のいちばん長い工程)がその工程のセッションだけで数えます。主な工程が決まらない(依頼ごとの記録か実働の記録が無い)セッションは {int(counts.none)} 件です(<a href="glossary.html#main-phase">用語の説明</a>)。{#if dropped > 0}工程の番号が分からない依頼 {int(dropped)} 件は、主な工程を決めるのに使っていません。{/if}</p>
      <p>依頼の採用率は LLM の判定で、手戻り(記録)とは別の列に置き、1 つの点数にしません。確信度が {Math.round(LOW_CONFIDENCE * 100)}% 以下の判定は、分子と分母に入れません{#if lowVerdicts > 0}(<span data-testid="what-verdict-low">{int(lowVerdicts)} 件</span>){/if}。AI の変更の残存は、比べる版と日数をそろえる必要があるので、この表には並べません(「比べる」の節で、条件をそろえて比べられます)。</p>
    </Explain>
  </div>

  {#if answer}
    {@const verdict = diffVerdictText(answer.verdict, min)}
    {@const decided = answer.pages.yes + answer.pages.no}
    <!-- llm-wiki の答え: 記録(手戻り)と LLM の見立てを、1 つの面の中の別の欄に置く(混ぜない)。大きな字の横に、差があるかの 1 文と分母を必ず出す -->
    <div class="wiki-answer" data-testid="what-wiki">
      <div class="wa" data-testid="what-wiki-record">
        <span class="wk">llm-wiki の参照あり / なし(記録)</span>
        <span class="wv-row"><span class="wv">{rateText(answer.ref.rate)} / {rateText(answer.noref.rate)}</span><span class="wv-say" class:sig-say={answer.verdict === 'diff'} data-testid="what-wiki-verdict" data-verdict={answer.verdict}>{#if answer.verdict === 'diff'}<span class="sig-mark" aria-hidden="true"></span>{/if}{verdict}</span></span>
        <span class="wn">手戻りのないセッションの割合。参照あり {int(answer.ref.clean)} / {int(answer.ref.scored)}・参照なし {int(answer.noref.clean)} / {int(answer.noref.scored)} セッション{#if answer.diff}。{diffText(answer.diff)}{/if}</span>
      </div>
      <div class="wa" data-testid="what-wiki-llm">
        <span class="wk">役立ったか(LLM の見立て)</span>
        <span class="wv-row"><span class="wv">{rateText(answer.pages.rate)}</span><span class="wv-n" data-testid="what-wiki-pages-n">延べ {int(decided)} 件{#if answer.pages.rate == null}({FEW_CELL}。下限 {int(min)} 件){/if}</span></span>
        <span class="wn">読んだページの役立った率。役立った {int(answer.pages.yes)}・役立たなかった {int(answer.pages.no)}。<span data-testid="what-wiki-pages-other">分からない {int(answer.pages.unknown)}・未判定 {int(answer.pages.unjudged)} は分母に入れていません</span></span>
      </div>
    </div>
  {:else}
    <p class="note" data-testid="what-wiki-off">{wikiNote}</p>
  {/if}

  <div class="controls">
    <div class="seg" role="group" aria-label="群の軸">
      {#each SETTING_AXES as a (a)}
        <button type="button" aria-pressed={axis === a} onclick={() => (axis = a)} data-testid="what-axis-{a}">{SETTING_AXIS_LABEL[a]}</button>
      {/each}
    </div>
    <label class="phase">
      <span class="pk">工程</span>
      <select bind:value={phase} onchange={choosePhase} data-testid="what-phase">
        <option value="">すべて({int(sessions.length)})</option>
        {#each PHASES as p (p)}
          {#if counts.byPhase[p] > 0}<option value={p}>主な工程が{PHASE_LABEL[p]}({int(counts.byPhase[p])})</option>{/if}
        {/each}
      </select>
    </label>
  </div>
  <p class="phase-status" role="status" data-testid="what-phase-status">{phaseReset}</p>
  <!-- 差が相関であることは畳まずに見せる(群の差を設定の効果と読まないように) -->
  <p class="caution" data-testid="what-caution">差は相関で、原因とは限りません。期間や工程をそろえて比べるには<a href="#compare">比べる<Icon name="arrow-right" class="trail" /></a></p>

  {#if !table}
    <p class="note" data-testid="what-empty">{wikiNote}</p>
  {:else if table.empty}
    <p class="note" data-testid="what-empty">{table.empty}(この絞り込み{phase ? `・主な工程が${PHASE_LABEL[phase]}` : ''}の {int(pool.length)} セッション)。</p>
  {:else}
    {#if parts.shown.length}
      <div class="table-scroll">
        <table class="ledger" data-testid="what-table" aria-label="{SETTING_AXIS_LABEL[axis]}の群ごとの値">
          {@render groupHead()}
          <tbody>
            {#each parts.shown as r, i (r.key)}{@render groupRow(r, parts.shown, i)}{/each}
          </tbody>
        </table>
      </div>
    {:else}
      <p class="note" data-testid="what-empty">どの群も、手戻りなし・人手 ÷ 実働{verdicts ? '・採用率' : ''}の件数が下限に届かないので、表の下に畳んでいます(この絞り込み{phase ? `・主な工程が${PHASE_LABEL[phase]}` : ''}の {int(pool.length)} セッション)。</p>
    {/if}
    {#if parts.folded.length}
      <details class="folded tableview" data-testid="what-folded">
        <summary class="disc"><Icon name="chevron" />件数が下限に届かない群 {int(parts.folded.length)} 件</summary>
        <div class="table-scroll">
          <table class="ledger" aria-label="{SETTING_AXIS_LABEL[axis]}の、件数が下限に届かない群">
            {@render groupHead()}
            <tbody>
              {#each parts.folded as r, i (r.key)}{@render groupRow(r, parts.folded, i)}{/each}
            </tbody>
          </table>
        </div>
      </details>
    {/if}
    <p class="note" data-testid="what-scope">
      {int(pool.length)} セッション{phase ? `(主な工程が${PHASE_LABEL[phase]})` : ''}で数えています。{#if table.omitted > 0}使ったセッションが {int(min)} 件以上ある名前は、ほかに {int(table.omitted)} つあります(表は上位 {int(SETTING_NAMES_MAX)} つ)。{/if}
    </p>
  {/if}
  {#if retention}
    <!-- AI の変更の残存は群どうしで並べない(比べる版と日数・照合不可の理由・開始時の基準をそろえるのは「比べる」の節) -->
    <p class="more" data-testid="what-retention-link"><a href="#compare">AI の変更の残存を条件で比べるには 比べる<Icon name="arrow-right" class="trail" /></a></p>
  {/if}
</section>

<style>
  /* llm-wiki の答え: 1 枚の面を縦の 1px の線で 2 つの欄に分ける(記録と LLM の見立てを混ぜない) */
  .wiki-answer {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(18em, 1fr));
    margin-bottom: 12px;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    overflow: clip;
  }
  .wa {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
    padding: 12px 20px;
    border-left: 1px solid var(--rule);
    margin-left: -1px;
  }
  .wk {
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .wv {
    font-size: 1.125rem;
    font-weight: 600;
    line-height: 1.3;
  }
  /* 大きな字と、その横の 1 文(差があるか)・分母(延べ n 件)。字は大きな字の 1 段下で、折り返すときは下の行へ */
  .wv-row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 10px;
  }
  .wv-say,
  .wv-n {
    font-size: var(--fs-table);
    font-weight: 600;
    color: var(--ink);
  }
  .wv-say {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
  }
  /* 差あり(相関)の印: 墨の小さな四角(良否の色を付けない。言葉が添う) */
  .sig-mark {
    display: inline-block;
    flex: none;
    width: 0.5em;
    height: 0.5em;
    background: var(--ink);
    border-radius: 1px;
    transform: translateY(-0.05em);
  }
  .sig {
    display: flex;
    align-items: baseline;
    justify-content: flex-end;
    gap: 4px;
    font-size: 0.6875rem;
    font-weight: 600;
    color: var(--ink);
    white-space: nowrap;
  }
  .phase-status {
    margin: 4px 0 0;
    font-size: var(--fs-table);
    color: var(--ink);
  }
  .phase-status:empty {
    margin: 0;
  }
  /* 件数が下限に届かない群(表の下に畳む。開けば同じ列で見える) */
  .folded > .table-scroll {
    margin-top: 6px;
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
  .wn {
    font-size: var(--fs-note);
    color: var(--ink-3);
    overflow-wrap: anywhere;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
  }
  .phase {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .phase select {
    min-height: 32px;
    padding: 3px 8px;
    font: inherit;
    font-size: var(--fs-table);
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--control);
    border-radius: var(--r-ctl);
    max-width: 20em;
  }
  .phase select:hover {
    border-color: var(--accent);
  }
  .caution {
    margin: 8px 0;
    font-size: var(--fs-table);
    color: var(--ink);
    max-width: none;
  }
  .caution a {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    margin-left: 0.3em;
  }
  .part {
    display: block;
    font-size: 0.6875rem;
    font-weight: normal;
    color: var(--ink-3);
  }
  /* 比の分母が短いときの注意(印 + 短い言葉 + warn の色。良し悪しの色は付けない) */
  .part.short {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 3px;
    color: var(--warn);
    white-space: nowrap;
  }
  .grp {
    min-width: 11em;
  }
  .grp .nm {
    display: block;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .grp .nm.dim {
    font-weight: 400;
    color: var(--ink-3);
  }
  .grp .side {
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  .cmp {
    display: flex;
    align-items: center;
    width: fit-content;
    min-height: 24px;
    font-size: var(--fs-note);
  }
  .grp > span:not(.nm) {
    display: block;
  }
  /* 使った / 使わなかったの組の区切り(組の最後の行の下を濃い線に) */
  tr.pair-end > * {
    border-bottom-color: var(--rule-strong);
  }
  @media (max-width: 720px) {
    .phase select {
      max-width: 100%;
    }
  }
  @media (forced-colors: active) {
    .sig-mark {
      forced-color-adjust: none;
      background: CanvasText;
    }
  }
</style>
