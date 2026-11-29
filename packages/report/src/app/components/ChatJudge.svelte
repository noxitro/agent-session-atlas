<script lang="ts">
  // 判定ダイアログの手順(判定するのは外部の LLM。このツールは LLM を呼ばない)。
  // via が chat なら「チャットに貼る」(ファイルの添付と貼り付けしかできない相手):
  // 1. 判定し直すものだけで添付ファイル(<束>/parts/)を作る(bundle / task-bundle のジョブ)
  // 2. 次のファイルを保存(またはコピー)して、依頼文と一緒にチャットへ渡す
  // 3. 返答をまるごと貼って取り込む(形が合わなければ何も書かず、どこが違うかを出す)。
  //    返答をファイルに保存してあるとき(エージェントやローカルの LLM に書かせた JSON など)は、ファイルを選ぶと中身が欄に入る
  // 4. レポートに反映する(export のジョブ)
  // via が zip なら「ZIP にまとめてエージェントに渡す」(フォルダを読めるエージェントやローカルの LLM 向け)。
  // 手順 1 は束と ZIP を同じ回に作り(bundle-zip / task-bundle-zip のジョブ)、手順 2 は ZIP の保存(展開したフォルダを読ませる)、
  // 手順 3 は結果のファイル(判定は results/ のパケットごとのファイル。いくつでも選べる)を取り込み、手順 4 はチャットと同じ。
  // target: effort は判定(工数と依頼ごとの採用を 1 つの束で。bundle/・judgments.json と turn-judgments.json。件数はパケット)、
  // tasks は管理ツールのタスクへの紐づけ(task-bundle/・メモの置き場の task-links.json。紐づけの無いセッションだけ)。
  // ZIP の場所(出力先の中のフルパス)は出さない: 出力先でエージェントを開かせると、判定の保存先やほかの記録に触れさせてしまう。
  import Icon from './Icon.svelte';
  import { onDestroy, tick } from 'svelte';
  import { chatJudgeApi, ChatImportError, jobsApi, type ChatPart, type ChatParts, type JudgePreview, type JudgeTarget, type PlainJobKind, type JudgeVia } from '../api.ts';
  import type { JobStore } from '../jobs.svelte.ts';
  import { dateTime, int } from '../../lib/format.ts';
  import { failureReason } from '../../lib/job-log.ts';
  import JobLog from './JobLog.svelte';

  // reply は親(JobActions)が判定するものごとに持つ(判定するものを切り替えても貼りかけの返答が消えないように)
  let { jobs, onclose, target = 'effort', via = 'chat', reply = $bindable('') }: { jobs: JobStore; onclose: () => void; target?: JudgeTarget; via?: JudgeVia; reply?: string } = $props();

  /** 判定するものごとの、束の名前・ジョブ・結果のファイル(サーバの chat_parts.rs・jobs.rs と同じ) */
  const SPEC: Record<JudgeTarget, { folder: string; chat: PlainJobKind; zip: PlainJobKind; result: string; prefix: string }> = {
    effort: { folder: 'bundle', chat: 'bundle', zip: 'bundle-zip', result: 'results', prefix: '' },
    tasks: { folder: 'task-bundle', chat: 'task-bundle', zip: 'task-bundle-zip', result: 'links.json', prefix: 'tasks-' },
  };
  const spec = $derived(SPEC[target]);
  /** ZIP にまとめて渡す流れか */
  const zipMode = $derived(via === 'zip');
  const tasks = $derived(target === 'tasks');
  /** 数える単位(束に入れるのはセッション。判定の束の中はパケット) */
  const unit = 'セッション';
  /** まだ答えをもらっていないものの呼び名(タスクの紐づけは、紐づけの無いもの。判定は、判定し直すもの) */
  const pend = $derived(tasks ? '紐づけの無い' : '判定する');
  const bundleKind = $derived(zipMode ? spec.zip : spec.chat);
  /** 作るもの・渡す相手の呼び名 */
  const thing = $derived(zipMode ? 'ZIP' : '添付ファイル');
  const peer = $derived(zipMode ? 'エージェント' : 'チャット');
  /** 取り込むものの呼び名 */
  const answer = $derived(tasks ? '紐づけ' : '判定');

  /** チャットに添付ファイルと一緒に送る依頼文 */
  const REQUEST = '添付したファイルの指示に従って判定し、JSON を返してください。';
  /**
   * 展開したフォルダを読ませたエージェントへ送る依頼文。結果は、展開したフォルダの中のファイルに書かせる。
   * 返答で返させると、ターミナルで動くエージェント(GitHub Copilot CLI で確かめた)は返答を画面の幅で折り返して出すので、
   * 写した JSON の文字列の途中に改行が入り、コードブロックの印も消えて、取り込めない。
   * 判定はパケットごとに results/ の中の 1 ファイルに書かせる(サブエージェントに 1 パケットずつ任せ、途中から再開できるように)
   */
  const requestZip = $derived(
    tasks
      ? `${spec.folder} フォルダの INSTRUCTIONS.md に従って判定し、結果を ${spec.folder} フォルダの中の ${spec.result} に書いてください。`
      : `${spec.folder} フォルダの INSTRUCTIONS.md に従って判定し、パケットごとの結果を ${spec.folder} フォルダの中の results フォルダに書いてください。`,
  );
  /** ファイルを書けない相手(チャットの画面など)への頼み方 */
  const REQUEST_ZIP_REPLY = 'JSON を返してください';
  const request = $derived(zipMode ? requestZip : REQUEST);
  /** 保存するときの ZIP の名前(展開すると束のフォルダが 1 つできる) */
  const zipName = $derived(`${spec.folder}.zip`);
  /** GitHub Copilot CLI で動かす例(展開した bundle フォルダで起動する。シェルと URL を拒み、書き込みは results/ の中だけ) */
  const COPILOT_EXAMPLE = 'copilot -p "INSTRUCTIONS.md に従って判定し、パケットごとの結果を results フォルダに書いてください。" --stream off -s --no-ask-user --no-custom-instructions --disable-builtin-mcps --deny-tool shell --deny-tool url --allow-tool "write(results/**)" --model <モデル>';
  /** 取り込みの失敗で並べる項目の上限 */
  const PROBLEMS_MAX = 8;
  /** 返答のファイルとして読む大きさの上限(判定 1 件は数 KB。これを超えるのは選び間違い。いくつか選んだときは合計) */
  const REPLY_FILE_MAX = 5 * 1024 * 1024;

  let info = $state<ChatParts | null>(null);
  let pending = $state<number | null>(null);
  /** 判定し直すかの理由ごとの数(判定のとき) */
  let reasons = $state<JudgePreview['reasons'] | null>(null);
  let loadError = $state('');
  let importing = $state(false);
  let result = $state('');
  let importError = $state<{ message: string; problems: string[] } | null>(null);
  let fileNote = $state('');
  let fileError = $state('');
  /** いくつか選んだ結果のファイル(判定のとき。取り込むと、まとめて取り込む) */
  let picked = $state<{ name: string; text: string }[]>([]);
  let imported = $state(0);
  let copied = $state('');
  let copyError = $state('');
  let resultEl = $state<HTMLParagraphElement | null>(null);

  const parts = $derived(info?.parts ?? []);
  const doneParts = $derived(parts.filter((p) => p.judged >= p.sessions).length);
  const next = $derived(parts.find((p) => p.judged < p.sessions) ?? null);
  const bundling = $derived(jobs.running && (jobs.job?.kind === spec.chat || jobs.job?.kind === spec.zip));
  const off = $derived(jobs.running || jobs.busy);
  /** 今の束をまとめた ZIP(前の束の ZIP はサーバが返さない) */
  const zip = $derived(info?.zip ?? null);
  /** 判定の束の中の数はパケット(続きのパケットがあるので、セッションより多いことがある) */
  const packetMode = $derived(!!info?.packets);
  const countUnit = $derived(packetMode ? 'パケット' : '件');
  /** ZIP の中の数と、そのうち取り込み済みの数(ZIP と添付ファイルは同じ束から作る) */
  const zipTotal = $derived(info?.count ?? 0);
  const zipJudged = $derived(Math.min(zipTotal, info?.judged ?? parts.reduce((n, p) => n + p.judged, 0)));
  /** いま使える添付ファイル(ZIP)があるか(作り直しに失敗しても、前に作ったものは残る) */
  const made = $derived(zipMode ? !!zip : !!info?.exists && parts.length > 0);
  /**
   * 主ボタンはいつも 1 つ(次に押すもの): まだ作っていなければ手順 1 の「作る」、作ってあれば次に渡すもののダウンロード、
   * この画面で取り込んだ後に渡すものが残っていなければ(ZIP は 1 つなので取り込んだ後)、または渡すものが無ければ「レポートに反映する」
   */
  const reflectFirst = $derived(imported > 0 && (zipMode || !next));
  const primary = $derived.by((): 'make' | 'download' | 'reflect' => {
    if (!made) return 'make';
    if (reflectFirst) return 'reflect';
    return (zipMode ? !!zip : !!next) ? 'download' : 'reflect';
  });
  /** いま使えるものを作った日時 */
  const madeAt = $derived(zipMode ? zip?.modifiedAt : info?.generatedAt);
  /** 束の中身(作成済みの行。判定の束はセッションとパケットの数) */
  const madeWhat = $derived(packetMode ? `${int(info?.sessions ?? 0)} セッション・パケット ${int(zipTotal)} 個` : `${int(zipTotal)} 件`);
  /** 手順 1 のボタンの文言 */
  const makeLabel = $derived.by(() => {
    if (bundling) return '作っています…';
    if (pending == null) return zipMode ? `${pend}${unit}で ZIP を作る` : `${pend}${unit}で作る`;
    if (pending === 0) return `${pend}${unit}はありません`;
    if (zipMode) return zip ? `作り直す(${pend} ${int(pending)} 件)` : `${pend} ${int(pending)} 件で ZIP を作る`;
    return info?.exists && parts.length ? `作り直す(${pend} ${int(pending)} 件。ファイルの番号が振り直されます)` : `${pend} ${int(pending)} 件で作る`;
  });
  /**
   * 添付ファイルを作る処理が失敗したか、止められたとき(本文の上の帯には出ないので、ここで見せる)。
   * この画面で動いているのを見た処理だけを出す。一度見て閉じたものと、その後に(コマンドなどで)作れたものは出さない
   */
  const ended = $derived.by(() => {
    const j = jobs.job;
    if (!j || j.kind !== bundleKind || (j.state !== 'failed' && j.state !== 'canceled')) return null;
    if (jobs.live !== j.id || jobs.dismissed === j.id) return null;
    if (j.endedAt && madeAt && Date.parse(madeAt) > Date.parse(j.endedAt)) return null;
    return j;
  });
  /** 処理が書いた理由(「atlas: 失敗しました: …」の後ろ)。書かずに終わったときは空で、ログを読んでもらう */
  const reason = $derived(ended?.state === 'failed' ? failureReason(ended.log) : '');
  /** この画面で作ろうとしたが、頼むものが無くて作らなかったとき(タスクの紐づけ。前に作ったものはそのまま残る) */
  const noneMade = $derived.by(() => {
    const j = jobs.job;
    if (!j || j.kind !== bundleKind || j.state !== 'done' || jobs.live !== j.id) return false;
    return j.log.some((l) => l.includes('LLM に頼むセッションはありません'));
  });
  /** 取り込みで除いたものと、書かなかったセッションの知らせ */
  let notices = $state<string[]>([]);
  // 見せた失敗は、閉じたら(判定するものを切り替えたときも)もう出さない
  let shownId: string | null = null;
  $effect(() => {
    if (ended) shownId = ended.id;
  });
  onDestroy(() => {
    if (shownId && jobs.job?.id === shownId) jobs.dismissed = shownId;
  });

  async function load(): Promise<void> {
    loadError = '';
    try {
      const [p, pre] = await Promise.all([chatJudgeApi.parts(jobs.token, target), jobsApi.judgePreview(jobs.token, target)]);
      info = p;
      pending = pre.pending;
      reasons = pre.reasons ?? null;
    } catch (e) {
      loadError = (e as Error).message;
    }
  }
  void load();

  // 添付ファイルを作るジョブが終わったら一覧を読み直す(開いたときにもう終わっていたジョブでは読み直さない。null はまだ見ていない)。
  // 添付ファイルと ZIP は同じ束を作り直す(添付ファイルだけで作ると ZIP は消す)ので、もう一方の方法で始めたジョブでも読み直す
  let seen: string | null = null;
  $effect(() => {
    const j = jobs.job;
    const mine = j && (j.kind === spec.chat || j.kind === spec.zip);
    const key = j && mine && j.state !== 'running' ? `${j.id}:${j.state}` : '';
    if (seen === null || seen === key) {
      seen = key;
      return;
    }
    seen = key;
    if (key) void load();
  });

  async function makeBundle(): Promise<void> {
    result = '';
    importError = null;
    await jobs.run({ kind: bundleKind });
  }

  async function copy(what: string, text: () => Promise<string> | string): Promise<void> {
    copied = '';
    copyError = '';
    try {
      await navigator.clipboard.writeText(await text());
      copied = what;
    } catch (e) {
      copyError = `コピーできませんでした(${(e as Error).message})。${zipMode ? '依頼文を選んで写してください。' : 'ファイルを保存して添付してください。'}`;
    }
  }
  const copyPart = (p: ChatPart): Promise<void> => copy(`${stem(p)} の本文`, () => chatJudgeApi.partText(jobs.token, p.name, target));
  /** 保存するときの名前(相手のチャットが .md を添付として受け付けるか分からないので、受け付けられやすい .txt にする。中身は同じ) */
  const saveName = (p: ChatPart): string => `${spec.prefix}${p.name.replace(/\.md$/, '.txt')}`;
  /** 画面に出す名前は保存する名前から拡張子を除いたもの(案内の名前とダウンロードフォルダの名前をそろえる) */
  const stem = (p: ChatPart): string => saveName(p).replace(/\.txt$/, '');
  /** 数と単位の間の空白(行の折り返しで「22」と「KB」が分かれないように、改行しない空白にする) */
  const NBSP = String.fromCharCode(0xa0);
  const kb = (b: number): string => `${Math.max(1, Math.round(b / 1024))}${NBSP}KB`;
  /** ZIP の大きさ(1 MB 以上は MB) */
  const size = (b: number): string => (b >= 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)}${NBSP}MB` : kb(b));
  const partState = (p: ChatPart): string => (p.judged >= p.sessions ? '済' : p.judged > 0 ? `${p.judged}/${p.sessions} ${packetMode ? 'パケット' : '件'}済` : '未');

  async function importReply(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if ((!reply.trim() && picked.length === 0) || importing) return;
    importing = true;
    result = '';
    notices = [];
    importError = null;
    try {
      const r = await chatJudgeApi.importText(jobs.token, reply, target, picked.length > 0 ? picked : undefined);
      info = r.parts;
      imported += r.imported;
      notices = r.notices ?? [];
      // 判定する数は数え直す(タスクの紐づけでは、書かなかったセッションも紐づけがあるので数えない)
      void jobsApi
        .judgePreview(jobs.token, target)
        .then((p) => {
          pending = p.pending;
          reasons = p.reasons ?? null;
        })
        .catch(() => {});
      reply = '';
      picked = [];
      fileNote = '';
      if (tasks) {
        const kept = r.kept ? `(紐づけがもうあるので書かなかったセッション ${int(r.kept)} 件。理由は下に出します)` : '';
        result = `${int(r.imported)} セッションの紐づけを取り込みました${kept}。`;
      } else {
        const what = r.detail ? `工数 ${int(r.detail.sessions)} 件・依頼 ${int(r.detail.turns)} 件` : `${int(r.imported)} 件`;
        const from = r.detail && r.detail.files > 1 ? `${int(r.detail.files)} ファイルから` : '';
        const extra = [r.overwritten ? `判定し直し ${int(r.overwritten)} 件` : '', r.unknownIds.length ? `集計に無いもの ${int(r.unknownIds.length)} 件(レポートには出ません)` : ''].filter(Boolean).join('、');
        result = `${from}${what}を取り込みました${extra ? `(${extra})` : ''}。`;
      }
      // 送信ボタンが無効になって焦点が消えるので、結果の文へ移す(続けて Tab で次の手順へ進める)
      await tick();
      resultEl?.focus();
    } catch (err) {
      importError = { message: (err as Error).message, problems: err instanceof ChatImportError ? err.problems : [] };
    } finally {
      importing = false;
    }
  }

  /**
   * 選んだファイルを読む(取り込むのは「取り込む」を押したとき)。1 つなら中身を返答の欄に入れる(中身を見てから取り込める)。
   * いくつか選んだら(判定の results/ のファイル)、欄には入れずにまとめて取り込む
   */
  async function loadReplyFile(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const files = [...(input.files ?? [])];
    if (files.length === 0) return;
    fileNote = '';
    fileError = '';
    picked = [];
    try {
      const total = files.reduce((n, f) => n + f.size, 0);
      if (total > REPLY_FILE_MAX) throw new Error(`大きすぎます(${kb(total)}。上限 ${kb(REPLY_FILE_MAX)})`);
      const texts = await Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })));
      const empty = texts.filter((t) => !t.text.trim()).map((t) => t.name);
      if (empty.length) throw new Error(texts.length === 1 ? '中身が空です' : `中身が空です(${empty.join('、')})`);
      result = '';
      importError = null;
      if (texts.length === 1) {
        reply = texts[0].text;
        fileNote = `${files[0].name} を読み込みました(${kb(files[0].size)})。「取り込む」を押してください。`;
      } else {
        picked = texts;
        fileNote = `${int(texts.length)} ファイルを読み込みました(計 ${kb(total)})。「取り込む」を押すと、まとめて取り込みます(欄に貼った返答は使いません)。`;
      }
    } catch (err) {
      fileError = `${files.length === 1 ? `${files[0].name} ` : `${int(files.length)} ファイル`}を読み込めませんでした: ${(err as Error).message}`;
    } finally {
      // 同じファイルを選び直しても読み直せるようにする
      input.value = '';
    }
  }

  /** 取り込めなかった理由を 1 行ずつ(チャットに貼って直してもらう) */
  const copyProblems = (): string => (importError?.problems ?? []).map((p) => `- ${p}`).join(String.fromCharCode(10));

  async function reflect(): Promise<void> {
    if (await jobs.run({ kind: 'export' })) onclose();
  }
</script>

<div class="chat" data-testid="chat-judge">
  {#if tasks}<p class="lead" data-testid="chat-target-note">機械で決まらなかったセッションの題名・最初の依頼の文と、候補のタスク(ID と名前)を外部の LLM に渡し、どのタスクの作業かを選ばせます。手で決めた紐づけと、前に LLM で決めた紐づけは変えません。</p>
{/if}
  {#if zipMode}
    <p class="lead">フォルダやファイルを読めるエージェント(自分で開いた GitHub Copilot CLI、ほかのコーディングエージェント、ローカルの LLM など)に ZIP の中身を読ませて判定し、結果をここに取り込みます。費用は渡した相手の側で決まります。</p>
    <!-- 注意の枠: 注意の淡い地に、三角の印と「注意」の言葉(色だけに頼らない) -->
    <div class="callout warn note" data-testid="chat-zip-caution">
      <Icon name="warn" />
      <div class="callout-body">
        <p><span class="callout-k">注意</span>ZIP には依頼文{tasks ? '・題名・タスクの名前' : '・最終応答・パス・リポジトリ名'}がそのまま入ります。渡してよい相手か確かめてから使ってください。</p>
        <p>中の記録には、ほかのセッションで出した依頼文(「このコマンドを実行して」のような文)もそのまま入っています。ツールを使えるエージェントには、<strong>シェルの実行と Web へのアクセスを許可せず</strong>、展開した {spec.folder} フォルダだけを開かせてください。ファイルの書き込みを許可するのは、結果を書く {tasks ? spec.result : 'results フォルダの中'}だけにします。このツールの出力先(out フォルダ)は開かせないでください。</p>
      </div>
    </div>
  {:else}
    <p class="lead">ファイルの添付か貼り付けができるチャットの LLM(相手は選びません)で判定し、結果をここに取り込みます。</p>
    <div class="callout warn note" data-testid="chat-caution">
      <Icon name="warn" />
      <p class="callout-body"><span class="callout-k">注意</span>添付ファイルには依頼文{tasks ? '・題名・タスクの名前' : '・最終応答・パス・リポジトリ名'}がそのまま入ります。渡してよい相手か確かめてから使ってください。</p>
    </div>
  {/if}

  <ol class="steps">
    <li>
      <h3>{zipMode ? 'ZIP を作る' : '添付ファイルを作る'}</h3>
      <p class="state" data-testid="chat-bundle-state">
        {#if loadError}読み込めませんでした: {loadError}
        {:else if !info}読み込んでいます…
        {:else if zipMode}
          {#if zip}<strong>作成済み</strong>: {dateTime(zip.modifiedAt)}({tasks ? '紐づけの無いものだけ' : info.unjudgedOnly ? '判定するものだけ' : '全件'}、{madeWhat}、{size(zip.bytes)})。取り込み済み <strong>{int(zipJudged)}</strong> / {int(zipTotal)} {countUnit}。{zipTotal > 0 && zipJudged >= zipTotal ? 'すべて取り込みました。' : '次の手順 2 へ進んでください。'}
          {:else}まだ作っていません。{/if}
        {:else if !info.exists || parts.length === 0}まだ作っていません。
        {:else}<strong>作成済み</strong>: {dateTime(info.generatedAt)}({tasks ? '紐づけの無いものだけ' : info.unjudgedOnly ? '判定するものだけ' : '全件'}、{packetMode ? `${madeWhat}、` : ''}{int(parts.length)} ファイル)。取り込み済み <strong>{int(doneParts)}</strong> / {int(parts.length)} ファイル。次の手順 2 へ進んでください。{/if}
      </p>
      {#if !tasks && reasons}
        <!-- 判定するセッションの理由ごとの数(版の記録が無い前からの判定は、費用を抑えるため自動では入れない) -->
        <p class="state" data-testid="chat-reasons">判定するのは、未判定 <strong>{int(reasons.unjudged)}</strong> 件・版が古い <strong>{int(reasons.stale)}</strong> 件・判定の後に続いた <strong>{int(reasons.continued)}</strong> 件です。{#if reasons.noVersion > 0}<span data-testid="chat-reasons-noversion">判定が済んでいて版の記録が無い {int(reasons.noVersion)} 件は入れません(判定し直すときは、コマンドでそのセッションだけの束を作ります)。</span>{/if}</p>
      {/if}
      <button type="button" class={primary === 'make' ? 'btn primary' : 'btn'} disabled={off || pending === 0} data-testid="chat-bundle" onclick={makeBundle}>{makeLabel}</button>
      {#if zipMode && parts.length > 0}
        <p class="hint" data-testid="chat-zip-side">「チャットに貼って判定する」の添付ファイルも、同じ{pend}{unit}で作り直されます(ファイルの番号が振り直されます)。</p>
      {:else if !zipMode && info?.zip}
        <p class="hint" data-testid="chat-zip-stale">作り直すと、前に作った ZIP({zipName})は中身が合わなくなるので消えます。</p>
      {/if}
      {#if noneMade}<p class="state" data-testid="chat-bundle-none">{pend}{unit}が無かったので、作り直していません。前に作った{thing}は、そのまま使えます。</p>{/if}
      {#if jobs.error && !bundling}<p class="err" role="alert">{jobs.error}</p>{/if}
      {#if ended}
        <div class="err" role="alert" data-testid="chat-bundle-failed">
          {#if ended.state === 'failed'}
            <p><strong>{thing}を作れませんでした</strong>(終了コード {ended.exitCode ?? '—'})。{reason ? '' : '理由は下のログで確かめてください。'}</p>
            {#if reason}<p class="reason" data-testid="chat-bundle-reason">理由: {reason}</p>{/if}
            <p>原因を直してから、もう一度押してください。{made ? `前に作った${thing}は、そのまま使えます。` : ''}</p>
          {:else}
            <p><strong>{thing}の作成を止めました</strong>。{made ? `前に作った${thing}は、そのまま使えます。` : `使える${thing}はまだありません。もう一度作ってください。`}</p>
          {/if}
          {#if ended.log.length}<div class="log"><JobLog log={ended.log} /></div>{/if}
        </div>
      {/if}
    </li>

    <li>
      <h3>{peer}に渡す</h3>
      {#if zipMode}
        {#if zip}
          <p class="next" data-testid="chat-next"><strong translate="no">{zipName}</strong>({madeWhat}、{size(zip.bytes)})をダウンロードして展開し、できた {spec.folder} フォルダをエージェントに読ませて、下の依頼文を送ります。ZIP を受け取れる相手には、展開せずに添付してもかまいません。</p>
          <div class="acts">
            <a class={primary === 'download' ? 'btn primary' : 'btn'} href={zip.path} download={zipName} data-testid="chat-zip-save">{zipName} をダウンロード</a>
          </div>
          <p class="hint">ファイルはブラウザの保存先(ふつうは「ダウンロード」フォルダー)に入ります。そこで展開して、エージェントには {spec.folder} フォルダだけを開かせます。</p>
        {:else}
          <p class="next" data-testid="chat-next">先に ZIP を作ってください。</p>
        {/if}
      {:else if next}
        <p class="next" data-testid="chat-next">次は <strong>{stem(next)}</strong>({int(next.sessions)} {countUnit}、{kb(next.bytes)})。ダウンロードしたファイルをチャットに添付し、下の依頼文を送ります。添付できないときは本文をコピーして貼り付けます。</p>
        <div class="acts">
          <a class={primary === 'download' ? 'btn primary' : 'btn'} href={next.path} download={saveName(next)} data-testid="chat-save">{saveName(next)} をダウンロード</a>
          <button type="button" class="btn" onclick={() => void copyPart(next)}>本文をコピー</button>
        </div>
        <p class="hint">ファイルはブラウザの保存先(ふつうは「ダウンロード」フォルダー)に入ります。チャットの添付でそのファイルを選びます。</p>
      {:else if parts.length}
        <p class="next" data-testid="chat-next">すべてのファイルを取り込みました。</p>
      {:else}
        <p class="next" data-testid="chat-next">先に添付ファイルを作ってください。</p>
      {/if}
      <div class="request">
        <code data-testid="chat-request">{request}</code>
        <button type="button" class="btn" onclick={() => void copy('依頼文', () => request)}>依頼文をコピー</button>
      </div>
      <p class="copied" role="status">{copied ? `${copied}をコピーしました。` : ''}</p>
      {#if zipMode && !tasks}
        <p class="hint" data-testid="chat-zip-file-hint">エージェントは、パケットを 1 つずつ判定して results フォルダにパケットごとの結果を書きます。ZIP には、パケットを 1 つだけ読んで判定するサブエージェント(atlas-judge)の定義も入っているので、使える相手は 1 パケットずつ任せ、ほかのパケットの中身に影響されずに判定します。途中で止まっても、同じ依頼文で続きから再開できます。ファイルを書けない相手(チャットの画面など)には、依頼文の後ろを「{REQUEST_ZIP_REPLY}」に変えて頼み、返答を手順 3 の欄に貼り付けます。</p>
        <details class="list" data-testid="chat-copilot-example">
          <summary class="disc"><Icon name="chevron" />GitHub Copilot CLI で動かす例</summary>
          <p class="hint">展開した {spec.folder} フォルダに移ってから起動します(サブエージェントの定義はフォルダの中の .github/agents にあります。git のリポジトリでないフォルダで読むかは確かめていません)。シェルと URL を拒み、書き込みは results フォルダの中だけを許します。モデルは --model で選びます。</p>
          <div class="request"><code data-testid="chat-copilot-command">{COPILOT_EXAMPLE}</code><button type="button" class="btn" onclick={() => void copy('起動例', () => COPILOT_EXAMPLE)}>起動例をコピー</button></div>
        </details>
      {:else if zipMode}
        <p class="hint" data-testid="chat-zip-file-hint">できた {spec.result} を、手順 3 で選びます。ターミナルに出た返答を写すと、行の折り返しで JSON が壊れて取り込めないことがあるので、ファイルに書かせます。ファイルを書けない相手(チャットの画面など)には、依頼文の後ろを「{REQUEST_ZIP_REPLY}」に変えて頼み、返答を手順 3 の欄に貼り付けます。</p>
      {/if}
      {#if copyError}<p class="err" role="alert">{copyError}</p>{/if}
      {#if !zipMode && parts.length > 1}
        <details class="list">
          <summary class="disc"><Icon name="chevron" />ファイルの一覧({int(parts.length)})</summary>
          <div class="table-scroll">
            <table>
              <thead><tr><th scope="col">ファイル</th><th scope="col" class="num">{packetMode ? 'パケット' : '件数'}</th><th scope="col">状態</th><th scope="col"><span class="sr-only">操作</span></th></tr></thead>
              <tbody>
                {#each parts as p (p.name)}
                  <tr class:done={p.judged >= p.sessions}>
                    <td>{stem(p)}</td>
                    <td class="num">{int(p.sessions)}</td>
                    <td>{partState(p)}</td>
                    <td class="row-acts"><a href={p.path} download={saveName(p)}>ダウンロード</a><button type="button" class="link" onclick={() => void copyPart(p)}>コピー</button></td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </details>
      {/if}
    </li>

    <li>
      <h3>{zipMode ? '結果を取り込む' : '返答を取り込む'}</h3>
      <!-- ファイルを選ぶ欄。ZIP の流れでは結果がファイルで返るので先に、チャットの流れでは貼り付けの欄の後に置く -->
      {#snippet fileField()}
        <label class="fld file" for="chat-reply-file">{zipMode ? (tasks ? `エージェントに書かせた ${spec.result} か、返答を保存したファイル(.json / .md / .txt)を選ぶと、中身が下の欄に入ります` : 'エージェントが results フォルダに書いた結果のファイル(.json)を、まとめて選びます(途中までの分でもかまいません。1 つだけ選ぶと、中身が下の欄に入ります)') : '返答をファイルに保存してあるとき(.json / .md / .txt)は、選ぶと中身が上の欄に入ります'}</label>
        <input id="chat-reply-file" name="chat-reply-file" type="file" multiple={!tasks} accept=".json,.md,.txt,application/json,text/plain,text/markdown" onchange={loadReplyFile} data-testid="chat-reply-file" />
        <p class="copied" role="status" data-testid="chat-reply-file-note">{fileNote}</p>
        {#if fileError}<p class="err" role="alert" data-testid="chat-reply-file-error">{fileError}</p>{/if}
      {/snippet}
      <form onsubmit={importReply} aria-busy={importing}>
        {#if zipMode}{@render fileField()}{/if}
        <label class="fld" for="chat-reply">
          {zipMode
            ? 'エージェントの返答は、ここにまるごと貼り付けてもかまいません(説明文が混じっていてもかまいません。JSON のコードブロックだけを読みます)。中身を確かめてから「取り込む」を押します'
            : 'チャットの返答をまるごと貼り付けます(説明文が混じっていてもかまいません。JSON のコードブロックだけを読みます)'}
        </label>
        <textarea id="chat-reply" name="chat-reply" rows="5" autocomplete="off" spellcheck="false" bind:value={reply} aria-invalid={importError ? 'true' : undefined} aria-describedby="chat-import-msg" data-testid="chat-reply"></textarea>
        {#if !zipMode}{@render fileField()}{/if}
        <div class="acts">
          <button type="submit" class="btn" disabled={(!reply.trim() && picked.length === 0) || importing || jobs.running} data-testid="chat-import">{importing ? '取り込んでいます…' : picked.length > 0 ? `${int(picked.length)} ファイルを取り込む` : '取り込む'}</button>
        </div>
      </form>
      <div id="chat-import-msg">
        {#if result}<p class="ok" role="status" tabindex="-1" bind:this={resultEl} data-testid="chat-import-result">{result}</p>{/if}
        {#if notices.length}
          <ul class="notices" data-testid="chat-import-notices">
            {#each notices as n, i (i)}<li>{n}</li>{/each}
          </ul>
        {/if}
        {#if importError}
          <div class="err" role="alert" data-testid="chat-import-error">
            <p>{importError.message}</p>
            {#if importError.problems.length}
              <ul>
                {#each importError.problems.slice(0, PROBLEMS_MAX) as pr, i (i)}<li>{pr}</li>{/each}
              </ul>
              {#if importError.problems.length > PROBLEMS_MAX}<p>ほか {int(importError.problems.length - PROBLEMS_MAX)} 件。</p>{/if}
            {/if}
            {#if zipMode}
              <p>{picked.length ? '選んだファイルは、そのまま取り込み直せます。' : '中身は欄に残っています。'}{#if importError.problems.length}「直す点をコピー」でこの一覧を写してエージェントに渡し、「この点を直して{tasks ? ` ${spec.result}` : '、挙がった結果のファイル'}を書き直してください」と頼んでください。{:else}エージェントに、もう一度判定させてください。{/if}</p>
            {:else}
              <p>貼った返答は欄に残っています。{#if importError.problems.length}「直す点をコピー」でこの一覧を写してチャットに貼り、「この点を直した JSON をもう一度返してください」と頼むか、{:else}チャットに{/if}同じファイルをもう一度判定させてください。</p>
            {/if}
            {#if importError.problems.length}<button type="button" class="btn" onclick={() => void copy('直す点', () => copyProblems())}>直す点をコピー</button>{/if}
          </div>
        {/if}
      </div>
    </li>

    <li>
      <h3>レポートに反映する</h3>
      <p class="state">取り込んだ{answer}は、レポートを作り直すと{tasks ? 'タスクの工数' : '表'}に出ます。{zipMode ? 'エージェントの途中までの結果でも取り込めます(残りは、次に作る ZIP に入ります)。' : '何ファイルか取り込んでからまとめて反映してかまいません。'}</p>
      <button type="button" class={primary === 'reflect' ? 'btn primary' : 'btn'} disabled={off} data-testid="chat-reflect" onclick={reflect}>レポートに反映する{imported > 0 ? `(この画面で ${int(imported)} 件)` : ''}</button>
    </li>
  </ol>
  <!-- 「閉じる」はダイアログの下の操作の行(JobActions)にある -->
</div>

<style>
  .lead {
    margin: 10px 0 0;
    font-size: 0.8125rem;
    color: var(--ink-2);
  }
  /* 注意の枠の形は base.css の .callout.warn */
  .note {
    margin: 10px 0 0;
  }
  .steps {
    margin: 12px 0 0;
    padding: 0;
    list-style: none;
    counter-reset: step;
  }
  .steps > li {
    counter-increment: step;
    padding: 10px 0 12px;
    border-top: 1px solid var(--rule);
  }
  .steps h3 {
    display: flex;
    align-items: baseline;
    gap: 8px;
    margin: 0 0 6px;
    font-size: 0.875rem;
  }
  .steps h3::before {
    content: counter(step);
    flex: none;
    display: inline-grid;
    place-items: center;
    width: 1.5em;
    height: 1.5em;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--ink-2);
    background: var(--surface-2);
    border: 1px solid var(--rule-strong);
    border-radius: 50%;
    font-variant-numeric: tabular-nums;
  }
  .state,
  .next {
    margin: 0 0 8px;
    font-size: 0.8125rem;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 6px;
  }
  /* ボタンの形と主ボタン(.primary)は base.css の .btn */
  .request {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 10px;
    margin-top: 10px;
    padding: 8px 10px;
    background: var(--surface-2);
    border: 1px solid var(--rule);
    border-radius: var(--r-ctl);
  }
  .request code {
    flex: 1 1 16em;
    min-width: 0;
    font-family: var(--font);
    font-size: 0.8125rem;
    overflow-wrap: anywhere;
  }
  /* 起動例のコマンドは等幅で、折り返す */
  [data-testid='chat-copilot-command'] {
    font-family: var(--mono);
    font-size: 0.75rem;
  }
  .hint {
    margin: 6px 0 0;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .notices {
    margin: 4px 0 0;
    padding-left: 1.2em;
    font-size: 0.75rem;
    color: var(--ink-2);
    overflow-wrap: anywhere;
  }
  .ok:focus {
    outline: none;
  }
  .ok:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .copied {
    margin: 4px 0 0;
    min-height: 1.2em;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .list {
    margin-top: 6px;
    font-size: 0.8125rem;
  }
  .list summary {
    color: var(--accent);
    min-height: 24px;
  }
  .list .table-scroll {
    max-height: 14rem;
    overflow-y: auto;
    margin-top: 4px;
  }
  .list table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  .list th,
  .list td {
    padding: 3px 8px;
    text-align: left;
    border-bottom: 1px solid var(--rule);
  }
  .list th {
    position: sticky;
    top: 0;
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--ink-2);
    background: var(--surface-2);
  }
  .list .num {
    text-align: right;
  }
  .list tr.done td {
    color: var(--ink-3);
  }
  .row-acts {
    white-space: nowrap;
  }
  .row-acts a,
  .row-acts .link {
    display: inline-block;
    min-height: 32px;
    line-height: 26px;
    padding: 2px 4px;
    font: inherit;
    color: var(--accent);
    background: none;
    border: 0;
    cursor: pointer;
    text-decoration: underline;
  }
  .fld {
    display: block;
    margin-bottom: 4px;
    font-size: 0.75rem;
    color: var(--ink-2);
  }
  .fld.file {
    margin-top: 8px;
  }
  /* ZIP の流れではファイルの欄が先頭(見出しのすぐ下)に来る */
  form > .fld.file:first-child {
    margin-top: 0;
  }
  input[type='file'] {
    max-width: 100%;
    min-height: 32px;
    font: inherit;
    font-size: 0.8125rem;
    color: var(--ink);
  }
  textarea {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-height: 6.5em;
    padding: 6px 8px;
    font-family: var(--mono);
    font-size: 0.75rem;
    color: var(--ink);
    background: var(--surface);
    border: 1px solid var(--control);
    border-radius: var(--r-ctl);
    resize: vertical;
  }
  textarea[aria-invalid='true'] {
    border-color: var(--warn);
  }
  /* 取り込めたことの知らせ。文があるので色だけに頼らない */
  .ok {
    margin: 8px 0 0;
    font-size: 0.8125rem;
    color: var(--good);
  }
  .err {
    margin: 8px 0 0;
    font-size: 0.8125rem;
    color: var(--warn);
  }
  .err p,
  .err ul {
    margin: 4px 0 0;
  }
  .err ul {
    padding-left: 1.2em;
    overflow-wrap: anywhere;
  }
  .err p {
    overflow-wrap: anywhere;
  }
  .err .reason {
    white-space: pre-wrap;
  }
  .log {
    margin: 4px 0 0;
  }
</style>
