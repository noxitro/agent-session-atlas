// atlas serve の API(画面と保存の境界)。http(s) で開かれ、serve が meta に token を入れたときだけ使える。
// file:// で開いたときは token がプレースホルダのままなので何も呼ばない(console にエラーを出さない)。
// fetch の宛先は同一オリジンの相対パス 'api/…' だけ(E2E の外部参照の検査はこの形だけを許す)。
import { isStaleServer } from '../lib/code-check.ts';
import type { MemoSummary } from '../lib/memo.ts';
import type { TasksReport } from '../lib/types.ts';

export interface ApiState {
  version: number;
  /** 別のフォルダを開いた画面(読むだけ)。メモ・アップロード先は返さない */
  readOnly?: boolean;
  /** セッション id → メモの概要(メモの API より古い serve には無い) */
  memos?: Record<string, MemoSummary>;
  notesDir: string;
  /** アップロード先(atlas.config.json の uploadRoot)。この機能より古い serve には無い */
  upload?: UploadSetting;
}

/** アップロード先の設定。root は基底フォルダ(未設定は null)、error は設定ファイルを読めない理由、canPick はフォルダを選ぶ画面を出せるか */
export interface UploadSetting {
  root: string | null;
  /** upload-project.bat がまとめて送るプロジェクト(atlas.config.json の uploadProjects)。この機能より古い serve には無い */
  projects?: string[];
  error: string | null;
  canPick: boolean;
}

/** アップロード先の操作(App が下の api をつなぎ、設定の画面が使う)。setting は今のアップロード先 */
export interface UploadHandlers {
  setting: UploadSetting;
  /** フォルダを選ぶ画面を出して既定にする。取り消したら null */
  pick: () => Promise<string | null>;
  /** 入力したパスを既定にする */
  setRoot: (root: string) => Promise<string>;
}

/** serve が差し込んだ token。http(s) 以外・無し・プレースホルダ(__ で始まる)なら null */
export function serveToken(): string | null {
  if (!/^https?:$/.test(location.protocol)) return null;
  const t = document.querySelector<HTMLMetaElement>('meta[name="atlas-token"]')?.content ?? '';
  return t && !t.startsWith('__') ? t : null;
}

async function parse<T>(r: Response): Promise<T> {
  let body: unknown = null;
  try {
    body = r.status === 204 ? null : await r.json();
  } catch {
    /* 本文が JSON でなければ状態コードだけで判断 */
  }
  if (!r.ok) throw new Error((body as { error?: string } | null)?.error ?? `サーバの応答 ${r.status}`);
  return body as T;
}

const headers = (token: string): Record<string, string> => ({ 'content-type': 'application/json', 'x-atlas-token': token });
/** 接続できない(サーバが止まった等)ときの TypeError を日本語の理由にする */
const connect = <T>(p: Promise<Response>, parseBody: (r: Response) => Promise<T>): Promise<T> =>
  p.then(parseBody, () => {
    throw new Error('サーバに接続できません(atlas.bat を実行し直してください)');
  });

export const api = {
  state(): Promise<ApiState> {
    return connect(fetch('api/state', { cache: 'no-store' }), (r) => parse<ApiState>(r));
  },
  /** フォルダを選ぶ画面を出し、選んだ場所をアップロード先にする(取り消したら root は null) */
  pickUploadRoot(token: string): Promise<{ root: string | null }> {
    return connect(fetch('api/upload-root', { method: 'POST', headers: headers(token) }), (r) => parse(r));
  },
  /** 入力したパスをアップロード先にする(実在するフォルダだけ) */
  setUploadRoot(token: string, root: string): Promise<{ root: string }> {
    return connect(fetch('api/upload-root', { method: 'PUT', headers: headers(token), body: JSON.stringify({ root }) }), (r) => parse(r));
  },
  /** upload-project.bat がまとめて送るプロジェクトに足す(on: true)・外す(on: false)。返すのは書いた後の一覧 */
  setUploadProject(token: string, project: string, on: boolean): Promise<{ projects: string[] }> {
    return connect(fetch('api/upload-projects', { method: 'PUT', headers: headers(token), body: JSON.stringify({ project, on }) }), (r) => parse(r));
  },
};

/** Phase 14: 画面から動かす処理(serve の jobs.ts と同じ形) */
/** 画面の「設定」(serve の settingsOf と同じ形)。setup.bat と同じ項目を画面から決める */
export interface WikiSetting {
  path: string;
  index?: string[];
  pages?: string[];
  extensions?: string[];
  skills?: string[];
}
export interface Settings {
  configPath: string;
  /** 設定のフォルダ(共有の AtlasSettings)の設定ファイルを書き換えるときは、そのフォルダ。古いサーバには無い */
  sharedSettings?: string | null;
  /** 設定ファイルを読めない理由(読めなければ書き換えない) */
  error: string | null;
  canPick: boolean;
  wikis: WikiSetting[];
  /** 普段の工程名。設定に無ければ null(既定の defaultPhases を使う) */
  phases: string[] | null;
  defaultPhases: string[];
  uploadRoot: string | null;
  uploadProjects: string[];
  /** 名前に wiki を含むインストール済みの skill */
  skillCandidates: string[];
}
/** 調べた vault(serve の describeVault と同じ形)。dir は実在したときのフルパス */
export interface VaultInfo {
  name: string;
  dir: string | null;
  hasIndex: boolean;
  pagesDir: string | null;
}
export const settingsApi = {
  get(token: string): Promise<Settings> {
    return connect(fetch('api/settings', { cache: 'no-store', headers: headers(token) }), (r) => parse<Settings>(r));
  },
  describeVault(token: string, input: string): Promise<VaultInfo> {
    return connect(fetch('api/settings/vault/describe', { method: 'POST', headers: headers(token), body: JSON.stringify({ input }) }), (r) => parse<VaultInfo>(r));
  },
  /** フォルダを選ぶ画面を出して vault を選ぶ(取り消したら null) */
  pickVault(token: string): Promise<VaultInfo | null> {
    return connect(fetch('api/settings/vault/pick', { method: 'POST', headers: headers(token) }), (r) => parse<VaultInfo | null>(r));
  },
  addWiki(token: string, vault: WikiSetting): Promise<Settings> {
    return connect(fetch('api/settings/wikis', { method: 'POST', headers: headers(token), body: JSON.stringify({ vault }) }), (r) => parse<Settings>(r));
  },
  /** 見えている一覧の index 番目(名前が path のもの)を外す */
  removeWiki(token: string, index: number, path: string): Promise<Settings> {
    return connect(fetch('api/settings/wikis/remove', { method: 'POST', headers: headers(token), body: JSON.stringify({ index, path }) }), (r) => parse<Settings>(r));
  },
  /** 普段の工程名(null なら既定に戻す) */
  setPhases(token: string, phases: string[] | null): Promise<Settings> {
    return connect(fetch('api/settings/phases', { method: 'PUT', headers: headers(token), body: JSON.stringify({ phases }) }), (r) => parse<Settings>(r));
  },
};

// --- 別のフォルダを開く(serve の folders.ts と同じ形) ---
export type FolderStatus = 'current' | 'open' | 'starting' | 'failed' | 'idle';
export interface FolderEntry {
  key: string;
  path: string;
  name: string;
  openedAt: string;
  /** current: この画面 / open: 別のサーバで開いている / starting: 集計中か起動中 / failed: 失敗 / idle: 開いていない */
  status: FolderStatus;
  url: string | null;
  error: string | null;
  /** 集計中の進み具合(記録の最後の行) */
  progress: string | null;
}
export interface FolderList {
  canPick: boolean;
  /** この画面が開いているフォルダ(この PC のセッションなら null)。settings は使っている設定のフォルダ(使っていなければ null。古い serve には無い) */
  current: { path: string; name: string; settings?: SettingsDirTag | null } | null;
  /** この PC のセッションの画面 */
  local: { status: 'current' | 'open' | 'idle'; url: string | null };
  folders: FolderEntry[];
}
/**
 * 設定のフォルダ(共有の AtlasSettings。crates/atlas-cli/src/settings_dir.rs)。path はフルパス、name は画面に出す名前。
 * from は決め方(given: --settings で指した / remembered: 前に開いたときのもの / found: 上のフォルダで見つけた。開いた画面では null)
 */
export interface SettingsDirTag {
  path: string;
  name: string;
  from: 'given' | 'remembered' | 'found' | null;
}
/** 選んだフォルダを調べた結果(ok でなければ、集計できない理由)。settings は開いたら使う設定のフォルダ(古い serve には無い) */
export type FolderCheck = { path: string; ok: true; name: string; summary: string; settings?: SettingsDirTag | null } | { path: string; ok: false; error: string };
export const foldersApi = {
  list(token: string): Promise<FolderList> {
    return connect(fetch('api/folders', { cache: 'no-store', headers: headers(token) }), (r) => parse<FolderList>(r));
  },
  /** フォルダを選ぶ画面を出す(取り消したら path が null) */
  pick(token: string): Promise<FolderCheck | { path: null }> {
    return connect(fetch('api/folders/pick', { method: 'POST', headers: headers(token) }), (r) => parse<FolderCheck | { path: null }>(r));
  },
  check(token: string, path: string): Promise<FolderCheck> {
    return connect(fetch('api/folders/check', { method: 'POST', headers: headers(token), body: JSON.stringify({ path }) }), (r) => parse<FolderCheck>(r));
  },
  /** 集計して別のサーバで開く(もう開いていれば、その場所を返す) */
  open(token: string, path: string): Promise<FolderEntry> {
    return connect(fetch('api/folders/open', { method: 'POST', headers: headers(token), body: JSON.stringify({ path }) }), (r) => parse<FolderEntry>(r));
  },
  /** 一覧から外す(集計の出力とメモは残す) */
  forget(token: string, key: string): Promise<FolderList> {
    return connect(fetch('api/folders/forget', { method: 'POST', headers: headers(token), body: JSON.stringify({ key }) }), (r) => parse<FolderList>(r));
  },
};

/** 画面から始めるジョブ(サーバには M365 Copilot の自動操作のジョブもあるが、画面には出さない) */
export type JobKind = 'refresh' | 'full' | 'bundle' | 'bundle-zip' | 'export' | 'task-bundle' | 'task-bundle-zip';
/** 何を判定するか: 判定(工数と依頼ごとの採用。セッションごと)/ 管理ツールのタスクへの紐づけ(セッションごと) */
export type JudgeTarget = 'effort' | 'tasks';
/** 外の LLM への渡し方: チャットに添付ファイルを貼る / ZIP にまとめてエージェントに渡す(どの判定にもある) */
export type JudgeVia = 'chat' | 'zip';
export interface JobInfo {
  id: string;
  /** ほかの画面(前の版など)から始めたジョブは、ここに無い名前のことがある */
  kind: JobKind | (string & {});
  state: 'running' | 'done' | 'failed' | 'canceled';
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  log: string[];
  /** id: 全文記録を作ったセッション */
  target: { id?: string };
}
/** 中身を指定しないで始めるジョブ(全文記録の作成のほか) */
export type PlainJobKind = Exclude<JobKind, 'full'>;
export type JobRequest = { kind: PlainJobKind } | { kind: 'full'; id: string };

const q = (target: JudgeTarget): string => (target === 'effort' ? '' : `?target=${target}`);

export const jobsApi = {
  /** 最後のジョブ(まだ無ければ null) */
  current(token: string): Promise<JobInfo | null> {
    return connect(fetch('api/jobs/current', { cache: 'no-store', headers: headers(token) }), (r) => parse<JobInfo | null>(r));
  },
  start(token: string, req: JobRequest): Promise<JobInfo> {
    return connect(fetch('api/jobs', { method: 'POST', headers: headers(token), body: JSON.stringify(req) }), (r) => parse<JobInfo>(r));
  },
  cancel(token: string): Promise<JobInfo> {
    return connect(fetch('api/jobs/current/cancel', { method: 'POST', headers: headers(token) }), (r) => parse<JobInfo>(r));
  },
  /**
   * 添付ファイルを作る前に出す件数(判定: 依頼の記録があるセッション / タスク: LLM に頼むセッション。
   * pending はそのうち束に入れるもの。判定では reasons に理由ごとの数)
   */
  judgePreview(token: string, target: JudgeTarget = 'effort'): Promise<JudgePreview> {
    return connect(fetch('api/jobs/judge-preview' + q(target), { cache: 'no-store', headers: headers(token) }), (r) => parse(r));
  },
};

/** 判定の件数 */
export interface JudgePreview {
  eligible: number;
  judged: number;
  pending: number;
  /**
   * 判定(工数と依頼ごと)だけ: 理由ごとのセッションの数。unjudged・stale(版が古い)・continued(判定の後に続いた)は束に入れ、
   * noVersion(版の記録なし)と current(今の版で判定済み)は入れない。古いサーバは返さない
   */
  reasons?: { unjudged: number; stale: number; continued: number; noVersion: number; current: number };
}

/** チャットでの判定の添付ファイル(bundle/parts/)。path は atlas.html からの相対パス */
export interface ChatPart {
  path: string;
  name: string;
  sessions: number;
  judged: number;
  bytes: number;
  /** 依頼の判定で、セッションの最後の依頼だけのファイルか(採用は判定不能で、種類と工程だけが決まる)。古い添付には無い */
  lastOnly?: boolean;
}
export interface ChatParts {
  exists: boolean;
  generatedAt?: string;
  /** 未判定のセッションだけで作ったか(CLI の bundle で全件から作ったものは false) */
  unjudgedOnly?: boolean;
  count?: number;
  parts?: ChatPart[];
  /**
   * 今の判定の束(工数と依頼ごと)なら true。そのときは count・parts[].sessions・judged はパケットの数で、
   * sessions(セッションの数)・turns(依頼の数)・reasons(束に入れた理由ごとのセッションの数)がある
   */
  packets?: boolean;
  sessions?: number;
  turns?: number;
  reasons?: Record<string, number>;
  /** 今の束をまとめた ZIP(あるときだけ)。path は atlas.html からの相対パス */
  zip?: { path: string; bytes: number; modifiedAt: string };
  /** 束の中の判定済みの数(count のうち。タスクは紐づけのあるセッション) */
  judged?: number;
}
export interface ChatImportResult {
  imported: number;
  overwritten: number;
  duplicates: number;
  unknownIds: string[];
  total: number;
  /** タスクの紐づけで、書かなかったセッションの数(手動か前に LLM で決めた紐づけ、「どのタスクでもない」の答えに対するタスクのある機械の紐づけがあった) */
  kept?: number;
  /** 取り込みで除いたもの(候補に無い ID など)と、書かなかったセッションの知らせ(古いサーバは返さない) */
  notices?: string[];
  /** 判定(工数と依頼ごと)だけ: 取り込んだ工数・依頼の数と、取り込んだファイルの数 */
  detail?: { sessions: number; turns: number; files: number };
  parts: ChatParts;
}
/** 取り込みの失敗。problems は形が合わない項目の一覧(返答のどこが違うか) */
export class ChatImportError extends Error {
  problems: string[];
  constructor(message: string, problems: string[]) {
    super(message);
    this.problems = problems;
  }
}

/** チャットでの判定。target が tasks なら管理ツールのタスクへの紐づけ */
export const chatJudgeApi = {
  parts(token: string, target: JudgeTarget = 'effort'): Promise<ChatParts> {
    return connect(fetch('api/judge/parts' + q(target), { cache: 'no-store', headers: headers(token) }), (r) => parse<ChatParts>(r));
  },
  /** 添付ファイルの本文(「本文をコピー」) */
  partText(token: string, name: string, target: JudgeTarget = 'effort'): Promise<string> {
    return connect(fetch('api/judge/parts/' + encodeURIComponent(name) + q(target), { cache: 'no-store', headers: headers(token) }), async (r) => (await parse<{ text: string }>(r)).text);
  },
  /** 貼った返答(text)か、選んだ結果のファイル(files。判定だけ。いくつでも)を取り込む */
  importText(token: string, text: string, target: JudgeTarget = 'effort', files?: { name: string; text: string }[]): Promise<ChatImportResult> {
    const body = files && files.length > 0 ? { files } : { text };
    return connect(fetch('api/judge/import' + q(target), { method: 'POST', headers: headers(token), body: JSON.stringify(body) }), async (r) => {
      if (r.ok) return (await r.json()) as ChatImportResult;
      let body: { error?: string; problems?: string[] } | null = null;
      try {
        body = await r.json();
      } catch {
        /* 本文が JSON でなければ状態コードだけ */
      }
      throw new ChatImportError(body?.error ?? `サーバの応答 ${r.status}`, body?.problems ?? []);
    });
  },
};

/** GET api/tasks: 今のタスクの状態・紐づけ・工数(埋め込みの ReportData.tasks と同じ形。設定も記録も無ければ tasks は null) */
export interface TasksPayload {
  readOnly: boolean;
  tasks: TasksReport | null;
  /** LLM に紐づけを頼むセッションの数(依頼の記録があって、紐づけの無いもの)。読むだけの画面では 0 */
  unresolved: number;
}

export const tasksApi = {
  get(token: string): Promise<TasksPayload> {
    return connect(fetch('api/tasks', { cache: 'no-store', headers: headers(token) }), (r) => parse<TasksPayload>(r));
  },
};

/** heartbeat が続けてこの回数失敗したら止まったとみなす(スリープからの復帰などで 1 回失敗しただけでは決めない) */
export const HEARTBEAT_FAILS = 3;

/** このページを表す id(サーバは開いている画面を数え、すべて閉じられたら止まる) */
export function clientId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * 3 秒ごとに heartbeat を送り、ページを閉じるときは bye を送る(serve.ts の先頭の説明)。
 * 続けて HEARTBEAT_FAILS 回失敗したら(token が違うと言われたらすぐ)onDown を 1 回呼んで止める。
 * タブが表に戻ったとき・戻る / 進むでこのページに戻ったときは、間隔を待たずにすぐ送る。戻り値で止められる。
 * 最初に成功した応答の版の目印(x-atlas-code)がページの meta atlas-code と違えば(返さない古いサーバも)onStale を 1 回呼ぶ
 */
export function startHeartbeat(token: string, onDown: () => void, o: { intervalMs?: number; onStale?: () => void } = {}): () => void {
  const intervalMs = o.intervalMs ?? 3000;
  const pageCode = document.querySelector<HTMLMetaElement>('meta[name="atlas-code"]')?.content ?? null;
  let checked = false;
  const client = clientId();
  const h = { ...headers(token), 'x-atlas-client': client };
  /** 送った順の番号(サーバは bye より前に出た heartbeat が遅れて届いても数え直さない) */
  let seq = 0;
  const init = (): RequestInit => ({ method: 'POST', headers: { ...h, 'x-atlas-seq': String(++seq) }, keepalive: true });
  let timer: ReturnType<typeof setInterval> | null = null;
  let fails = 0;
  /** bye を送った(閉じる途中・bfcache に入った)。その後はタイマーが動いても heartbeat を送らない(bye より新しい番号で数え直されてしまうため) */
  let gone = false;
  const fail = (now: boolean): void => {
    if (timer == null) return;
    if (now || ++fails >= HEARTBEAT_FAILS) {
      stop();
      onDown();
    }
  };
  const beat = (): void => {
    if (gone) return;
    // 宛先は呼ぶところで文字列のまま書く(外へ通信しないことを e2e が fetch( の直後の文字列で確かめる。1 つの関数で宛先を選ぶと、最小化で fetch(条件 ? … : …) にまとめられる)
    fetch('api/heartbeat', init())
      .then((r) => {
        if (!r.ok) return fail(r.status === 403);
        fails = 0;
        if (checked) return;
        checked = true;
        if (isStaleServer(pageCode, r.headers.get('x-atlas-code'))) o.onStale?.();
      })
      .catch(() => fail(false));
  };
  // 閉じるときも、戻る / 進むのためにページが残される(bfcache)ときも bye を送る(残されたページは heartbeat を送れないので、
  // 開いている画面に数えたままにすると、ほかを閉じてもサーバが止まらない)。戻ってきたら pageshow ですぐ heartbeat を送って数え直してもらう
  const onHide = (): void => {
    if (timer == null || gone) return;
    gone = true;
    void fetch('api/bye', init()).catch(() => {});
  };
  const onShow = (e: PageTransitionEvent): void => {
    if (!e.persisted || timer == null) return;
    gone = false;
    beat();
  };
  const onVisible = (): void => {
    if (document.visibilityState === 'visible' && timer != null) beat();
  };
  function stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
    removeEventListener('pagehide', onHide);
    removeEventListener('pageshow', onShow);
    document.removeEventListener('visibilitychange', onVisible);
  }
  timer = setInterval(beat, intervalMs);
  addEventListener('pagehide', onHide);
  addEventListener('pageshow', onShow);
  document.addEventListener('visibilitychange', onVisible);
  beat();
  return stop;
}
