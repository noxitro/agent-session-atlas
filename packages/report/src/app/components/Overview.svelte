<script lang="ts">
  import Icon from './Icon.svelte';
  import { partialMonthText, type Aggregate, type Bucket } from '../../lib/aggregate.ts';
  import { activeTotal, date, dec, duration, int, percent } from '../../lib/format.ts';
  import { wikiStateNote, type WikiState } from '../../lib/wiki.ts';
  import Explain from './Explain.svelte';
  import MonthBars from './MonthBars.svelte';

  let {
    agg,
    warnings,
    filtered,
    includeEmpty,
    emptyCount,
    emptyInFilter,
    part = 'cover',
    wiki = 'counted',
    periodEnd = null,
  }: {
    agg: Aggregate;
    warnings: { unknownEventTypes: number; badLines: number; notes: string[] };
    filtered: boolean;
    /** 空のセッションを含めているか */
    includeEmpty: boolean;
    /** 全データ中の空のセッション数 */
    emptyCount: number;
    /** 今の絞り込み(空を含めるかを除く)に当てはまる空のセッション数 */
    emptyInFilter: number;
    /** 規模と推移(指標の 4 枚。概況の 4 つの問い(効いているか・どこで効くか・何が効くか・信じてよいか)の次に置く)か、集計明細(残りの 12 欄と入力トークン記録の内訳。工程と詰まりの後に置く)か */
    part?: 'cover' | 'detail';
    /** llm-wiki の参照を数えた集計か(数えていなければ、wiki の欄を出さずに理由を出す) */
    wiki?: WikiState;
    /** 記録期間の最後(全セッションのうち、いちばん後に始まったものの開始日時)。月ごとの値の最後の月が途中までかを決める */
    periodEnd?: string | null;
  } = $props();
  const wikiNote = $derived(wikiStateNote(wiki));

  const o = $derived(agg.overall);
  const c = $derived(agg.coverage);
  // ツール全体の結果(失敗率の分母は結果の記録がある回数)
  const toolResults = $derived(
    agg.usage.tools.reduce((a, t) => ({ completed: a.completed + t.completed, failure: a.failure + t.failure, denied: a.denied + t.denied }), { completed: 0, failure: 0, denied: 0 }),
  );
  const failureText = $derived(toolResults.completed ? percent(toolResults.failure + toolResults.denied, toolResults.completed) : '—');
  // 指標のカードの月ごとの棒(日時不明の月は並べない)
  const months = $derived(agg.byMonth.filter((b) => b.key !== '(unknown)'));
  /** 月別の値の表(カードの棒と同じ月。直近 MONTHS_SHOWN か月まで) */
  const MONTHS_SHOWN = 12;
  const tableMonths = $derived(months.slice(-MONTHS_SHOWN));
  /** 最後の月が途中までなら、その印(「11 月は 23 日まで」)。棒の月の範囲の横と、月別の表の最後の行に出す */
  const partial = $derived(partialMonthText(months[months.length - 1]?.key, periodEnd));
  const series = (get: (b: Bucket) => number, missing?: (b: Bucket) => boolean): { key: string; value: number; missing?: boolean }[] =>
    months.map((b) => ({ key: b.key, value: get(b), missing: missing?.(b) }));
  const segments = $derived([
    { key: 'detailed', label: 'リクエスト単位の明細あり', note: 'session-store.db / usage_record', n: c.detailed, color: 'var(--s1)' },
    { key: 'shutdown', label: '終了時の累計のみ', note: 'session.shutdown の modelMetrics', n: c.shutdown, color: 'var(--s2)' },
    { key: 'output', label: '出力のみ(入力は推計不可)', note: 'assistant.message の outputTokens', n: c.outputOnly, color: 'var(--s3)' },
    {
      key: 'none',
      label: '記録なし(欠測)',
      note: 'DB・usage_record・終了時の累計・outputTokens のいずれも無い。2026-09 以降は assistant.message に outputTokens が無いため、出力トークンも分からない',
      n: c.none,
      color: 'var(--missing)',
    },
    ...(c.empty > 0 ? [{ key: 'empty', label: '空のセッション', note: '依頼・ツール・応答が無い(開いただけ)', n: c.empty, color: 'var(--rule-strong)' }] : []),
  ]);
  const totalN = $derived(o.sessions);
  let hover = $state<string | null>(null);
</script>

{#if part === 'cover'}
<section class="section" id="overview" aria-labelledby="overview-h">
  <div class="section-head explained">
    <h2 id="overview-h">規模と推移</h2>
    <a class="head-link" href="#monthly">月別推移<Icon name="arrow-right" class="trail" /></a>
    <p class="scope" data-testid="overview-scope"><span class="nw">{filtered ? '絞り込み後の値' : '全セッションの値'}</span><span class="sep" aria-hidden="true">・</span><span class="nw">期間(開始日){o.firstAt ? ` ${date(o.firstAt)} 〜 ${date(o.lastAt)}` : ' —'}</span>{#if !includeEmpty && emptyCount > 0}<span class="sep" aria-hidden="true">・</span><span data-testid="empty-excluded">{#if filtered}この条件の空のセッション {int(emptyInFilter)} 件を除外(全体では {int(emptyCount)} 件){:else}空のセッション {int(emptyCount)} 件を除外{/if}</span>{/if}</p>
    <Explain of="規模と推移" testid="overview-explain">
      <!-- 空のセッションの説明は範囲の 1 行から畳む(1 行に収め、最初の 1 画面に指標の 4 枚を残す) -->
      {#if !includeEmpty && emptyCount > 0}<p data-testid="empty-excluded-why">除外した空のセッションは、依頼・ツール呼び出し・応答がどれも無いものです。絞り込みの「その他の条件」の「空のセッションを含める」で含められます。</p>{/if}
      <p>セッション・実働時間・AI 使用量(AIU)・摩擦の 4 つです。各カードの小さな棒は、月ごとの値(直近 12 か月まで。最後の月だけ色を変えています)です。トークンやツールなどの明細は「集計明細」にあります。</p>
      {#if o.autopilotContinuations > 0}<p data-testid="autopilot-note">依頼の回数には、autopilot が自分で続けた {int(o.autopilotContinuations)} 回は含めません。</p>{/if}
      <p>AI 使用量(AIU)は記録が残っているセッションだけの合計です。摩擦は、ツールの失敗・拒否・エラー(session.error)・compaction・中断・権限確認・ask_user・サブエージェントの失敗の合計で、良し悪しの評価ではありません。</p>
    </Explain>
  </div>

  <div class="metrics" data-testid="metrics">
    <div class="metric" data-testid="metric-sessions">
      <span class="k">セッション</span>
      <span class="v">{int(o.sessions)}</span>
      <span class="n">依頼 {int(o.turns)} 回{#if includeEmpty}・うち空 {int(o.emptySessions)}{/if}</span>
      <MonthBars months={series((b) => b.sessions)} what="セッション数" fmt={(v) => int(v)} {partial} />
    </div>
    <div class="metric" data-testid="metric-active">
      <span class="k">実働時間</span>
      <span class="v">{activeTotal(o.activeMs)}</span>
      <!-- 主役の枠の AI の実働(判定済みのセッションだけ)と母集団が違うので、表示中の全セッションの合計であることを書く -->
      <span class="n" data-testid="metric-active-scope">表示中 {int(o.sessions)} 件の合計・中央値 {duration(o.activeMedianMs, '—')}</span>
      <MonthBars months={series((b) => b.activeMs)} what="実働時間" fmt={(v) => activeTotal(v)} {partial} />
    </div>
    <div class="metric" data-testid="metric-aiu">
      <span class="k">AI 使用量(AIU)</span>
      {#if o.sessionsWithNanoAiu > 0}<span class="v">{dec(o.tokens.nanoAiu / 1e9)}</span>{:else}<span class="v missing">記録なし</span>{/if}
      <span class="n">記録あり {int(o.sessionsWithNanoAiu)} / {int(o.sessions)} セッション({percent(o.sessionsWithNanoAiu, o.sessions)})</span>
      <MonthBars months={series((b) => b.tokens.nanoAiu / 1e9, (b) => b.sessions > 0 && b.sessionsWithNanoAiu === 0)} what="AI 使用量(AIU)" fmt={(v) => dec(Math.round(v * 100) / 100)} {partial} />
    </div>
    <div class="metric" data-testid="metric-friction">
      <span class="k">摩擦</span>
      <span class="v">{int(o.friction)}</span>
      <span class="n">ツールの失敗率 {failureText}(失敗 {int(toolResults.failure)}・拒否 {int(toolResults.denied)})<a class="inline-link" href="#exec">内訳<Icon name="arrow-right" class="trail" /></a></span>
      <MonthBars months={series((b) => b.friction)} what="摩擦" fmt={(v) => int(v)} {partial} />
    </div>
  </div>
  {#if tableMonths.length > 0}
    <!-- 月ごとの値は棒の title(ホバー)だけでは読めないので、同じ値を表でも出す -->
    <details class="tableview" data-testid="metrics-months">
      <summary class="disc"><Icon name="chevron" />月別の値を表で見る</summary>
      <div class="table-scroll">
        <table class="ledger">
          <caption class="sr-only">月別の値(直近 {MONTHS_SHOWN} か月まで)</caption>
          <thead>
            <tr>
              <th scope="col">月</th>
              <th scope="col" class="num">セッション</th>
              <th scope="col" class="num">実働時間</th>
              <th scope="col" class="num">AI 使用量(AIU)</th>
              <th scope="col" class="num">摩擦</th>
            </tr>
          </thead>
          <tbody>
            {#each tableMonths as b, i (b.key)}
              <tr>
                <th scope="row" class="num-key">{b.key}{#if partial && i === tableMonths.length - 1}<span class="month-partial" data-testid="months-table-partial">({partial})</span>{/if}</th>
                <td class="num">{int(b.sessions)}</td>
                <td class="num">{activeTotal(b.activeMs)}</td>
                <td class="num">{#if b.sessions > 0 && b.sessionsWithNanoAiu === 0}<span class="missing-value">記録なし</span>{:else}{dec(Math.round((b.tokens.nanoAiu / 1e9) * 100) / 100)}{/if}</td>
                <td class="num">{int(b.friction)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    </details>
  {/if}
</section>
{:else}
<section class="section" id="detail" aria-labelledby="detail-h">
  <div class="section-head explained">
    <h2 id="detail-h">集計明細</h2>
    <p>{filtered ? '絞り込み後の値' : '全セッションの値'}。トークン・ツールなどの明細です。</p>
    <Explain of="集計明細" testid="detail-explain">
      <p>入力トークン・AI 使用量(AIU)・premium request・変更行数は、記録のあるセッションだけの合計です(各欄の「記録あり a / b」が、記録のあるセッション / 表示中のセッション)。API リクエストは、終了時の累計とリクエスト単位の明細の合計です。</p>
      <p>入力トークン記録の内訳: ログの形式が新しいほど細かく記録されています。記録の無いセッションの入力トークンは推計していません。それぞれの記録の出どころは次のとおりです。</p>
      <ul class="src-list">
        {#each segments as s (s.key)}<li><b>{s.label}</b>: {s.note}</li>{/each}
      </ul>
    </Explain>
  </div>
  {#if wikiNote}<p class="wiki-off" data-testid="detail-wiki-off">{wikiNote}</p>{/if}

  <div class="fields" style="--cols:4">
    <div class="field">
      <span class="k">入力トークン</span><span class="v">{int(o.tokens.input)}</span>
      <span class="n">記録あり {int(o.sessionsWithInput)} / {int(o.sessions)} セッション({percent(o.sessionsWithInput, o.sessions)})</span>
    </div>
    <div class="field">
      <span class="k">出力トークン</span><span class="v">{int(o.tokens.output)}</span>
      <span class="n">{#if c.none > 0}記録なし(欠測){int(c.none)} セッションは含まない{:else}記録のあるセッションの合計{/if}</span>
    </div>
    <div class="field">
      <span class="k">うち推論トークン</span><span class="v">{int(o.tokens.reasoning)}</span>
      <span class="n">出力トークンに対して {percent(o.tokens.reasoning, o.tokens.output)}</span>
    </div>
    <div class="field">
      <span class="k">キャッシュ読取トークン</span><span class="v">{int(o.tokens.cacheRead)}</span>
      <span class="n">入力に対して {percent(o.tokens.cacheRead, o.tokens.input)}</span>
    </div>

    <div class="field">
      <span class="k">AI 使用量(AIU)</span>
      {#if o.sessionsWithNanoAiu > 0}<span class="v">{dec(o.tokens.nanoAiu / 1e9)}</span>{:else}<span class="v missing">記録なし</span>{/if}
      <span class="n">記録あり {int(o.sessionsWithNanoAiu)} / {int(o.sessions)} セッション({percent(o.sessionsWithNanoAiu, o.sessions)})</span>
    </div>
    <div class="field">
      <span class="k">premium request</span>
      {#if o.sessionsWithPremium > 0}<span class="v">{dec(o.tokens.premiumRequests)}</span>{:else}<span class="v missing">記録なし</span>{/if}
      <span class="n">記録あり {int(o.sessionsWithPremium)} / {int(o.sessions)} セッション({percent(o.sessionsWithPremium, o.sessions)})</span>
    </div>
    <div class="field">
      <span class="k">API リクエスト</span><span class="v">{int(o.tokens.requests)}</span>
      <span class="n">明細あり {int(c.detailed)} セッション</span>
    </div>
    <div class="field">
      <span class="k">ツール呼び出し</span><span class="v">{int(o.tools)}</span>
      <span class="n">失敗率 {toolResults.completed ? percent(toolResults.failure + toolResults.denied, toolResults.completed) : '—'}(失敗 {int(toolResults.failure)}・拒否 {int(toolResults.denied)}){#if o.toolsInternal > 0}・内部ツール(report_intent){int(o.toolsInternal)} 回は除外{/if}</span>
    </div>

    <div class="field" data-testid="lines-field">
      <span class="k">変更行数</span>
      {#if o.sessionsWithLines > 0}<span class="v">+{int(o.linesAdded)} / −{int(o.linesRemoved)}</span>{:else}<span class="v missing">記録なし</span>{/if}
      <span class="n">追加 / 削除。記録あり {int(o.sessionsWithLines)} / {int(o.sessions)} セッション</span>
    </div>
    <div class="field">
      <span class="k">skill / agent / hook</span><span class="v">{int(o.skills)} / {int(o.agents)} / {int(o.hooks)}</span>
      <span class="n">呼び出し回数。agent の失敗 {int(o.agentFailures)}</span>
    </div>
    {#if wikiNote}
      <!-- wiki の参照を数えていない集計: 0 を並べず、指示ファイルだけにする(理由は見出しの下) -->
      <div class="field" data-testid="instructions-field">
        <span class="k">指示ファイル</span><span class="v">{int(o.sessionsWithInstructions)}</span>
        <span class="n">注入されたセッション数</span>
      </div>
    {:else}
      <div class="field" data-testid="instructions-wiki-field">
        <span class="k">指示ファイル / llm-wiki</span><span class="v">{int(o.sessionsWithInstructions)} / {int(o.sessionsWithWiki)}</span>
        <span class="n">注入された / 参照したセッション数</span>
      </div>
    {/if}
    <div class="field">
      <span class="k">摩擦</span><span class="v">{int(o.friction)}</span>
      <span class="n">ツールの失敗・拒否 {int(o.frictionDetail.toolFailures)}・エラー(session.error){int(o.frictionDetail.errors)}・compaction {int(o.frictionDetail.compactions)}・中断 {int(o.frictionDetail.aborts)}・権限確認 {int(o.frictionDetail.permissionRequests)}・ask_user {int(o.frictionDetail.askUser)}・サブエージェントの失敗 {int(o.frictionDetail.subagentFailures)}(<a href="#exec">詳細は実行の性質</a>)</span>
    </div>
  </div>

  <div class="coverage">
    <div class="cov-head">
      <h3 id="cov-h">入力トークン記録の内訳</h3>
    </div>
    {#if totalN > 0}
      <div class="stack" role="img" aria-labelledby="cov-h" aria-describedby="cov-legend">
        {#each segments as s (s.key)}
          {#if s.n > 0}
            <span
              class="piece"
              class:dim={hover && hover !== s.key}
              class:hatch={s.key === 'none'}
              style="flex-grow:{s.n};background-color:{s.color}"
              title="{s.label}: {int(s.n)} セッション({percent(s.n, totalN)})"
            ></span>
          {/if}
        {/each}
      </div>
    {/if}
    <ul class="legend" id="cov-legend">
      {#each segments as s (s.key)}
        <li onpointerenter={() => (hover = s.key)} onpointerleave={() => (hover = null)}>
          <span class="sw" class:hatch={s.key === 'none'} style="background-color:{s.color}" aria-hidden="true"></span>
          <span class="lab">{s.label}</span>
          <strong>{int(s.n)}</strong>
          <span class="muted">({percent(s.n, totalN)})</span>
        </li>
      {/each}
    </ul>
    <ul class="missing-legend" id="missing-legend" aria-label="欠測の語の使い分け">
      <li><b>記録なし</b><span>ログにその項目の記録が無い</span></li>
      <li><b>推計不可</b><span>出力トークンだけ記録があり、入力は求められない</span></li>
      <li><b>未判定</b><span>LLM による工数判定をまだ実行していない</span></li>
      <li><b>不明</b><span>記録はあるが分類できない(クライアント・モデルなど)</span></li>
      <li><b>—</b><span>該当なし(0 件、または求める元の値が無い)</span></li>
    </ul>
  </div>

  {#if warnings.unknownEventTypes > 0}
    <p class="note">ログに未知のイベント種別が {int(warnings.unknownEventTypes)} 件ありました(集計からは除外し、件数だけ数えています)。</p>
  {/if}
  {#each warnings.notes as n (n)}
    <p class="note">集計の注意: {n}</p>
  {/each}
</section>
{/if}

<style>
  .wiki-off {
    margin: 0 0 8px;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .missing {
    color: var(--ink-3);
  }
  .field > .n a {
    color: inherit;
    text-decoration-color: var(--rule-strong);
  }
  .field > .n a:hover {
    color: var(--accent);
  }
  /* 規模と推移: 見出しの右の「月別推移 →」と、見出しの下の範囲の 1 行 */
  .head-link {
    display: inline-flex;
    align-items: center;
    min-height: 28px;
    font-size: 0.8125rem;
    white-space: nowrap;
  }
  .scope .nw {
    white-space: nowrap;
  }
  .scope .sep {
    margin: 0 0.3em;
    color: var(--ink-3);
  }
  /* 指標の 4 枚: 角の丸い面を 16px の間で並べる(900px 以下 2 列、480px 以下 1 列) */
  .metrics {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--gap-grid);
  }
  @media (max-width: 900px) {
    .metrics {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 480px) {
    .metrics {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .metric {
    min-width: 0;
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: 14px 18px 12px;
    display: flex;
    flex-direction: column;
  }
  .metric > .k {
    font-size: var(--fs-note);
    color: var(--ink-2);
  }
  /* 指標の値(主役の次の段)。等幅数字にしない */
  .metric > .v {
    margin-top: 2px;
    font-size: var(--fs-metric);
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.01em;
    overflow-wrap: anywhere;
  }
  .metric > .n {
    margin-top: 4px;
    font-size: var(--fs-note);
    color: var(--ink-3);
  }
  .num-key {
    font-weight: normal;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .month-partial {
    margin-left: 0.4em;
    font-size: var(--fs-note);
    color: var(--ink-3);
  }
  .inline-link {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    margin-left: 8px;
    white-space: nowrap;
  }
  /* 月ごとの棒をカードの下端にそろえる(補足の行の数がカードごとに違っても棒の高さがそろう) */
  .metric > :global(.months) {
    margin-top: auto;
    padding-top: 8px;
  }
  /* 範囲の 1 行は幅いっぱいまで使う(既定の 90ch で折り返すと 2 行になりやすい) */
  .scope {
    max-width: none;
  }
  /* 入力トークン記録の内訳は、指標の格子の下に間を空けた別の面 */
  .coverage {
    margin-top: var(--gap-grid);
    background: var(--surface);
    border: 1px solid var(--rule);
    border-radius: var(--r-card);
    padding: var(--pad-card);
  }
  .cov-head {
    display: flex;
    gap: 4px 16px;
    align-items: baseline;
    flex-wrap: wrap;
  }
  .stack {
    display: flex;
    gap: 2px;
    height: 18px;
    margin-top: 12px;
    background: var(--surface);
    border-radius: var(--r-bar);
    overflow: clip;
  }
  .piece {
    display: block;
    min-width: 3px;
    flex-basis: 0;
    transition: opacity var(--dur-fast) var(--ease-out);
  }
  .piece.dim {
    opacity: 0.35;
  }
  /* 欠測は色だけでなく斜線でも区別する */
  .hatch {
    background-image: repeating-linear-gradient(135deg, transparent 0 3px, var(--surface) 3px 4px);
  }
  .legend {
    list-style: none;
    margin: 10px 0 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
    gap: 6px 20px;
    font-size: 0.8125rem;
  }
  /* 行の高さは一番長い凡例に揃うので、中身は上に詰める(詰めないと色の印が行の中ほどに下がる) */
  .legend li {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    align-items: baseline;
    gap: 0 6px;
  }
  .sw {
    width: 10px;
    height: 10px;
    flex: none;
    align-self: center;
  }
  /* 「読み方」の中の、入力トークンの記録の出どころの一覧 */
  .src-list {
    margin: 4px 0 0;
    padding-left: 1.2em;
  }
</style>
