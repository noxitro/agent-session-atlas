<script lang="ts">
  // 画面から動かした処理の帯(本文の上。atlas serve から開いたときだけ)。
  // 実行中(経過・止める・ログ)→ 完了(「新しい集計ができました」と「再読み込み」。自動では読み直さない: メモの入力中などを守る)/ 失敗 / 止めた。
  // この画面のデータより後に始まった処理だけを出す(再読み込みした後は出さない)。全文記録の作成(詳細ページから)は実行中だけ出す。
  import type { JobInfo } from '../api.ts';
  import type { JobStore } from '../jobs.svelte.ts';
  import JobLog from './JobLog.svelte';
  import Icon from './Icon.svelte';

  let { jobs, generatedAt }: { jobs: JobStore; generatedAt: string } = $props();

  const LABEL: Record<JobInfo['kind'], string> = {
    refresh: '集計し直し',
    full: '全文記録の作成',
    bundle: '添付ファイルの作成',
    'bundle-zip': 'ZIP の作成',
    export: 'レポートへの反映',
    'turn-bundle': '依頼判定用の添付ファイルの作成',
    'turn-bundle-zip': '依頼判定用の ZIP の作成',
    'task-bundle': 'タスクの紐づけ用の添付ファイルの作成',
    'task-bundle-zip': 'タスクの紐づけ用の ZIP の作成',
    m365: 'M365 Copilot での工数の判定',
    'turn-m365': 'M365 Copilot での依頼の判定',
    'task-m365': 'M365 Copilot でのタスクの紐づけ',
  };
  /** 判定のジョブ(M365 Copilot の自動操作。失敗しても判定できた分は保存されている) */
  const judging = (k: JobInfo['kind']): boolean => k === 'm365' || k === 'turn-m365' || k === 'task-m365';
  /** 判定の単位(工数とタスクの紐づけはセッション、依頼ごとは依頼) */
  const unitOf = (k: JobInfo['kind']): string => (k === 'turn-m365' ? '依頼' : 'セッション');
  /** 添付ファイル・ZIP の作成(判定ダイアログの中から始め、終わったことはそこで示す) */
  const BUNDLE_KINDS: JobInfo['kind'][] = ['bundle', 'bundle-zip', 'turn-bundle', 'turn-bundle-zip', 'task-bundle', 'task-bundle-zip'];
  const job = $derived(jobs.job);
  const shown = $derived.by(() => {
    const j = job;
    if (!j || jobs.dismissed === j.id) return null;
    if (j.state === 'running') return j;
    // 全文記録の作成(詳細ページから)と添付ファイル・ZIP の作成(判定ダイアログの中から)は、終わったことを始めた画面が示すので帯には出さない
    if (j.kind === 'full' || BUNDLE_KINDS.includes(j.kind)) return null;
    return Date.parse(j.startedAt) >= Date.parse(generatedAt) ? j : null;
  });
  function elapsed(j: JobInfo, now: number): string {
    const sec = Math.max(0, Math.round(((j.endedAt ? Date.parse(j.endedAt) : now) - Date.parse(j.startedAt)) / 1000));
    return sec < 60 ? `${sec} 秒` : `${Math.floor(sec / 60)} 分 ${sec % 60} 秒`;
  }
  const tone = $derived(shown && (shown.state === 'failed' || shown.state === 'canceled') ? 'warn' : 'info');
  function dismiss(): void {
    if (shown) jobs.dismissed = shown.id;
  }
  /** 状態が変わったときだけ変わる読み上げの 1 文 */
  const announce = $derived.by(() => {
    const j = shown;
    if (!j) return '';
    if (j.state === 'running') return `${LABEL[j.kind]}を始めました。`;
    if (j.state === 'done') return '新しい集計ができました。再読み込みすると反映されます。';
    if (j.state === 'failed') return `${LABEL[j.kind]}に失敗しました。`;
    return `${LABEL[j.kind]}を止めました。`;
  });
</script>

<!-- 読み上げは状態が変わったときの 1 文だけ(経過の秒は毎秒変わるので live 領域に入れない)。live 領域は常に置き、文だけ差し替える -->
<p class="sr-only" role="status" data-testid="job-announce">{announce}</p>
<div class="job-band" class:show={!!shown || !!jobs.error} class:stick={!!shown && (shown.state === 'running' || shown.state === 'done')} class:warn={tone === 'warn' || (!shown && !!jobs.error)} data-testid="job-band" data-state={shown?.state ?? ''}>
  {#if shown}
    <div class="wrap band-in">
      <!-- 失敗・中止は注意の地に三角の印(状態は文でも書くので、色と印だけに頼らない) -->
      {#if tone === 'warn'}<Icon name="warn" class="band-mark" />{/if}
      <p class="msg">
        {#if shown.state === 'running'}
          <strong>{LABEL[shown.kind]}をしています</strong>(経過 {elapsed(shown, jobs.now)})。{#if shown.kind === 'refresh'}終わるまで詳細ページと記録は開けないことがあります。{:else if judging(shown.kind)}終わるまで M365 Copilot の画面に触らないでください(この画面を閉じても続きます)。{/if}
        {:else if shown.state === 'done'}
          <strong>新しい集計ができました</strong>({LABEL[shown.kind]}、{elapsed(shown, jobs.now)})。再読み込みすると反映されます。
        {:else if shown.state === 'failed'}
          {#if judging(shown.kind)}
            <strong>判定に失敗した{unitOf(shown.kind)}があるか、判定を実行できませんでした</strong>(終了コード {shown.exitCode ?? '—'})。判定できた分は保存されています。「再読み込み」で反映されていなければ「集計し直す」を押してください。理由は下のログにあります。
          {:else}
            <strong>{LABEL[shown.kind]}に失敗しました</strong>(終了コード {shown.exitCode ?? '—'})。下のログで理由を確かめてください。
          {/if}
        {:else if judging(shown.kind)}
          <strong>判定を止めました</strong>。判定できた分は保存されていて、次の「集計し直す」でレポートに出ます。
        {:else}
          <strong>{LABEL[shown.kind]}を止めました</strong>。レポートは作り直しの途中かもしれません。もう一度「集計し直す」を押してください。
        {/if}
      </p>
      <div class="acts">
        {#if shown.state === 'running'}
          <button type="button" class="btn" data-testid="job-cancel" onclick={() => void jobs.cancel()}>止める</button>
        {:else}
          {#if shown.state === 'done' || (shown.state === 'failed' && (judging(shown.kind)))}
            <button type="button" class="btn primary" data-testid="job-reload" onclick={() => location.reload()}>再読み込み</button>
          {/if}
          <button type="button" class="btn" onclick={dismiss}>閉じる</button>
        {/if}
      </div>
      {#if shown.state === 'running' && shown.log.length}
        <p class="last" title={shown.log[shown.log.length - 1]}>直近: {shown.log[shown.log.length - 1]}</p>
      {:else if (shown.state === 'failed' || shown.state === 'canceled') && shown.log.length}
        <div class="log"><JobLog log={shown.log} /></div>
      {/if}
    </div>
  {/if}
  {#if jobs.error}
    <p class="wrap err" role="alert">{jobs.error}</p>
  {/if}
</div>

<style>
  .job-band {
    display: none;
  }
  /* 処理の帯は本文の上の角の丸い面。実行中・完了は面の地、失敗・中止は注意の地(言葉で状態を書くので色だけに頼らない) */
  .job-band.show {
    display: block;
    margin-top: 12px;
    background: var(--surface);
    border: 1px solid var(--rule-strong);
    border-radius: var(--r-card);
  }
  /* 実行中と完了(「再読み込み」)は、読み進めても見えるよう上に貼る。失敗・中止はログを開くので貼らない(本文を覆わない) */
  .job-band.stick {
    position: sticky;
    top: calc(var(--topbar-h, 0px) + 8px);
    z-index: 5;
  }
  .job-band.warn {
    background: var(--warn-wash);
    border-color: var(--warn);
  }
  .band-in {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 16px;
  }
  /* 帯の中の余白。.content の中の .wrap は広い幅で左右の余白が 0 になるので、面の内側の余白をここで取る */
  .job-band .wrap {
    padding: 10px 16px;
  }
  .band-in > :global(.band-mark) {
    align-self: flex-start;
    margin-top: 0.2em;
    color: var(--warn);
  }
  .msg {
    flex: 1 1 32em;
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }
  .acts {
    display: flex;
    gap: 6px;
  }
  .last {
    flex-basis: 100%;
    margin: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    font-family: var(--mono);
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .log {
    flex-basis: 100%;
    --job-log-summary: var(--accent);
  }
  .err {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink);
  }
  @media (max-width: 767px) {
    .job-band.show {
      margin-left: 12px;
      margin-right: 12px;
    }
  }
</style>
