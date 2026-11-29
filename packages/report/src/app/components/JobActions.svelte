<script lang="ts">
  // マストヘッドの操作「集計し直す」「判定する…」(atlas serve から開いたときだけ)。
  // 判定はこのツールの中では回さない。判定するのは外部の LLM で、ダイアログでは判定するもの(工数 = セッションごと / 依頼ごとの採用 /
  // 管理ツールのタスクへの紐づけ)と、渡し方(チャットに貼る / ZIP にまとめてエージェントに渡す)を選ぶ(ChatJudge)。
  // タスクへの紐づけは、タスクの設定か記録があって、読むだけの画面でないときだけ選べる。選んだものはこのブラウザに覚える。
  import { tick } from 'svelte';
  import type { JudgeTarget, JudgeVia } from '../api.ts';
  import type { JobStore } from '../jobs.svelte.ts';
  import ChatJudge from './ChatJudge.svelte';
  import Icon from './Icon.svelte';

  let {
    jobs,
    disabled,
    tasks = null,
  }: {
    jobs: JobStore;
    disabled: boolean;
    /** 管理ツールのタスク(GET api/tasks の答え)。タスクの設定も記録も無ければ null で、「タスクの紐づけ」を出さない。readOnly は読むだけの画面 */
    tasks?: { configured: boolean; readOnly: boolean } | null;
  } = $props();

  /** タスクの紐づけを選べるか(読むだけの画面の紐づけは送った人のものなので、ここでは頼まない) */
  const tasksOn = $derived(!!tasks && !tasks.readOnly);

  const TARGET_KEY = 'atlas.judge-target';
  const METHOD_KEY = 'atlas.judge-method';
  let target = $state<JudgeTarget>(readTarget());
  function readTarget(): JudgeTarget {
    try {
      const t = localStorage.getItem(TARGET_KEY);
      return t === 'turns' || t === 'tasks' ? t : 'effort';
    } catch {
      return 'effort';
    }
  }
  /** 選べない「タスクの紐づけ」を覚えていたら、工数の手順を出す(タスクが使えるようになれば戻る) */
  const shownTarget = $derived<JudgeTarget>(target === 'tasks' && !tasksOn ? 'effort' : target);
  let method = $state<JudgeVia>(readMethod());
  function readMethod(): JudgeVia {
    try {
      // 前の版で覚えた、このツールの中で判定する方法(tool)は、チャットに貼る手順にする
      return localStorage.getItem(METHOD_KEY) === 'zip' ? 'zip' : 'chat';
    } catch {
      return 'chat';
    }
  }
  /** 判定するものごとの、貼りかけの返答(切り替えても失わない) */
  let replies = $state<Record<JudgeTarget, string>>({ effort: '', turns: '', tasks: '' });
  function remember(key: string, v: string): void {
    try {
      localStorage.setItem(key, v);
    } catch {
      /* 覚えられなくても選んだものでは動く */
    }
  }
  function setTarget(t: JudgeTarget): void {
    target = t;
    remember(TARGET_KEY, t);
  }
  function setMethod(m: JudgeVia): void {
    method = m;
    remember(METHOD_KEY, m);
  }
  let dlg = $state<HTMLDialogElement | null>(null);
  let body = $state<HTMLDivElement | null>(null);
  let opener = $state<HTMLButtonElement | null>(null);
  let open = $state(false);
  const off = $derived(disabled || jobs.running || jobs.busy);

  async function openJudge(): Promise<void> {
    open = true;
    dlg?.showModal();
    await tick();
    // 「閉じる」は下の操作の行にもあるので、フォーカスで送らずに本文の先頭から見せる
    dlg?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    if (body) body.scrollTop = 0;
  }
</script>

<div class="job-actions" role="group" aria-label="集計と判定">
  <button type="button" class="btn" disabled={off} data-testid="job-refresh" onclick={() => void jobs.run({ kind: 'refresh' })}>集計し直す</button>
  <button type="button" class="btn" disabled={off} bind:this={opener} data-testid="job-judge" aria-haspopup="dialog" onclick={openJudge}>判定する…</button>
</div>

<!-- 形は base.css の dialog.dlg(題と閉じるの行・中だけ縦に流れる本文・下の操作の行) -->
<dialog
  bind:this={dlg}
  class="dlg judge-dialog"
  aria-labelledby="judge-h"
  data-testid="judge-dialog"
  onclose={() => {
    open = false;
    opener?.focus();
  }}
>
  <div class="dlg-head">
    <h2 id="judge-h">LLM で判定する</h2>
    <!-- 題の行は本文を流しても残るので、閉じるはいつも見える(スマホには Esc が無い) -->
    <button type="button" class="btn dlg-close" data-autofocus data-testid="judge-close" aria-label="閉じる" title="閉じる" onclick={() => dlg?.close()}><Icon name="close" /></button>
  </div>
  <div class="dlg-body" bind:this={body} data-testid="judge-body">
  <p class="lead" data-testid="judge-lead">判定するのは、あなたが使っている外部の LLM です。このツールは LLM を呼ばず、渡すファイルを作って、返ってきた答えを取り込みます。</p>
  <fieldset class="fld method" aria-describedby="judge-target-note">
    <legend class="k">判定するもの</legend>
    <label class="opt"><input type="radio" name="judge-target" value="effort" checked={shownTarget === 'effort'} onchange={() => setTarget('effort')} data-testid="judge-target-effort" />工数(セッションごとの推定人手工数と、成果の質・手戻り)</label>
    <label class="opt"><input type="radio" name="judge-target" value="turns" checked={shownTarget === 'turns'} onchange={() => setTarget('turns')} data-testid="judge-target-turns" />依頼ごとの採用(任意。どの依頼が直されたか・合わなかった点・工程まで見たいとき)</label>
    {#if tasksOn}
      <label class="opt"><input type="radio" name="judge-target" value="tasks" checked={shownTarget === 'tasks'} onchange={() => setTarget('tasks')} data-testid="judge-target-tasks" />タスクの紐づけ(機械で決まらなかったセッションが、管理ツールのどのタスクの作業か)</label>
    {/if}
    <p class="both" id="judge-target-note" data-testid="judge-target-note">どれも別の判定で、1 つだけでも使えます。迷ったら工数だけで足ります。</p>
  </fieldset>
  <fieldset class="fld method">
    <legend class="k">判定の方法</legend>
    <label class="opt"><input type="radio" name="judge-method" value="chat" checked={method === 'chat'} onchange={() => setMethod('chat')} data-testid="judge-method-chat" />チャットに貼って判定する(M365 Copilot など。ファイルの添付か貼り付けができる LLM なら使える)</label>
    <label class="opt"><input type="radio" name="judge-method" value="zip" checked={method === 'zip'} onchange={() => setMethod('zip')} data-testid="judge-method-zip" />ZIP にまとめてエージェントに渡す(フォルダを読める LLM 向け)</label>
  </fieldset>
  <!-- 判定するものを変えたら作り直す。方法(チャット・ZIP)を変えても、この画面で取り込んだ件数は残す(同じ束を使うため) -->
  {#if open}{#key shownTarget}<ChatJudge {jobs} target={shownTarget} via={method} bind:reply={replies[shownTarget]} onclose={() => dlg?.close()} />{/key}{/if}
  </div>
  <div class="dlg-foot">
    <button type="button" class="btn" data-testid="chat-close" onclick={() => dlg?.close()}>閉じる</button>
  </div>
</dialog>

<style>
  .job-actions {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  /* ダイアログの面・題の行・本文・下の行の形は base.css の dialog.dlg。ここは幅だけ */
  .judge-dialog {
    width: min(42rem, calc(100vw - 32px));
  }
  .fld.method {
    /* 見出し(判定するもの・判定の方法)の上を、見出しと選択肢の間より広く取る(前の選択肢の続きに見えないように) */
    margin-top: 24px;
  }
  .lead {
    margin: 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  .fld {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .fld .k {
    display: block;
    padding: 0;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--ink-2);
    margin-bottom: 6px;
  }
  .opt {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    margin-right: 14px;
    font-size: 0.8125rem;
  }
  .opt input {
    margin: 0;
  }
  .both {
    margin: 2px 0 0;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
</style>
