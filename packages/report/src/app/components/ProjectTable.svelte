<script lang="ts">
  import { LOW_CONFIDENCE, type Bucket } from '../../lib/aggregate.ts';
  import { date, dateTime, dec, duration, int, pathParts, percent } from '../../lib/format.ts';
  import { confidenceLabel } from '../../lib/judgment-labels.ts';
  import { bucketVerdictView, VERDICT_RATE_MIN_TURNS } from '../../lib/verdicts.ts';
  import { MISMATCH_LABEL } from '../../shared/turns.ts';
  import { wikiStateShortNote, type WikiState } from '../../lib/wiki.ts';
  import SortMark from './SortMark.svelte';
  import Explain from './Explain.svelte';

  let {
    rows,
    judged,
    current,
    onpick,
    send,
    kind = 'project',
    wiki = 'counted',
    verdicts = false,
  }: {
    rows: Bucket[];
    judged: boolean;
    /** llm-wiki の参照を数えた集計か(数えていなければ、wiki の列を出さずに理由を出す) */
    wiki?: WikiState;
    current: string;
    onpick: (project: string) => void;
    /** 何ごとの表か。person は、送り先をまとめて集計したときの人ごと(見出し・説明・絞り込みの先が変わる。まとめて送る印は出さない) */
    kind?: 'project' | 'person';
    /** 依頼ごとの判定(turn-judgments.json)があるか。人ごとの表にだけ、判定の列を出す(プロジェクトごとの表は列が多いので出さない) */
    verdicts?: boolean;
    /** upload-project.bat がまとめて送るプロジェクトの印(atlas serve から開いたときだけ)。projects は設定の一覧、error は設定ファイルを読めない理由、toggle は足す・外す */
    send?: { projects: string[]; error: string | null; toggle: (project: string, on: boolean) => Promise<void> };
  } = $props();

  type Key = 'label' | 'updated' | 'sessions' | 'input' | 'output' | 'tools' | 'lines' | 'skills' | 'agents' | 'hooks' | 'instructions' | 'wiki' | 'friction' | 'active' | 'human' | 'vjudged' | 'vadopt' | 'vfix' | 'vmismatch';
  /** 人ごとの表の、依頼ごとの判定の列(割合は判定できた作業の依頼が VERDICT_RATE_MIN_TURNS 件に届かなければ —) */
  const showVerdicts = $derived(kind === 'person' && verdicts);
  const vv = (b: Bucket) => bucketVerdictView(b.turnVerdicts, VERDICT_RATE_MIN_TURNS);
  /** 確信度が低く、採用率・直しの割合・合わなかった点から外した判定(表の行の和) */
  const lowVerdicts = $derived(showVerdicts ? rows.reduce((n, b) => n + b.turnVerdicts.lowConfidence, 0) : 0);
  /** 最終更新の時刻(日時の無いものは、新しい順で最後に来るように -Infinity) */
  const updatedMs = (b: Bucket): number => {
    const t = b.updatedAt ? Date.parse(b.updatedAt) : NaN;
    return Number.isNaN(t) ? -Infinity : t;
  };
  const value: Record<Key, (b: Bucket) => number | string> = {
    label: (b) => b.label,
    updated: updatedMs,
    sessions: (b) => b.sessions,
    input: (b) => b.tokens.input,
    output: (b) => b.tokens.output,
    tools: (b) => b.tools,
    lines: (b) => (b.sessionsWithLines ? b.linesAdded + b.linesRemoved : -1),
    skills: (b) => b.skills,
    agents: (b) => b.agents,
    hooks: (b) => b.hooks,
    instructions: (b) => b.sessionsWithInstructions,
    wiki: (b) => b.sessionsWithWiki,
    friction: (b) => b.friction,
    active: (b) => b.activeMedianMs ?? -1,
    human: (b) => b.humanHours,
    vjudged: (b) => b.turnVerdicts.judged,
    vadopt: (b) => vv(b).adoptRate ?? -1,
    vfix: (b) => vv(b).fixRate ?? -1,
    vmismatch: (b) => {
      const m = vv(b).topMismatch;
      return m ? MISMATCH_LABEL[m.key] : '￿';
    },
  };
  let sortKey = $state<Key>('output');
  let asc = $state(false);
  let expanded = $state(false);
  const LIMIT = 15;

  /** 書いている途中のプロジェクト(その印は押せないようにする) */
  let saving = $state<Set<string>>(new Set());
  let sendError = $state<string | null>(null);
  const sendSet = $derived(new Set(send?.projects ?? []));
  /** 印はあるが、行に無いもの(絞り込みの外か、今の集計に無いもの。折りたたんで見えないだけの行は数えない) */
  const sendHidden = $derived(send ? send.projects.filter((x) => !rows.some((b) => b.key === x)).length : 0);
  async function toggleSend(e: Event, key: string): Promise<void> {
    if (!send) return;
    const box = e.currentTarget as HTMLInputElement;
    const on = box.checked;
    saving = new Set([...saving, key]);
    sendError = null;
    try {
      await send.toggle(key, on);
    } catch (err) {
      // 書けなければ印を元に戻す(設定の一覧は変わっていないので、表示だけ戻す)
      box.checked = !on;
      sendError = `「${key}」の印を${on ? '付けられ' : '外せ'}ませんでした: ${(err as Error).message}`;
    } finally {
      const next = new Set(saving);
      next.delete(key);
      saving = next;
    }
  }

  const sorted = $derived.by(() => {
    const f = value[sortKey];
    const dir = asc ? 1 : -1;
    return [...rows].sort((a, b) => {
      const x = f(a);
      const y = f(b);
      // 日時の無いもの(-Infinity)どうしの差は NaN になるので、同じとみなす
      const c = typeof x === 'string' ? x.localeCompare(y as string, 'ja') : x === y ? 0 : x - (y as number);
      return c * dir || a.key.localeCompare(b.key);
    });
  });
  const visible = $derived(expanded ? sorted : sorted.slice(0, LIMIT));
  /** セルの中に棒を添える列(大きさを比べる数の列。日時・名前・割合の列には添えない) */
  const BAR_KEYS: ReadonlySet<Key> = new Set<Key>(['sessions', 'input', 'output', 'tools', 'lines', 'skills', 'agents', 'hooks', 'instructions', 'wiki', 'friction', 'active', 'human', 'vjudged']);
  /** 棒の物差し(並べ替えている列の、全行(畳んだ行も)の最大) */
  const barMax = $derived(BAR_KEYS.has(sortKey) ? Math.max(0, ...rows.map((b) => value[sortKey](b) as number)) : 0);

  function sortBy(k: Key): void {
    if (sortKey === k) asc = !asc;
    else {
      sortKey = k;
      asc = k === 'label' || k === 'vmismatch';
    }
  }
  /** wiki の参照を数えていない集計の短い断り(このときは wiki の列を出さず、並べ替えの対象にもしない。理由の全文は集計明細) */
  const wikiNote = $derived(wikiStateShortNote(wiki));
  /** 列の見出しの折り返せる所(語の区切り)。「入力|トークン」「実働|(中央値)」「最終|更新」のように分ける(keep-all なので、ここ以外では折らない) */
  const headParts = (label: string): string[] => label.split(/(?=トークン|[(（]|更新$|の割合$)/);
  const cols: { key: Key; label: string; title?: string }[] = $derived([
    { key: 'updated', label: '最終更新', title: 'いちばん後に更新されたセッションの日時' },
    { key: 'sessions', label: 'セッション' },
    { key: 'input', label: '入力トークン', title: '記録のあるセッションだけの合計' },
    { key: 'output', label: '出力トークン' },
    { key: 'tools', label: 'ツール' },
    { key: 'lines', label: '変更行', title: '追加 / 削除の行数。記録のあるセッションだけの合計' },
    { key: 'skills', label: 'skill' },
    { key: 'agents', label: 'agent' },
    { key: 'hooks', label: 'hook' },
    { key: 'instructions', label: '指示', title: '指示ファイルが注入されたセッション数' },
    ...(wikiNote ? [] : [{ key: 'wiki' as const, label: 'wiki', title: 'llm-wiki を参照したセッション数(書き込みだけのセッションは入れない)' }]),
    { key: 'friction', label: '摩擦' },
    { key: 'active', label: '実働(中央値)' },
    ...(showVerdicts
      ? [
          { key: 'vjudged' as const, label: '判定した依頼', title: '依頼ごとの判定(LLM の推定)をした依頼の数(判定不能を含む)' },
          { key: 'vadopt' as const, label: '採用率', title: `判定できた作業の依頼のうち「そのまま採用」の割合。判定できた作業の依頼が ${VERDICT_RATE_MIN_TURNS} 件未満なら —` },
          { key: 'vfix' as const, label: '直しの割合', title: `判定できた作業の依頼のうち、中身か体裁を直させた割合。判定できた作業の依頼が ${VERDICT_RATE_MIN_TURNS} 件未満なら —` },
          { key: 'vmismatch' as const, label: '合わなかった点(最多)', title: `直し・不採用・的外れの理由のいちばん多いもの。判定した依頼(確信度の低い判定を除く)が ${VERDICT_RATE_MIN_TURNS} 件未満なら —` },
        ]
      : []),
  ]);
  const ariaSort = (k: Key): 'ascending' | 'descending' | 'none' => (sortKey === k ? (asc ? 'ascending' : 'descending') : 'none');

  /** 見出しの id・呼び名・絞り込みのキー(プロジェクトごとと人ごとで変わるところ) */
  const t = $derived(
    kind === 'person'
      ? { id: 'people', heading: '人別', noun: '人', param: 'person' }
      : { id: 'projects', heading: 'プロジェクト別', noun: 'プロジェクト', param: 'project' },
  );
  /** そのプロジェクト(人)だけに絞った状態の URL(新しいタブでも開ける)。クリックは親に任せて他の条件を保つ */
  const projectHref = (key: string): string => `#${t.param}=${encodeURIComponent(key)}`;
  function pick(e: MouseEvent, key: string): void {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onpick(current === key ? '' : key);
  }
  /** 摩擦の内訳のうち多い順 3 つ(title だけに持たせるとキーボード・タッチで読めない) */
  function frictionNote(b: Bucket): string {
    const d = b.frictionDetail;
    const items: [string, number][] = [
      ['ツール失敗', d.toolFailures],
      ['compaction', d.compactions],
      ['中断', d.aborts],
      ['エラー', d.errors],
      ['権限確認', d.permissionRequests],
      ['ask_user', d.askUser],
      ['agent 失敗', d.subagentFailures],
    ];
    return items
      .filter(([, n]) => n > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, n]) => `${k} ${int(n)}`)
      .join('・');
  }
</script>

<section class="section" id={t.id} aria-labelledby="{t.id}-h">
  <!-- 説明は最初の 1 文(件数と、名前を押すと絞り込むこと)だけを見せ、列の読み方は「読み方」に畳む。
       人の良し悪しの比較に使えないことの但し書きは、読み違いを防ぐため畳まずに見せる -->
  <div class="section-head explained">
    <h2 id="{t.id}-h">{t.heading}</h2>
    {#if kind === 'person'}
      <p>{int(rows.length)} 人。送り先のフォルダ(<code>&lt;人&gt;/&lt;プロジェクト&gt;</code>)の、人のフォルダの名前ごとの内訳です。</p>
      {#if showVerdicts}<p data-testid="people-verdict-note">判定の列(LLM の推定。{VERDICT_RATE_MIN_TURNS} 件未満なら「—」)は推定人手工数とは別の列で、1 つの点数にしません。依頼の難しさや工程の構成が人ごとに違うので、人の良し悪しの比較には使えません。</p>{/if}
      <Explain of="人別" testid="people-explain">
        <p>名前を押すとその人に絞り込みます(列見出しで並べ替え)。列の読み方は下の「プロジェクト別」と同じです。人のフォルダの下に無いセッションは「不明」にまとめています。</p>
        {#if showVerdicts}<p data-testid="people-verdict-detail">判定した依頼・採用率・直しの割合・合わなかった点(最多)は、依頼ごとの判定(LLM の推定)から数えたもので、採用率と直しの割合は判定できた作業の依頼に対する割合です(判定できた作業の依頼が {VERDICT_RATE_MIN_TURNS} 件未満なら「—」。合わなかった点は判定した依頼が {VERDICT_RATE_MIN_TURNS} 件未満なら「—」)。確信度が {Math.round(LOW_CONFIDENCE * 100)}% 以下の判定は、判定した依頼には数え、採用率・直しの割合・合わなかった点には入れません{#if lowVerdicts > 0}(<span data-testid="people-verdict-low">{int(lowVerdicts)} 件</span>){/if}。</p>{/if}
      </Explain>
    {:else}
      <p>{int(rows.length)} プロジェクト。名前を押すとそのプロジェクトに絞り込みます(列見出しで並べ替え)。</p>
      <Explain of="プロジェクト別" testid="projects-explain">
        <p>{wikiNote ? '指示の列' : '指示・wiki の列'}は「該当セッション数 / セッション数」、入力トークン・変更行の下の小さい分数は「記録のあるセッション数 / セッション数」(合計はその記録のあるセッションだけのもの)。摩擦の下の小さい行は内訳の多い順 3 つです。最終更新の時刻と推定人手工数の平均確信度は、セルの説明(マウスを重ねると出る)と読み上げにあります。リポジトリ名の記録が無いものは git のリモート(owner/repo)で束ね、ホーム・一時フォルダ・atlas の判定実行はそれぞれ 1 つにまとめています。</p>
        <p>並べ替えている列には、値の大きさをセルの中の細い棒で添えます(全行で同じ物差し。推定人手工数は推定の描き方)。</p>
      </Explain>
    {/if}
  </div>
  {#if wikiNote}<p class="wiki-off" data-testid="{t.id}-wiki-off">{wikiNote}</p>{/if}
  {#if send}
    {#if send.error}
      <!-- 読めない設定では今の印が分からないので、印を 0 件と見せずに理由を出し、押せないようにする -->
      <p class="send-error" role="alert" data-testid="project-send-config-error">
        設定ファイルを読めないので、<code>upload-project.bat</code> でまとめて送る印を出せません({send.error})。<code>setup.bat</code> で作り直すか手で直してから、画面を開き直してください。
      </p>
    {:else}
      <p class="send-note">
        「まとめて送る」に印を付けたプロジェクトは、<code>upload-project.bat</code> が番号を聞かずにまとめて送ります(送る前に確かめます)。今 {int(send.projects.length)} 件{#if sendHidden}(うち {int(sendHidden)} 件は、絞り込みの外か、今の集計に無いもの){/if}。印は <code>atlas.config.json</code> に残ります。
      </p>
    {/if}
    {#if sendError}<p class="send-error" role="alert">{sendError}</p>{/if}
  {/if}
  <!-- 並べ替えている数の列に添える細い棒(全行で同じ物差し。推定人手工数は推定の描き方。読み上げは値の文字に任せる) -->
  {#snippet cellBar(k: Key, b: Bucket)}
    {#if sortKey === k && barMax > 0}
      {@const v = value[k](b) as number}
      {#if v > 0}<span class="cellbar" class:est={k === 'human'} aria-hidden="true"><span class="fill" style="width:max(2px, {Math.min(100, (v / barMax) * 100)}%)"></span></span>{/if}
    {/if}
  {/snippet}
  {#if rows.length === 0}
    <p class="note">該当する{t.noun}はありません。</p>
  {:else}
    <div class="table-scroll">
      <table class="ledger compact">
        <thead>
          <tr>
            <th scope="col" aria-sort={ariaSort('label')}>
              <button type="button" class="sort" onclick={() => sortBy('label')}>{t.noun}<SortMark state={sortKey === 'label' ? (asc ? 'asc' : 'desc') : 'none'} /></button>
            </th>
            {#if send}<th scope="col" class="send" title="upload-project.bat がまとめて送るプロジェクト">まとめて送る</th>{/if}
            {#each cols as c}
              <th scope="col" class="num" aria-sort={ariaSort(c.key)} title={c.title}>
                <button type="button" class="sort" onclick={() => sortBy(c.key)}><span class="hl">{#each headParts(c.label) as seg, i (i)}{#if i}<wbr />{/if}{seg}{/each}</span><SortMark state={sortKey === c.key ? (asc ? 'asc' : 'desc') : 'none'} /></button>
              </th>
            {/each}
            {#if judged}
              <th scope="col" class="num" aria-sort={ariaSort('human')}>
                <button type="button" class="sort" onclick={() => sortBy('human')}><span class="hl">推定人手<wbr />工数</span><SortMark state={sortKey === 'human' ? (asc ? 'asc' : 'desc') : 'none'} /></button>
              </th>
            {/if}
          </tr>
        </thead>
        <tbody>
          {#each visible as b (b.key)}
            <tr class:current={current === b.key}>
              <th scope="row" class="proj">
                <a class="link" href={projectHref(b.key)} aria-current={current === b.key ? 'true' : undefined} onclick={(e) => pick(e, b.key)}>{#each pathParts(b.label) as seg, i (i)}{#if i}<wbr />{/if}{seg}{/each}</a>
                {#if current === b.key}<span class="part">絞り込み中(もう一度押すと解除)</span>{/if}
              </th>
              {#if send}
                <td class="send">
                  <!-- 押せる範囲はラベルで 28 × 32px(印そのものは 16px) -->
                  <label class="hit"><input type="checkbox" checked={sendSet.has(b.key)} disabled={saving.has(b.key) || !!send.error} aria-label={`「${b.label}」を upload-project.bat でまとめて送る`} onchange={(e) => toggleSend(e, b.key)} /></label>
                </td>
              {/if}
              <td class="num when" title={b.updatedAt ? dateTime(b.updatedAt) : undefined}>{#if b.updatedAt}{date(b.updatedAt)}<span class="sr-only"> {dateTime(b.updatedAt).slice(11)}</span>{:else}—{/if}</td>
              <td class="num">{int(b.sessions)}{@render cellBar('sessions', b)}</td>
              <td class="num">
                {#if b.sessionsWithInput === 0}<span class="missing-value">記録なし</span>{:else}{int(b.tokens.input)}{#if b.sessionsWithInput < b.sessions}<span class="part" title="記録のあるセッション数 / 全セッション数">{b.sessionsWithInput}/{b.sessions}</span>{/if}{/if}{@render cellBar('input', b)}
              </td>
              <td class="num">{int(b.tokens.output)}{@render cellBar('output', b)}</td>
              <td class="num">{int(b.tools)}{@render cellBar('tools', b)}</td>
              <td class="num">
                {#if b.sessionsWithLines === 0}<span class="missing-value">記録なし</span>{:else}+{int(b.linesAdded)}<span class="part">−{int(b.linesRemoved)}{#if b.sessionsWithLines < b.sessions}・{b.sessionsWithLines}/{b.sessions}{/if}</span>{/if}{@render cellBar('lines', b)}
              </td>
              <td class="num">{int(b.skills)}{@render cellBar('skills', b)}</td>
              <td class="num">{int(b.agents)}{#if b.agentFailures}<span class="part" title="失敗">失敗{b.agentFailures}</span>{/if}{@render cellBar('agents', b)}</td>
              <td class="num">{int(b.hooks)}{@render cellBar('hooks', b)}</td>
              <td class="num">{int(b.sessionsWithInstructions)}/{int(b.sessions)}{@render cellBar('instructions', b)}</td>
              {#if !wikiNote}<td class="num">{int(b.sessionsWithWiki)}/{int(b.sessions)}{@render cellBar('wiki', b)}</td>{/if}
              <td class="num fric">{int(b.friction)}{#if b.friction > 0}<span class="part">{frictionNote(b)}</span>{/if}{@render cellBar('friction', b)}</td>
              <td class="num">{duration(b.activeMedianMs, '—')}{@render cellBar('active', b)}</td>
              {#if showVerdicts}
                {@const v = vv(b)}
                <td class="num" data-testid="person-verdict-judged">{int(v.judged)}{@render cellBar('vjudged', b)}</td>
                <td class="num" data-testid="person-verdict-adopt">{v.adoptRate == null ? '—' : percent(v.adoptRate, 1)}{#if b.turnVerdicts.workDecided}<span class="part">{int(b.turnVerdicts.asIs)} / {int(b.turnVerdicts.workDecided)}</span>{/if}</td>
                <td class="num" data-testid="person-verdict-fix">{v.fixRate == null ? '—' : percent(v.fixRate, 1)}{#if b.turnVerdicts.workDecided}<span class="part">{int(b.turnVerdicts.fix)} / {int(b.turnVerdicts.workDecided)}</span>{/if}</td>
                <td class="mismatch" data-testid="person-verdict-mismatch">{#if v.topMismatch}{MISMATCH_LABEL[v.topMismatch.key]}<span class="part">{int(v.topMismatch.count)} 件</span>{:else}—{/if}</td>
              {/if}
              {#if judged}
                <td class="num" title={b.judgedSessions ? `LLM による推定。判定済み ${b.judgedSessions} / ${b.sessions} セッション・${confidenceLabel(b.judgedConfidence)}${b.humanSessions ? `、幅 ${dec(b.humanLow)}〜${dec(b.humanHigh)} 時間` : ''}${b.humanUncertain.sessions ? `。確信度の低い推定 ${b.humanUncertain.sessions} セッション(計 ${dec(b.humanUncertain.hours)} 時間)は入れていません` : ''}` : ''}>
                  {#if b.humanSessions}{dec(b.humanHours)} 時間<span class="part">{b.judgedSessions}/{b.sessions}<span class="sr-only">・{confidenceLabel(b.judgedConfidence)}</span></span>{:else if b.judgedSessions}—<span class="part">{b.judgedSessions}/{b.sessions}・確信度の低い推定のみ</span>{:else}<span class="missing-value">未判定</span>{/if}{@render cellBar('human', b)}
                </td>
              {/if}
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    {#if rows.length > LIMIT}
      <p class="more">
        <button type="button" class="btn" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
          {expanded ? `上位 ${LIMIT} 件だけ表示` : `残り ${int(rows.length - LIMIT)} 件も表示`}
        </button>
      </p>
    {/if}
  {/if}
</section>

<style>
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
    white-space: nowrap;
  }
  .sort:hover {
    text-decoration: underline;
  }
  .when {
    white-space: nowrap;
  }
  .mismatch {
    white-space: nowrap;
  }
  /* 列が多いので、1440px の画面で横に流さずに収める: セルの左右の余白を詰め、値の下の補足(.part)は折り返す。
     最終更新の時刻はセルの説明(title)と読み上げに置き、摩擦の内訳は値の下で折り返す(全部を 1 行にすると、摩擦の列だけで 250px を超える) */
  .compact th,
  .compact td {
    padding-left: 8px;
    padding-right: 8px;
  }
  .compact td.num .part {
    white-space: normal;
  }
  /* 字幅の広いフォント(和文が全角の幅の、Hiragino Sans・Noto Sans CJK など)でも 1440px で横に流さないよう、見出しは語の区切り(<wbr>)でだけ折り返す。
     収まるときは 1 行のまま(表の幅は内容の最大の幅から決まる) */
  .compact thead th {
    white-space: normal;
  }
  .compact thead .sort {
    white-space: normal;
  }
  .compact thead .hl {
    word-break: keep-all;
    text-align: right;
  }
  td.fric {
    min-width: 7.5em;
  }
  .fric .part {
    max-width: 9em;
    margin-left: auto;
  }
  .proj {
    font-weight: normal;
    min-width: 11em;
    max-width: 28em;
  }
  .link {
    display: inline-block;
    min-height: 24px;
    padding: 2px 0;
    color: var(--accent);
    overflow-wrap: anywhere;
  }
  tr.current .link {
    font-weight: 600;
  }
  tr.current th,
  tr.current td {
    background: var(--select);
  }
  .part {
    display: block;
    font-size: 0.75rem;
    color: var(--ink-3);
  }
  .more {
    margin: 8px 0 0;
  }
  .send-note {
    margin: 0 0 8px;
    color: var(--ink-2);
  }
  /* 節の説明文(.section-head p)と同じ大きさ */
  .wiki-off {
    margin: 0 0 8px;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .send-error {
    margin: 0 0 8px;
    color: var(--warn);
  }
  th.send,
  td.send {
    text-align: center;
    white-space: nowrap;
  }
  td.send .hit {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 28px;
    min-height: 32px;
  }
  td.send input {
    width: 16px;
    height: 16px;
    margin: 0;
  }
  /* 並べ替えている列のセルの中の細い棒(値の下。根元は直角、値の側の端だけ角 2px)。記録は濃い塗り、推定は淡い塗りと推定の色の線 */
  .cellbar {
    display: block;
    height: 4px;
    margin-top: 4px;
    min-width: 4em;
  }
  .cellbar .fill {
    display: block;
    height: 100%;
    background: var(--s1);
    border-radius: 0 var(--r-bar-sm) var(--r-bar-sm) 0;
    transition: var(--bar-move);
  }
  .cellbar.est {
    height: 6px;
  }
  .cellbar.est .fill {
    background: var(--est-wash);
    border: 1px solid var(--s2);
    border-left: 0;
  }
  @media (forced-colors: active) {
    .cellbar .fill {
      forced-color-adjust: none;
      background: CanvasText;
    }
    .cellbar.est .fill {
      background: Canvas;
      border: 1px dashed CanvasText;
    }
  }
  /* 書き込み中は押せない(共通の「使えない状態は矢印」より、待っていることを示す) */
  td.send input:disabled {
    cursor: progress;
  }
</style>
