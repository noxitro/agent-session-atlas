<script lang="ts">
  // タスクのタブの主役: 管理ツールのタスクごとの表。値はすべて集計のとき(Rust の tasks::view)に決めたもので、画面は出すだけ(数え直さない)。
  // 例外は推定の幅だけで、比の幅と同じ足し方(lib/task-effect.ts の taskRowRange。紐づいたセッションの推定の幅を等分で足す)。
  // 上の絞り込みは掛からない(「このタスクで絞り込む」で、そのタスクのセッションに絞り込む)。タスクの名前は詳細ページ(out/tasks/)へのリンク。
  // 2 つの時間・比・費用・採用率(LLM の判定)・残存(VCS の記録)は別々の列に並べるだけで、1 つの点数にしない
  import { dateTime, int, percent } from '../../lib/format.ts';
  import { NO_TASK, filterHref, emptyFilter } from '../../lib/filter.ts';
  import { EFFORT_RATIO_MIN_SESSIONS, SHORT_ACTIVE_CELL, SHORT_ACTIVE_TEXT, hoursRangeText, hoursText, plainRatioText, ratioText } from '../../lib/effort-ratio.ts';
  import { LOW_CONFIDENCE } from '../../lib/aggregate.ts';
  import { COST_PARTIAL_SHORT, usdText } from '../../lib/cost.ts';
  import { RETENTION_MIN_SESSIONS } from '../../lib/retention.ts';
  import { VERDICT_RATE_MIN_TURNS } from '../../lib/verdicts.ts';
  import { taskRowRange } from '../../lib/task-effect.ts';
  import { MISMATCH_LABEL, type Mismatch } from '../../shared/turns.ts';
  import { DONE_AT_SOURCE_LABEL, doneAtSourceText, doneAtText, frictionText, frictionTotal, hasReported, linkCounts, savedHoursText, taskCostScopeText, taskIncludedNote, taskKeptLines, taskKeptScopeText, taskPageHref, taskRatioWhyText, workHoursText } from '../../lib/tasks.ts';
  import type { SessionSummary, TaskRow, TasksReport } from '../../lib/types.ts';
  import SortMark from './SortMark.svelte';
  import Explain from './Explain.svelte';
  import Icon from './Icon.svelte';

  let {
    tasks,
    current,
    noneCount,
    onpick,
    allSessions = [],
    retention = false,
    pages = null,
  }: {
    tasks: TasksReport;
    /** 今のタスクの絞り込み(filter.task。無ければ '') */
    current: string;
    /** 集計対象のうち、どのタスクにも紐づいていないセッションの数 */
    noneCount: number;
    /** タスクで絞り込む('' で外す) */
    onpick: (task: string) => void;
    /** 全セッション(推定の幅を足すのに使う。絞り込みに従わない) */
    allSessions?: readonly SessionSummary[];
    /** AI の変更の残存を照合してあるか(残存の列を出す) */
    retention?: boolean;
    /** 詳細ページを書いたタスクの ID → ページの名前(埋め込みの記録で決まる。serve で紐づけを変えた後のタスクには、集計し直すまでページが無い)。null なら行の page から */
    pages?: ReadonlyMap<string, string> | null;
  } = $props();

  const s = $derived(tasks.summary);
  const done = $derived(tasks.items.filter((t) => t.done).length);
  const missing = $derived(tasks.items.filter((t) => t.missing).length);
  const wh = $derived(workHoursText(tasks.workHours));
  const doneSrc = $derived(doneAtSourceText(s.doneSources));
  const effectMin = $derived(s.effectMin ?? EFFORT_RATIO_MIN_SESSIONS);
  const verdictMin = $derived(s.verdictMin ?? VERDICT_RATE_MIN_TURNS);
  const retentionMin = $derived(s.retentionMin ?? RETENTION_MIN_SESSIONS);
  /** 古い埋め込み(効果の列が無い)では、その列を出さない */
  const withEffect = $derived(tasks.items.some((t) => t.effect != null));
  const withFriction = $derived(tasks.items.some((t) => t.friction != null));
  /**
   * 採用率と合わなかった点の列は、その値を持つ埋め込み(版 23 から)で、依頼ごとの判定のあるタスクが 1 つでもあるときだけ出す。
   * 前の版の埋め込みの verdicts には asIs・adoptRate・topMismatch が無く、出すと「そのまま 0」と偽の 0 になるため
   */
  const withVerdicts = $derived(tasks.items.some((t) => t.verdicts != null && t.verdicts.adoptRate !== undefined && t.verdicts.asIs !== undefined));
  /** 人の記録のあるタスクが 1 つでもあれば人数の列を出す(送り先から集計したとき。人の名前は出さず、数だけ) */
  const withPeople = $derived(tasks.items.some((t) => t.people != null));
  const withKept = $derived(retention && withEffect);
  /** 申告の時間の列(版 24 からの埋め込みで、どれかのタスクに申告があるときだけ。前の版の埋め込みには reported が無い) */
  const withReported = $derived(hasReported(tasks) && tasks.items.some((t) => t.reported != null));
  const ranges = $derived(new Map(tasks.items.map((t) => [t.id, t.sessions > 0 ? taskRowRange(t, tasks, allSessions) : null])));
  const pageOf = (t: TaskRow): string | null => (pages && pages.get(t.id) !== t.page ? null : taskPageHref(t));

  type Key = 'name' | 'status' | 'start' | 'work' | 'rhuman' | 'human' | 'ractual' | 'active' | 'rratio' | 'ratio' | 'cost' | 'adopt' | 'mismatch' | 'kept' | 'friction' | 'sessions' | 'people';
  const timeOf = (iso: string | null): number => {
    const t = iso ? Date.parse(iso) : NaN;
    return Number.isNaN(t) ? -Infinity : t;
  };
  const hasHuman = (t: TaskRow): boolean => t.sessions > 0 && t.judgedSessions > t.lowConfidenceSessions;
  // 値の無いもの(記録なし・下限に届かない割合)は、多い順で最後に来るように -1。名前の無いものは名前の順で最後
  const value: Record<Key, (t: TaskRow) => number | string> = {
    name: (t) => t.name || t.id,
    status: (t) => t.status,
    start: (t) => timeOf(t.start),
    work: (t) => t.workMs ?? -1,
    rhuman: (t) => t.reported?.estimateHours ?? -1,
    human: (t) => (hasHuman(t) ? t.humanHours : -1),
    ractual: (t) => t.reported?.actualHours ?? -1,
    active: (t) => (t.sessions ? t.aiActiveMs : -1),
    rratio: (t) => t.reported?.ratio ?? -1,
    ratio: (t) => t.effect?.ratio ?? -1,
    cost: (t) => t.effect?.cost.usd ?? -1,
    adopt: (t) => t.verdicts?.adoptRate ?? -1,
    mismatch: (t) => (t.verdicts?.topMismatch ? MISMATCH_LABEL[t.verdicts.topMismatch.key as Mismatch] : '￿'),
    kept: (t) => t.effect?.kept.rate ?? -1,
    friction: (t) => (t.sessions ? (frictionTotal(t) ?? -1) : -1),
    sessions: (t) => t.sessions,
    people: (t) => t.people ?? -1,
  };
  /** null は XML の順(並べ替えていない) */
  let sortKey = $state<Key | null>(null);
  let asc = $state(false);
  let showAll = $state(false);
  let expanded = $state(false);
  const LIMIT = 15;
  /** セッションの紐づいたタスクだけ(紐づいていないタスクは、押したときだけ出す。管理ツールのタスクは多いことがある) */
  const linked = $derived(tasks.items.filter((t) => t.sessions > 0));
  const unlinked = $derived(tasks.items.length - linked.length);
  const rows = $derived(showAll ? tasks.items : linked);
  const sorted = $derived.by(() => {
    if (!sortKey) return rows;
    const f = value[sortKey];
    const dir = asc ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = f(a);
      const y = f(b);
      const c = typeof x === 'string' ? x.localeCompare(y as string, 'ja') : x === y ? 0 : x - (y as number);
      return c * dir || a.id.localeCompare(b.id);
    });
  });
  const visible = $derived(expanded ? sorted : sorted.slice(0, LIMIT));
  function sortBy(k: Key): void {
    if (sortKey === k) asc = !asc;
    else {
      sortKey = k;
      asc = k === 'name' || k === 'status' || k === 'mismatch';
    }
  }
  const st = (k: Key): 'asc' | 'desc' | 'none' => (sortKey === k ? (asc ? 'asc' : 'desc') : 'none');
  const ariaSort = (k: Key): 'ascending' | 'descending' | 'none' => (sortKey === k ? (asc ? 'ascending' : 'descending') : 'none');

  /** そのタスクだけに絞った URL(新しいタブでも開ける)。クリックは親に任せてほかの条件を保つ */
  const href = (id: string): string => filterHref({ ...emptyFilter(), task: id });
  function pick(e: MouseEvent, id: string): void {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onpick(current === id ? '' : id);
  }
</script>

<section class="section" id="tasks" aria-labelledby="tasks-h" data-testid="tasks-panel">
  <div class="section-head explained">
    <h2 id="tasks-h">タスクごと</h2>
    <p>管理ツールのタスクごとの値です(集計したときの値で、上の絞り込みは掛かりません)。名前を押すと詳細ページを開きます。</p>
    <Explain of="タスクごと" testid="tasks-explain">
      <ul class="defs" data-testid="tasks-defs">
        {#if withReported}
          <li data-testid="tasks-reported-defs"><strong>申告</strong>の札の列: 作業者が管理ツールに入れた時間(記録でも LLM の推定でもありません)。「人手でやった場合(申告)」は推定人手工数、「AI を使って終えるまで(申告)」は実稼働時間です。「推定人手(申告)÷ 実稼働(申告)」と浮いた時間(その差)は、2 つの申告がそろったタスクだけに出します。LLM の推定や記録と 1 つの点数にはしません。</li>
        {/if}
        <li><strong>人手でやった場合(LLM の推定)</strong>: 紐づいたセッションの推定人手工数(LLM の推定)の合計。確信度が {Math.round(LOW_CONFIDENCE * 100)}% 以下の推定は入れません。幅は、同じセッションの推定の幅を同じ決まりで足したものです。</li>
        <li><strong>AI が動いた時間(記録)</strong>: 紐づいたセッションの実働時間(5 分を超えて記録の無い間を除いた時間)の合計。</li>
        <li><strong>推定人手(LLM)÷ AI の実働(記録)</strong>: 概況の<a href="#effect">効いているか</a>のタスク単位と同じ物差しです。比べられる完了タスクで、紐づいたセッションのすべてに実働の記録があり、推定と実働の記録の両方があるセッションが {int(effectMin)} 件以上のときだけ出します(数件の比は、その数件の推定でほぼ決まるため)。AI の実働が分・秒で書くほど短いときは、比の下に「{SHORT_ACTIVE_CELL}」と注意を添えます(倍率として読まないでください)。</li>
        <li>
          <strong>経過(稼働時間帯)</strong>: 紐づいた最初のセッションの開始から、完了を確認した時刻までのうち、稼働時間帯({wh}、この PC の時刻)に入る時間。祝日は区別しません。待ち・ほかの作業・並行したタスクの時間を含む経過なので、比には入れません(申告の実稼働時間とは別のものです)。完了を確認した時刻は、設定の <code>tasks.doneAt</code> で XML の完了日時を読めればその日時(記録)、無ければ XML で完了と分かった時刻(書き出しのファイルの更新時刻。観測)で、観測は書き出しの間隔の分だけ遅れます。{#if doneSrc}今は{doneSrc}です。{/if}
        </li>
        <li><strong>費用の目安</strong>: 紐づいたセッションの AIU を 1 AIU = $0.01 とみなした定価換算の目安で、請求額ではありません。AIU の記録の無いセッションは足さないので、記録が一部だけなら実際より少なく出ます(<a href="glossary.html#ai-cost">用語の説明</a>)。</li>
        <li data-testid="tasks-split">
          複数のタスクに紐づくセッションの実働時間・推定人手工数・費用は、タスクの数で等分して数えます(2 つなら半分ずつ。タスクの値を足すと、セッションの値を重ねずに全体の値になります)。タスクの一覧に無いタスクと、完了を確認した後に始めたセッションのタスクには数えず、残りのタスクで分けます。セッションの数は等分せず、紐づいたタスクごとに 1 つずつ数えます。{#if s.sharedSessions > 0}今は {int(s.sharedSessions)} セッションを複数のタスクに分けて数えています。{/if}<a href="glossary.html#task-split">等分とは</a>
        </li>
        {#if withVerdicts}
          <li data-testid="tasks-verdict-defs"><strong>採用率</strong>と<strong>合わなかった点</strong>: 依頼ごとの判定(LLM の推定)で、紐づいたセッションすべてを 1 つずつ数えます(等分しません)。採用率は、そのまま採用 ÷ 判定できた作業の依頼で、分母が {int(verdictMin)} 件に届かなければ「—」です。合わなかった点は、いちばん多い種類で、判定した依頼(確信度の低いものを除く)が {int(verdictMin)} 件に届かなければ「—」です。確信度が {Math.round(LOW_CONFIDENCE * 100)}% 以下の判定は入れません。</li>
        {/if}
        {#if withKept}
          <li data-testid="tasks-kept-defs"><strong>AI の変更の残存</strong>: 紐づいたセッションで AI が足した行が、後の VCS のファイルに残っているか(VCS の記録)。残っている(そのまま + 直されて)÷ 照合できたまとまりで、照合できたセッションが {int(retentionMin)} 件に届かないか、比べた版が混ざっているときは「—」です。採用や良し悪しの評価ではなく、LLM の判定とは別の数え方で、1 つの点数にしません。</li>
        {/if}
        {#if withFriction}
          <li data-testid="tasks-friction-defs"><strong>詰まり</strong>: 紐づいたセッションすべての、ツールの失敗・拒否、中断、文脈圧縮の数(等分しません)。{#if withPeople}人数は、人の記録(送り先の人のフォルダ)のあるセッションの人の数です。{/if}<span data-testid="tasks-friction-caution">タスクの中身(難しさや工程の構成)はタスクごとに違うので、列の値でタスクを比べるときは、その違いも合わせて見てください。{withPeople ? '人数の多い少ないの比較や、' : ''}人の評価には使いません。</span></li>
        {/if}
        <li>
          比べられる完了タスク: {taskIncludedNote(s)}。
          {#if tasks.origin === 'sender'}送った人がセッションごとに添えた記録から数えています。{:else if tasks.file}書き出し: <span class="nw" data-testid="tasks-file">{tasks.file}</span>(更新 {dateTime(tasks.observedAt)})。{/if}
          表は <code>out/tables/tasks.csv</code> にもあります。数え方は<a href="glossary.html#task-comparable">用語の説明</a>にあります。
        </li>
      </ul>
    </Explain>
  </div>

  {#each tasks.warnings as w, i (i)}
    <p class="task-warn" role="alert" data-testid="tasks-warning">{w}</p>
  {/each}

  {#if tasks.items.length === 0}
    <p class="note" data-testid="tasks-empty">
      {#if tasks.origin === 'sender'}送った人の記録に、紐づいたタスクはありません。{:else}タスクがありません。設定の <code>tasks.file</code> の XML と、読み方(<code>tasks.item</code> など)を確かめてください。{/if}
    </p>
  {:else}
    <p class="counts" data-testid="tasks-counts">
      タスク <strong data-testid="tasks-count">{int(tasks.items.length)}</strong>(完了 {int(done)}・未完了 {int(tasks.items.length - done)}{missing ? `・最後の書き出しに無いもの ${int(missing)}` : ''})。セッションが紐づいたもの {int(s.tasks)}、比べられる完了タスク <strong data-testid="tasks-included">{int(s.included)}</strong>
    </p>
    {#if rows.length === 0}
      <p class="note">セッションが紐づいたタスクはありません。</p>
    {:else}
      <div class="table-scroll">
        <table class="ledger" aria-labelledby="tasks-h" data-testid="tasks-table">
          <thead>
            <tr>
              {#snippet head(k: Key, label: string, num = true, title = '', tag: '' | 'est' | 'dec' = '')}
                <th scope="col" class:num aria-sort={ariaSort(k)} title={title || undefined}>
                  <button type="button" class="sort" onclick={() => sortBy(k)}>{label}{#if tag === 'est'}<span class="est-tag">推定</span>{:else if tag === 'dec'}<span class="dec-tag">申告</span>{/if}<SortMark state={st(k)} /></button>
                </th>
              {/snippet}
              {@render head('name', 'タスク', false)}
              {@render head('status', '状態', false)}
              {@render head('start', '着手〜完了', false)}
              {#if withReported}{@render head('rhuman', '人手でやった場合', true, '管理ツールの推定人手工数(作業者の申告)', 'dec')}{/if}
              {@render head('human', '人手でやった場合', true, 'LLM の推定', 'est')}
              {#if withReported}{@render head('ractual', 'AI を使って終えるまで', true, '管理ツールの実稼働時間(作業者の申告)', 'dec')}{/if}
              {@render head('active', 'AI が動いた時間(記録)')}
              {#if withReported}{@render head('rratio', '推定人手(申告)÷ 実稼働(申告)', true, '2 つの申告がそろったタスクだけ。下に浮いた時間(申告)')}{/if}
              {#if withEffect}
                {@render head('ratio', '推定人手(LLM)÷ AI の実働(記録)', true, `比べられる完了タスクで、推定と実働の記録があるセッションが ${effectMin} 件以上のときだけ`)}
                {@render head('cost', '費用の目安')}
              {/if}
              {#if withVerdicts}
                {@render head('adopt', '採用率(LLM)', true, `そのまま採用 ÷ 判定できた作業の依頼。分母が ${verdictMin} 件未満なら —`)}
                {@render head('mismatch', '合わなかった点(最多)', false)}
              {/if}
              {#if withKept}{@render head('kept', 'AI の変更の残存(まとまり)')}{/if}
              {#if withFriction}{@render head('friction', '詰まり')}{/if}
              {@render head('sessions', 'セッション')}
              {#if withPeople}{@render head('people', '人数')}{/if}
              {@render head('work', '経過(稼働時間帯)', true, '待ち・並行を含む経過。比に入れない(申告の実稼働時間とは別)')}
            </tr>
          </thead>
          <tbody>
            {#each visible as t (t.id)}
              {@const page = pageOf(t)}
              {@const range = ranges.get(t.id)}
              <tr class:current={current === t.id} data-task={t.id}>
                <th scope="row" class="name">
                  {#if page}
                    <a class="link" href={page} data-testid="task-page-link">{t.name || t.id}</a>
                  {:else}
                    <span class="plain" title={t.sessions > 0 ? '詳細ページは、集計し直すとできます' : undefined}>{t.name || t.id}</span>
                  {/if}
                  <span class="part id" translate="no">{t.id}</span>
                  {#if t.sessions > 0}
                    <a class="pick" href={href(t.id)} aria-current={current === t.id ? 'true' : undefined} onclick={(e) => pick(e, t.id)} data-testid="task-pick">{current === t.id ? '絞り込みを外す' : 'このタスクで絞り込む'}</a>
                    {#if current === t.id}<span class="part">絞り込み中。<a href={filterHref({ ...emptyFilter(), task: t.id }, null, 'list')}>セッション一覧へ</a></span>{/if}
                  {/if}
                </th>
                <td class="status"><span translate="no">{t.status || '—'}</span><span class="part">{t.done ? '完了' : '未完了'}</span>{#if t.missing}<span class="tag" title="最後に読んだ XML に無かったタスク。最後に読んだ値のまま出しています">書き出しに無い</span>{/if}</td>
                <td class="when">
                  {dateTime(t.start, '—')}<span class="part">〜 {doneAtText(t)}{#if t.doneAt && t.doneAtSource}<span data-testid="task-done-source" title={t.doneAtSource === 'recorded' ? (t.doneDate ? '管理ツールの XML にあった完了日(日付だけ。工数はその日の稼働時間帯の終わりまでを数えます)' : '管理ツールの XML にあった完了日時') : '完了を最初に見た書き出しの時刻(XML の更新時刻)'}>({DONE_AT_SOURCE_LABEL[t.doneAtSource]})</span>{/if}</span>
                </td>
                {#if withReported}
                  <td class="num" data-testid="task-reported-human">{#if t.reported?.estimateHours != null}{hoursText(t.reported.estimateHours)}{:else}<span class="missing-value">申告なし</span>{/if}</td>
                {/if}
                <td class="num" data-testid="task-human">
                  <!-- 確信度の低い推定だけなら、合計に入れる推定が無い(0 時間とは書かない) -->
                  {#if t.sessions === 0}—{:else if t.judgedSessions === 0}<span class="missing-value">未判定</span>{:else if !hasHuman(t)}—{:else}{hoursText(t.humanHours)}{/if}
                  {#if hasHuman(t) && range}<span class="part" data-testid="task-human-range">幅 {hoursRangeText(range.low, range.high)}</span>{/if}
                  {#if t.sessions > 0}<span class="part">判定 {int(t.judgedSessions)} / {int(t.sessions)}{t.lowConfidenceSessions ? `・確度が低い ${int(t.lowConfidenceSessions)}` : ''}</span>{/if}
                </td>
                {#if withReported}
                  <td class="num" data-testid="task-reported-actual">{#if t.reported?.actualHours != null}{hoursText(t.reported.actualHours)}{:else}<span class="missing-value">申告なし</span>{/if}</td>
                {/if}
                <td class="num" data-testid="task-active">{t.sessions ? hoursText(t.aiActiveMs / 3_600_000) : '—'}</td>
                {#if withReported}
                  <td class="num" data-testid="task-reported-ratio">
                    {plainRatioText(t.reported?.ratio ?? null)}{#if t.reported?.savedHours != null}<span class="part" data-testid="task-reported-saved">浮いた {savedHoursText(t.reported.savedHours)}</span>{/if}
                  </td>
                {/if}
                {#if withEffect}
                  <td class="num ratio" data-testid="task-ratio">
                    {#if t.effect?.ratio != null}
                      {ratioText(t.effect.ratio)}
                      {#if t.effect.shortActive}<span class="warn-mark" title={SHORT_ACTIVE_TEXT} data-testid="task-ratio-short"><Icon name="warn" /><span><span class="sr-only">注意: {SHORT_ACTIVE_TEXT}。</span><span aria-hidden="true">{SHORT_ACTIVE_CELL}</span></span></span>{/if}
                    {:else}
                      —{#if t.sessions > 0 && t.effect}<span class="part why" data-testid="task-ratio-why">{taskRatioWhyText(t, effectMin)}</span>{/if}
                    {/if}
                  </td>
                  <td class="num" data-testid="task-cost">
                    {#if !t.effect || t.sessions === 0}—{:else if t.effect.cost.usd == null}<span class="missing-value">記録なし</span>{:else}{usdText(t.effect.cost.usd)}{/if}
                    {#if t.effect && t.sessions > 0}<span class="part">{taskCostScopeText(t.effect.cost)}</span>{#if t.effect.cost.withAiu < t.effect.cost.sessions && t.effect.cost.withAiu > 0}<span class="warn-mark part-warn" data-testid="task-cost-partial"><Icon name="warn" /><span><span class="sr-only">注意: </span>{COST_PARTIAL_SHORT}</span></span>{/if}{/if}
                  </td>
                {/if}
                {#if withVerdicts}
                  <td class="num" data-testid="task-adopt" title={t.verdicts && t.verdicts.adoptRate == null ? `判定できた作業の依頼が ${verdictMin} 件に届かないので出しません` : undefined}>
                    {t.verdicts?.adoptRate != null ? percent(t.verdicts.adoptRate, 1) : '—'}{#if t.verdicts?.asIs != null}<span class="part">そのまま {int(t.verdicts.asIs)} / {int(t.verdicts.workDecided)}{t.verdicts.lowConfidence ? `・確度が低い ${int(t.verdicts.lowConfidence)}` : ''}</span>{/if}
                  </td>
                  <td class="mismatch" data-testid="task-mismatch">{#if t.verdicts?.topMismatch}{MISMATCH_LABEL[t.verdicts.topMismatch.key as Mismatch] ?? t.verdicts.topMismatch.key}<span class="part">{int(t.verdicts.topMismatch.count)} 件</span>{:else}—{/if}</td>
                {/if}
                {#if withKept}
                  <td class="num kept" data-testid="task-kept" title={t.effect && t.sessions > 0 && t.effect.kept.checked > 0 ? `${taskKeptScopeText(t.effect.kept, retentionMin)}。残っているかの記録で、良し悪しではありません` : undefined}>
                    {#if !t.effect || t.sessions === 0}—{:else}{t.effect.kept.rate != null ? percent(t.effect.kept.rate, 1) : '—'}{#if t.effect.kept.checked === 0}<span class="part">照合していません</span>{:else}{#each taskKeptLines(t.effect.kept, retentionMin) as l, i (i)}<span class="part">{l}</span>{/each}{/if}{/if}
                  </td>
                {/if}
                {#if withFriction}
                  <td class="num fr" data-testid="task-friction">{#if t.sessions && t.friction}{int(frictionTotal(t) ?? 0)}<span class="part">{frictionText(t.friction)}</span>{:else}—{/if}</td>
                {/if}
                <td class="num" data-testid="task-sessions">{int(t.sessions)}{#if t.sharedSessions > 0}<span class="part" title="ほかのタスクにも紐づいているセッション。実働・推定人手工数・費用はタスクの数で等分しています" data-testid="task-shared">共有 {int(t.sharedSessions)}</span>{/if}{#if t.sessions > 0}<span class="part">{linkCounts(t.links)}</span>{/if}</td>
                {#if withPeople}<td class="num" data-testid="task-people">{t.people != null ? int(t.people) : '—'}</td>{/if}
                <td class="num" data-testid="task-work">{#if t.workMs != null}{hoursText(t.workMs / 3_600_000)}{:else}—{/if}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
    <div class="more">
      {#if sorted.length > LIMIT}
        <button type="button" class="btn" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>{expanded ? `上位 ${LIMIT} 件だけ表示` : `残り ${int(sorted.length - LIMIT)} 件も表示`}</button>
      {/if}
      {#if unlinked > 0}
        <button type="button" class="btn" onclick={() => (showAll = !showAll)} data-testid="tasks-show-all">{showAll ? 'セッションの紐づいたタスクだけ表示' : `セッションの紐づいていないタスク ${int(unlinked)} 件も表示`}</button>
      {/if}
    </div>
  {/if}
  {#if noneCount > 0 || current === NO_TASK}
    <p class="note" data-testid="tasks-none">
      どのタスクにも紐づいていないセッション: {int(noneCount)} 件。
      <a href={href(NO_TASK)} aria-current={current === NO_TASK ? 'true' : undefined} onclick={(e) => pick(e, NO_TASK)} data-testid="task-pick-none">{current === NO_TASK ? 'この絞り込みを外す' : 'そのセッションだけにする'}</a>
    </p>
  {/if}
</section>

<style>
  .nw {
    overflow-wrap: anywhere;
  }
  .task-warn {
    margin: 0 0 8px;
    padding: 8px 12px;
    max-width: 75ch;
    font-size: 0.8125rem;
    color: var(--ink);
    background: var(--warn-wash);
    border: 1px solid var(--warn);
    border-radius: var(--r-ctl);
    overflow-wrap: anywhere;
  }
  .defs {
    margin: 0;
    padding-left: 1.2em;
  }
  .defs li + li {
    margin-top: 4px;
  }
  .counts {
    margin: 0 0 8px;
    font-size: var(--fs-table);
    color: var(--ink-2);
  }
  .counts strong {
    color: var(--ink);
    font-weight: 600;
  }
  .sort {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    font: inherit;
    color: inherit;
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    text-align: inherit;
  }
  .sort:hover {
    text-decoration: underline;
  }
  .name {
    font-weight: normal;
    min-width: 13em;
    max-width: 24em;
    overflow-wrap: anywhere;
  }
  .link {
    display: inline-block;
    min-height: 24px;
    padding: 2px 0;
    color: var(--accent);
  }
  .plain {
    display: inline-block;
    padding: 2px 0;
  }
  /* 絞り込みの操作は名前のリンクとは別の小さなリンク(押す的は 24px 以上) */
  .pick {
    display: inline-flex;
    align-items: center;
    min-height: 24px;
    font-size: 0.75rem;
  }
  .part {
    display: block;
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  .part.id {
    font-family: var(--mono, ui-monospace, monospace);
  }
  .part.why {
    white-space: normal;
    min-width: 11em;
    max-width: 14em;
    margin-left: auto;
  }
  tr.current .link {
    font-weight: 600;
  }
  tr.current th,
  tr.current td {
    background: var(--select);
  }
  .when {
    white-space: nowrap;
  }
  .status {
    min-width: 7em;
  }
  .status .tag {
    margin-top: 2px;
  }
  .mismatch {
    min-width: 8em;
  }
  td.num .part {
    white-space: normal;
  }
  /* 残存の欄の短い行と、詰まりの内訳は、行の途中で折らない(表は枠の中で横に流す) */
  td.kept .part,
  td.fr .part {
    white-space: nowrap;
  }
  .warn-mark {
    display: inline-flex;
    align-items: baseline;
    gap: 4px;
    font-size: 0.75rem;
    color: var(--warn);
  }
  .ratio .warn-mark,
  .part-warn {
    display: flex;
    justify-content: flex-end;
  }
  .warn-mark :global(svg.icon) {
    align-self: center;
    flex: none;
  }
  .more {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin: 8px 0 0;
  }
  .more:empty {
    display: none;
  }
</style>
