<script lang="ts">
  import Icon from './Icon.svelte';
  import { categoryLabel } from '../../lib/judgment-labels.ts';
  import { NO_JUDGMENT, NO_TASK, UNKNOWN, type FilterState, type Option } from '../../lib/filter.ts';
  import { int, modelLabel, truncate } from '../../lib/format.ts';
  import { judgeHint } from '../../lib/hints.ts';

  let {
    filter,
    options,
    judged,
    emptyCount,
    memoCount,
    wikiCount = 0,
    wikiCounted = false,
    lastDay,
    onchange,
    editable = false,
    tasks = null,
  }: {
    filter: FilterState;
    options: { project: Option[]; person: Option[]; client: Option[]; model: Option[]; branch: Option[]; taskCategory: Option[] };
    judged: boolean;
    /** 空のセッション(依頼 0・ツール 0・応答 0)の件数 */
    emptyCount: number;
    /** メモのあるセッションの件数(0 件なら絞り込みを出さない) */
    memoCount: number;
    /** llm-wiki を参照したセッションの件数 */
    wikiCount?: number;
    /** llm-wiki を数えている(vault がある)。数えていなければ絞り込みを出さない */
    wikiCounted?: boolean;
    /** 最終記録日(YYYY-MM-DD、ローカル)。期間の簡易指定の基準 */
    lastDay: string | null;
    onchange: (patch: Partial<FilterState>) => void;
    /** serve から開き、判定のボタンがある(案内の文を分ける) */
    editable?: boolean;
    /** 管理ツールのタスクの選択肢(タスクの記録が無ければ null で、選ぶ欄を出さない)。none はどのタスクにも紐づいていないセッションの数 */
    tasks?: { options: Option[]; none: number } | null;
  } = $props();
  /** 選択肢に無いタスクで絞っているとき(共有された URL など)も、外せるように選んだものを出す */
  /** タスクの選択肢の文字: 「名前 · ID(件数)」。長い名前は縮める(全文は title。狭い幅でも件数まで見えるように) */
  const taskOption = (o: Option): string => `${o.label === o.value ? '' : `${truncate(o.label, 24)} · `}${o.value}(${int(o.count)})`;
  const taskMissing = $derived(!!filter.task && filter.task !== NO_TASK && !tasks?.options.some((o) => o.value === filter.task));

  const label = (v: string): string => (v === UNKNOWN ? '不明' : v === NO_JUDGMENT ? '未判定' : categoryLabel(v));
  /** ツールの絞り込みの表示名(mcp:<サーバー> は「MCP <サーバー>」) */
  const toolLabel = (t: string): string => (t.startsWith('mcp:') ? `MCP ${t.slice(4)}` : t);

  function shift(day: string, days: number): string {
    const [y, m, d] = day.split('-').map(Number);
    const dt = new Date(y, m - 1, d - days);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }
  const presets = [30, 90];
  const activePreset = $derived(
    lastDay && filter.to === '' ? presets.find((n) => filter.from === shift(lastDay, n - 1)) ?? null : null,
  );

  // 使う頻度の低い条件(ブランチ・入力トークン記録・タスク分類・空のセッション)は 2 行目に畳む。
  // どれかが効いているときは畳めない(効いている条件を隠さない)
  const moreActive = $derived(filter.branch !== '' || filter.coverage !== '' || filter.taskCategory !== '' || filter.empty === '1' || filter.memo === '1' || filter.wiki === '1');
  let moreOpen = $state(false);
  const showMore = $derived(moreOpen || moreActive);
  const moreCount = $derived([filter.branch !== '', filter.coverage !== '', filter.taskCategory !== '', filter.empty === '1', filter.memo === '1', filter.wiki === '1'].filter(Boolean).length);

</script>

  {#snippet select(key: 'project' | 'person' | 'client' | 'model' | 'branch', title: string, opts: Option[], show: (v: string) => string = label)}
    <label class="sel">
      <span class="k">{title}</span>
      <select value={filter[key]} onchange={(e) => onchange({ [key]: e.currentTarget.value })}>
        <option value="">すべて({opts.length})</option>
        {#each opts as o (o.value)}
          <option value={o.value}>{show(o.label)}({int(o.count)})</option>
        {/each}
      </select>
    </label>
  {/snippet}

<!-- 絞り込み行は通常の流れに置く(固定するのは目次と「表示中の件数」の帯だけ。件数と解除はそちらにある) -->
<div class="filterbar" role="search" aria-label="セッションの絞り込み">
  <div class="wrap row">
    <fieldset class="period">
      <legend>期間</legend>
      <div class="period-inputs">
        <label><span class="sr-only">開始日</span><input type="date" value={filter.from} max={filter.to || undefined} onchange={(e) => onchange({ from: e.currentTarget.value })} /></label>
        <span aria-hidden="true">〜</span>
        <label><span class="sr-only">終了日</span><input type="date" value={filter.to} min={filter.from || undefined} onchange={(e) => onchange({ to: e.currentTarget.value })} /></label>
        {#if lastDay}
          <span class="presets" role="group" aria-label="期間の簡易指定">
            {#each presets as n (n)}
              <button
                type="button"
                class="chip"
                aria-pressed={activePreset === n}
                title="最終記録日({lastDay})から遡って {n} 日"
                onclick={() => (activePreset === n ? onchange({ from: '', to: '' }) : onchange({ from: shift(lastDay, n - 1), to: '' }))}>直近 {n} 日</button
              >
            {/each}
          </span>
        {/if}
      </div>
    </fieldset>


    <!-- 人は、送り先(<人>/<プロジェクト>)をまとめて集計したレポートだけ。効いている条件は、選択肢が無くても外せるように出す -->
    {#if options.person.length > 0 || filter.person !== ''}{@render select('person', '人', options.person)}{/if}
    {@render select('project', 'プロジェクト', options.project)}
    {@render select('client', 'クライアント', options.client)}
    {@render select('model', 'モデル', options.model, modelLabel)}
    {#if tasks || filter.task !== ''}
      <label class="sel task">
        <span class="k">タスク</span>
        <select value={filter.task} data-testid="task-filter" onchange={(e) => onchange({ task: e.currentTarget.value })}>
          <option value="">すべて</option>
          <option value={NO_TASK}>タスクなし({int(tasks?.none ?? 0)})</option>
          {#if taskMissing}<option value={filter.task}>{filter.task}(0)</option>{/if}
          {#each tasks?.options ?? [] as o (o.value)}
            <option value={o.value} title={o.label === o.value ? o.value : `${o.label} · ${o.value}`}>{taskOption(o)}</option>
          {/each}
        </select>
      </label>
    {/if}


    {#if filter.tool}
      <div class="sel">
        <span class="k">ツール</span>
        <button
          type="button"
          class="chip on"
          data-testid="tool-filter"
          aria-label="ツール {toolLabel(filter.tool)} の絞り込みを外す"
          onclick={() => onchange({ tool: '' })}>{toolLabel(filter.tool)} を使った<Icon name="close" /></button
        >
      </div>
    {/if}

    <!-- 効いている条件があるときは閉じられない。disabled にすると焦点が当たらず理由を読めないので、aria-disabled にして理由を見える文で添える -->
    <div class="more-wrap">
      <button
        type="button"
        class="chip more-toggle"
        aria-expanded={showMore}
        aria-controls="filter-more"
        aria-disabled={moreActive ? 'true' : undefined}
        aria-describedby={moreActive ? 'filter-more-why' : undefined}
        onclick={() => {
          if (!moreActive) moreOpen = !moreOpen;
        }}
      >
        {showMore ? 'その他の条件を閉じる' : 'その他の条件'}{#if moreCount > 0}<span class="badge" aria-hidden="true">{moreCount}</span><span class="sr-only">({moreCount} 件が有効)</span>{/if}
      </button>
      {#if moreActive}<span class="why more-why" id="filter-more-why" data-testid="filter-more-why">効いている条件があるので閉じられません(解除で外せます)</span>{/if}
    </div>
  </div>

  <div class="wrap row more" id="filter-more" hidden={!showMore}>
    {@render select('branch', 'ブランチ', options.branch)}

    <label class="sel">
      <span class="k">入力トークン記録</span>
      <select value={filter.coverage} onchange={(e) => onchange({ coverage: e.currentTarget.value as FilterState['coverage'] })}>
        <option value="">すべて</option>
        <option value="input">あり</option>
        <option value="output-only">出力のみ(入力は推計不可)</option>
        <option value="none">記録なし</option>
      </select>
    </label>

    <label class="sel">
      <span class="k">タスク分類</span>
      <select value={filter.taskCategory} disabled={!judged} aria-describedby={judged ? undefined : 'task-category-why'} onchange={(e) => onchange({ taskCategory: e.currentTarget.value })}>
        <option value="">{judged ? 'すべて' : '未判定'}</option>
        {#if judged}
          {#each options.taskCategory as o (o.value)}
            <option value={o.value}>{label(o.label)}({int(o.count)})</option>
          {/each}
        {/if}
      </select>
      {#if !judged}<span class="why" id="task-category-why">工数の判定をまだ実行していないため選べません。{judgeHint('工数', { editable })}</span>{/if}
    </label>

    <label class="check">
      <input type="checkbox" checked={filter.empty === '1'} onchange={(e) => onchange({ empty: e.currentTarget.checked ? '1' : '' })} />
      <span>空のセッションを含める({int(emptyCount)})<span class="why">依頼・ツール呼び出し・応答がどれも無い、開いただけのセッション</span></span>
    </label>

    {#if memoCount > 0 || filter.memo === '1'}
      <label class="check">
        <input type="checkbox" data-testid="memo-filter" checked={filter.memo === '1'} onchange={(e) => onchange({ memo: e.currentTarget.checked ? '1' : '' })} />
        <span>メモのあるセッションだけ({int(memoCount)})</span>
      </label>
    {/if}

    {#if (wikiCounted && wikiCount > 0) || filter.wiki === '1'}
      <label class="check">
        <input type="checkbox" data-testid="wiki-filter" checked={filter.wiki === '1'} onchange={(e) => onchange({ wiki: e.currentTarget.checked ? '1' : '' })} />
        <span>wiki を参照したセッションだけ({int(wikiCount)})<span class="why">llm-wiki の索引・ページ・wiki の skill などを 1 回以上使ったセッション(書き込みだけのものは入れない)</span></span>
      </label>
    {/if}
  </div>
</div>

<style>
  /* 絞り込みの行は本文の地の上に置く(面にしない。下のタブの線が本文との区切り) */
  .filterbar {
    padding-top: 12px;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 8px 12px;
  }
  .row.more {
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px dashed var(--rule-strong);
    align-items: flex-start;
  }
  .row.more[hidden] {
    display: none;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    min-width: 0;
  }
  /* 行の高さは単位なし(文字を大きくしたときに項目名と欄が重ならないように) */
  legend,
  .k {
    display: block;
    font-size: 0.75rem;
    line-height: 1.5;
    color: var(--ink-2);
    padding: 0;
    margin-bottom: 4px;
  }
  .period-inputs {
    display: flex;
    gap: 6px;
    align-items: center;
    flex-wrap: wrap;
  }
  .sel {
    display: block;
    min-width: 0;
  }
  input[type='date'],
  select {
    font: inherit;
    font-size: 0.8125rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--control);
    border-radius: var(--r-ctl);
    padding: 3px 8px;
    /* 高さは最小だけ決める(固定すると、文字を大きくしたときに字の下が欠ける) */
    min-height: 32px;
    max-width: 13em;
  }
  /* タスクの名前は長いことがあるので少し広く取る(狭い画面では下の規則でほかと同じ幅) */
  .task select {
    max-width: 20em;
  }
  input[type='date'] {
    max-width: 10em;
  }
  select:hover,
  input[type='date']:hover {
    border-color: var(--accent);
  }
  select:disabled {
    color: var(--ink-3);
    border-color: var(--rule);
    cursor: not-allowed;
  }
  .chip {
    font: inherit;
    font-size: 0.75rem;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 12px;
    border: 1px solid var(--rule-strong);
    border-radius: var(--r-ctl);
    background: var(--surface);
    color: var(--ink-2);
    cursor: pointer;
  }
  .chip:hover {
    background: var(--surface-2);
    color: var(--ink);
  }
  /* 効いている条件の印(ツール)。押すと外れる */
  .chip.on {
    background: var(--accent-wash);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .chip:disabled,
  .chip[aria-disabled='true'] {
    cursor: default;
    color: var(--ink-3);
    border-color: var(--rule);
  }
  .chip:disabled:hover,
  .chip[aria-disabled='true']:hover {
    background: var(--surface);
  }
  .more-wrap {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
  }
  .more-why {
    max-width: 18em;
  }
  /* 条件を外すツールの札の印(閉じるの印)。字の記号の × は使わない */
  .chip.on > :global(.icon) {
    font-size: 0.875rem;
  }
  /* 直近 30 / 90 日は、切り替え(base.css の .seg)と同じ形にする */
  .presets {
    display: inline-flex;
    border: 1px solid var(--rule-strong);
    border-radius: var(--r-ctl);
    background: var(--surface);
    overflow: clip;
  }
  .presets .chip {
    min-height: 30px;
    border: 0;
    border-radius: 0;
  }
  .presets .chip + .chip {
    border-left: 1px solid var(--rule);
  }
  .presets .chip:focus-visible {
    outline-offset: -2px;
  }
  .presets .chip[aria-pressed='true'] {
    background: var(--accent-wash);
    color: var(--accent);
    font-weight: 600;
  }
  /* 「その他の条件」で効いている条件の数。数字の字があるので色だけに頼らない */
  .badge {
    display: inline-block;
    min-width: 1.6em;
    padding: 0 5px;
    border-radius: var(--r-tag);
    background: var(--accent-wash);
    color: var(--accent);
    font-weight: 600;
    font-size: 0.6875rem;
    line-height: 1.5;
    text-align: center;
  }
  .check {
    display: inline-flex;
    align-items: flex-start;
    gap: 6px;
    padding-top: 22px;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .check input {
    width: 16px;
    height: 16px;
    margin: 2px 0 0;
  }
  .why {
    display: block;
    font-size: 0.75rem;
    color: var(--ink-3);
    max-width: 32em;
  }
  @media (max-width: 720px) {
    .sel,
    select {
      flex: 1 1 40%;
      max-width: none;
      width: 100%;
    }
    .more-wrap {
      flex: 1 1 100%;
    }
    .more-toggle {
      flex: 1 1 100%;
      justify-content: center;
    }
    /* タスクは名前と ID と件数が並ぶので 1 行を使う */
    .sel.task {
      flex: 1 1 100%;
    }
  }
</style>
