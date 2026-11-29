<script lang="ts">
  // 概況の「何が効くか」: 設定(モデルと推論強度・llm-wiki の参照・skill・agent・MCP サーバー)の群ごとに、セッション単位の値を並べる(lib/setting-groups.ts)。
  // 工程を選ぶと、主な工程(実働のいちばん長い工程。lib/main-phase.ts)がその工程のセッションだけにする。
  // 差は相関なので、そのことを表の上に畳まずに書き、期間をそろえた比べ方は「比べる」の節に任せる。人の軸は作らない
  import Icon from './Icon.svelte';
  import Explain from './Explain.svelte';
  import { dec, duration, int, percent } from '../../lib/format.ts';
  import { usdText } from '../../lib/cost.ts';
  import { ratioRangeText, ratioText } from '../../lib/effort-ratio.ts';
  import { mainPhaseCounts, mainPhaseOf } from '../../lib/main-phase.ts';
  import { RETENTION_MIN_SESSIONS } from '../../lib/retention.ts';
  import { COMPARE_MIN_SESSIONS } from '../../lib/compare.ts';
  import { SETTING_AXES, SETTING_AXIS_LABEL, SETTING_NAMES_MAX, settingTable, wikiAnswer, type ComparePreset, type SettingAxis, type ShareDiff } from '../../lib/setting-groups.ts';
  import { wikiStateNote, type WikiState } from '../../lib/wiki.ts';
  import { PHASE_LABEL, PHASES, type Phase } from '../../shared/turns.ts';
  import type { SessionSummary } from '../../lib/types.ts';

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
    /** AI の変更の残存を照合してあるか(残存の列を出す) */
    retention?: boolean;
    /** 「比べる」をその群の条件で開く */
    oncompare?: (p: NonNullable<ComparePreset>) => void;
  } = $props();

  let axis = $state<SettingAxis>('model');
  let phase = $state<'' | Phase>('');
  const counts = $derived(mainPhaseCounts(sessions));
  const pool = $derived(phase ? sessions.filter((s) => mainPhaseOf(s.turnRows) === phase) : sessions);
  const wikiNote = $derived(wikiStateNote(wiki));
  const table = $derived(axis === 'wiki' && wikiNote ? null : settingTable(pool, axis));
  const answer = $derived(wiki === 'counted' ? wikiAnswer(pool, wikiPageNames) : null);
  const min = COMPARE_MIN_SESSIONS;

  const rateText = (x: number | null): string => (x == null ? '—' : percent(x, 1));
  /** 割合の差の符号つきの書き方(ポイント。丸めて 0 なら符号を付けない) */
  function pt(x: number): string {
    const v = Math.round(Math.abs(x) * 1000) / 10;
    return v === 0 ? '0' : `${x >= 0 ? '+' : '−'}${dec(v)}`;
  }
  function diffText(d: ShareDiff): string {
    const ci = d.ci ? `(95% の幅 ${pt(d.ci[0])}〜${pt(d.ci[1])} ポイント${d.ci[0] < 0 && d.ci[1] > 0 ? '。0 をまたぐ' : ''})` : '';
    return `差 ${pt(d.d)} ポイント${ci}`;
  }
  /** 「比べる」の条件をその群にしてから、リンクの行き先(#compare)へはブラウザがいつもどおり移る */
  const openCompare = (p: NonNullable<ComparePreset>): void => oncompare?.(p);
</script>

<section class="section" id="what" aria-labelledby="what-h" data-testid="what">
  <div class="section-head explained">
    <h2 id="what-h">何が効くか</h2>
    <p>モデルと推論強度・llm-wiki・skill・agent・MCP の群ごとに、手戻り・実働・費用・推定の比を並べます。</p>
    <Explain of="何が効くか" testid="what-explain">
      <p>列: 手戻りなし = 手戻りのないセッションの割合(記録)、差 = その割合の差と 95% の幅、実働 / 件 = 1 セッションあたりの実働、費用 / 件 = 1 セッションあたりの AI の費用(AIU の記録があるセッションの平均。定価換算の目安)、人手 ÷ 実働 = 推定人手工数 ÷ AI の実働(推定)、採用率(LLM)= 依頼の採用率(LLM の判定)、残存(記録)= AI の変更の残存(まとまりの単位)。</p>
      <p>どの値もセッションの単位です。手戻りのないセッションは「比べる」と同じ定義(依頼の記録が 2 件以上あるセッションのうち、2 件目以降に直し・差し戻しが無く、中断も無いもの)で、差はこの群とほかの群(使った / 使わなかったでは、使わなかった側)の差、幅は Newcombe の方法の 95% です。どの値も、群のセッション(割る数)が {int(min)} 件に届かなければ「—」です。</p>
      <p>モデルと推論強度は、本体のリクエストの 90% 以上が同じ組なら、その組の群に入れます(決まらないものは「混在」、本体のリクエストの記録が無いものは「記録なし」)。skill・agent・MCP は、使ったセッションが {int(min)} 件以上ある名前を、使ったセッションの多い順に {int(SETTING_NAMES_MAX)} つまで並べます。</p>
      <p>工程を選ぶと、主な工程(依頼ごとの工程のうち、実働のいちばん長い工程)がその工程のセッションだけで数えます。主な工程が決まらない(依頼ごとの記録か実働の記録が無い)セッションは {int(counts.none)} 件です(<a href="glossary.html#main-phase">用語の説明</a>)。</p>
      <p>依頼の採用率は LLM の判定、AI の変更の残存は VCS の記録で、どちらも別の列に置き、1 つの点数にしません。残存は、照合できたセッションが {int(RETENTION_MIN_SESSIONS)} 件に届かない群と、比べた版が混ざっている群では割合を出しません。</p>
    </Explain>
  </div>

  {#if answer}
    <!-- llm-wiki の答え: 記録(手戻り)と LLM の見立てを、1 つの面の中の別の欄に置く(混ぜない) -->
    <div class="wiki-answer" data-testid="what-wiki">
      <div class="wa" data-testid="what-wiki-record">
        <span class="wk">llm-wiki の参照あり / なし(記録)</span>
        <span class="wv">{rateText(answer.ref.rate)} / {rateText(answer.noref.rate)}</span>
        <span class="wn">手戻りのないセッションの割合。参照あり {int(answer.ref.clean)} / {int(answer.ref.scored)}・参照なし {int(answer.noref.clean)} / {int(answer.noref.scored)} セッション{#if answer.diff}。{diffText(answer.diff)}{:else}。どちらかの採点できたセッションが {int(min)} 件に届かないので、差は出していません{/if}</span>
      </div>
      <div class="wa" data-testid="what-wiki-llm">
        <span class="wk">役立ったか(LLM の見立て)</span>
        <span class="wv">{rateText(answer.pages.rate)}</span>
        <span class="wn">読んだページの役立った率(役立った {int(answer.pages.yes)} ÷(役立った + 役立たなかった {int(answer.pages.no)})。ページ × セッションの延べ){#if answer.pages.rate == null}。{int(min)} 件に届かないので割合は出していません{/if}。参照したセッションの判定の wiki の効果: 役立った {int(answer.effects.helped)}・影響なし {int(answer.effects.none)}・邪魔 {int(answer.effects.hurt)}(判定のある {int(answer.effects.judged)} セッション)</span>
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
      <select bind:value={phase} data-testid="what-phase">
        <option value="">すべて({int(sessions.length)})</option>
        {#each PHASES as p (p)}
          {#if counts.byPhase[p] > 0}<option value={p}>主な工程が{PHASE_LABEL[p]}({int(counts.byPhase[p])})</option>{/if}
        {/each}
      </select>
    </label>
  </div>
  <!-- 差が相関であることは畳まずに見せる(群の差を設定の効果と読まないように) -->
  <p class="caution" data-testid="what-caution">差は相関で、条件(期間・作業の中身・人)の違いが原因とは限りません。期間や工程をそろえて差の幅を見るには<a href="#compare">比べる<Icon name="arrow-right" class="trail" /></a></p>

  {#if !table}
    <p class="note" data-testid="what-empty">{wikiNote}</p>
  {:else if table.empty}
    <p class="note" data-testid="what-empty">{table.empty}(この絞り込み{phase ? `・主な工程が${PHASE_LABEL[phase]}` : ''}の {int(pool.length)} セッション)。</p>
  {:else}
    <div class="table-scroll">
      <table class="ledger" data-testid="what-table" aria-label="{SETTING_AXIS_LABEL[axis]}の群ごとの値">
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
            {#if retention}<th scope="col" class="num" title="AI の変更の残存(残っている ÷ 照合できたまとまり。記録)">残存(記録)</th>{/if}
          </tr>
        </thead>
        <tbody>
          {#each table.rows as r (r.key)}
            {@const st = r.stats}
            {@const preset = r.compare}
            <tr class:pair-end={r.side === 'unused' && axis !== 'wiki'} data-group={r.key}>
              <th scope="row" class="grp">
                {#if r.name}<span class="nm" class:dim={r.side === 'unused'} translate="no">{r.name}</span>{/if}
                <span class:side={!!r.name}>{r.label}</span>
                {#if preset && r.side !== 'unused'}<a class="cmp" href="#compare" onclick={() => openCompare(preset)} data-testid="what-compare">比べる<Icon name="arrow-right" class="trail" /></a>{/if}
              </th>
              <td class="num">{int(st.sessions)}</td>
              <td class="num">{rateText(st.noRework.rate)}<span class="part"><span class="sr-only">、</span>{int(st.noRework.clean)} / {int(st.noRework.scored)}</span></td>
              <td class="num" data-testid="what-diff">{#if r.diff}{pt(r.diff.d)} ポイント{#if r.diff.ci}<span class="part"><span class="sr-only">、</span>幅 {pt(r.diff.ci[0])}〜{pt(r.diff.ci[1])}</span>{#if r.diff.ci[0] < 0 && r.diff.ci[1] > 0}<span class="part">0 をまたぐ</span>{/if}{/if}{:else if r.diff === null}—<span class="part">件数不足</span>{/if}</td>
              <td class="num">{st.active.mean == null ? '—' : duration(st.active.mean)}<span class="part"><span class="sr-only">、</span>記録 {int(st.active.n)}</span></td>
              <td class="num">{usdText(st.cost.mean)}<span class="part"><span class="sr-only">、</span>記録 {int(st.cost.n)}{st.cost.premiumOnly ? `・premium だけ ${int(st.cost.premiumOnly)}` : ''}</span></td>
              <td class="num">{ratioText(st.ratio.ratio)}<span class="part"><span class="sr-only">、</span>{#if st.range}{ratioRangeText(st.range)}{:else}推定と実働 {int(st.ratioSessions)} 件{/if}</span></td>
              {#if verdicts}<td class="num">{rateText(st.adopt.rate)}<span class="part"><span class="sr-only">、</span>判定できた作業 {int(st.adopt.workDecided)}</span></td>{/if}
              {#if retention}<td class="num">{rateText(st.retention.rate)}<span class="part"><span class="sr-only">、</span>照合 {int(st.retention.measured)} / {int(st.retention.withAi)}{st.retention.why === 'mixed' ? '・版が混在' : ''}</span></td>{/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="note" data-testid="what-scope">
      {int(pool.length)} セッション{phase ? `(主な工程が${PHASE_LABEL[phase]})` : ''}で数えています。{#if table.omitted > 0}使ったセッションが {int(min)} 件以上ある名前は、ほかに {int(table.omitted)} つあります(表は上位 {int(SETTING_NAMES_MAX)} つ)。{/if}{#if retention}残存は、残っている(そのまま + 直されて)÷ 照合できたまとまりで、残っているかの記録です(良し悪しではありません)。{/if}
    </p>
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
</style>
