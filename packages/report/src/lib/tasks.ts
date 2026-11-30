// 管理ツールのタスクの表示(値は Rust の tasks::view が決めたもの。ここは言葉と単位にするだけで、数え直さない)
import { hoursText } from './effort-ratio.ts';
import { dateTime, dec, int, percent } from './format.ts';
import { REASON_LABEL, type UnattributableReason } from './retention.ts';
import type { ReportedSummary, TaskDoneAtCounts, TaskDoneAtSource, TaskEffect, TaskExcluded, TaskFriction, TaskLinkSource, TaskLinkView, TaskRatioWhy, TaskRow, TaskSummary, TasksReport, TaskVerdicts } from './types.ts';

/** 紐づけのタスクの ID の並び(版 20 の埋め込みの taskId(1 つか null)も 0 か 1 件の並びとして読む) */
export function linkTaskIds(l: Pick<TaskLinkView, 'taskIds'> | { taskId?: string | null; taskIds?: readonly string[] | null }): readonly string[] {
  const x = l as { taskId?: string | null; taskIds?: readonly string[] | null };
  return x.taskIds ?? (x.taskId != null ? [x.taskId] : []);
}

/** セッション一覧の「タスク」の欄に出すタスクの数(超えた分は「+N」にまとめ、全部は title に出す) */
export const TASK_CELL_SHOWN = 2;

export interface TaskCell {
  /** 欄に出すタスク(先頭から TASK_CELL_SHOWN 件)。name は ID と同じなら空。空の並びは「どのタスクでもない」 */
  tasks: { name: string; id: string }[];
  /** 欄に出さなかったタスクの数 */
  more: number;
  /** 紐づけの出所の言葉 */
  source: string;
  /** title に出す文(紐づけの理由と、出しきれなかったときは全部のタスク。1 行ずつ) */
  title: string;
}

/** セッション一覧の「タスク」の欄の中身。紐づけが無ければ null */
export function taskCell(l: TaskLinkView | null | undefined, names: ReadonlyMap<string, string>): TaskCell | null {
  if (!l) return null;
  const all = linkTaskIds(l).map((t) => {
    const name = names.get(t) ?? t;
    return { name: name === t ? '' : name, id: t };
  });
  const lines = [l.reason ? `紐づけの理由: ${l.reason}` : '', ...(all.length > TASK_CELL_SHOWN ? ['タスク:', ...all.map((t) => (t.name ? `${t.name} · ${t.id}` : t.id))] : [])];
  return { tasks: all.slice(0, TASK_CELL_SHOWN), more: Math.max(0, all.length - TASK_CELL_SHOWN), source: LINK_SOURCE_LABEL[l.source] ?? l.source, title: lines.filter(Boolean).join('\n') };
}

/**
 * セッションを「タスク」の欄で並べる: 最初のタスクの名前(無ければ ID)、同じなら ID の順。asc が false なら逆。
 * 同じタスクどうしと、タスクの無いセッション(紐づけなし・どのタスクでもない。どちらの向きでも後ろ)は、
 * tie の順(一覧の既定の並び。渡さなければセッション id の順)
 */
export function sortByTask<T extends { id: string }>(
  rows: readonly T[],
  links: Readonly<Record<string, TaskLinkView>> | null | undefined,
  names: ReadonlyMap<string, string>,
  asc: boolean,
  tie: (a: T, b: T) => number = (a, b) => a.id.localeCompare(b.id),
): T[] {
  const dir = asc ? 1 : -1;
  const keys = new Map<string, [string, string] | null>(
    rows.map((s) => {
      const first = links?.[s.id] ? linkTaskIds(links[s.id])[0] : undefined;
      return [s.id, first == null ? null : [names.get(first) || first, first]];
    }),
  );
  return [...rows].sort((a, b) => {
    const x = keys.get(a.id) ?? null;
    const y = keys.get(b.id) ?? null;
    if (!x || !y) return (x ? -1 : y ? 1 : 0) || tie(a, b);
    return (x[0].localeCompare(y[0], 'ja') || x[1].localeCompare(y[1], 'ja')) * dir || tie(a, b);
  });
}

/** 紐づけの出所(Rust の LinkSource::label と同じ言葉) */
export const LINK_SOURCE_LABEL: Record<TaskLinkSource, string> = { machine: '機械', llm: 'LLM', manual: '手動' };

/** 比べられるタスクから外した理由(Rust の Excluded::label と同じ言葉。並びは理由を決める順) */
export const TASK_EXCLUDED: TaskExcluded[] = ['notDone', 'doneUnobserved', 'afterDone', 'noStart', 'noWorkHours', 'unjudged', 'lowConfidence'];
export const TASK_EXCLUDED_LABEL: Record<TaskExcluded, string> = {
  notDone: '未完了',
  doneUnobserved: '完了の時刻が分からない',
  afterDone: '完了の後に始まったセッション',
  noStart: '開始が分からない',
  noWorkHours: '稼働時間帯に重ならない',
  unjudged: '判定なし',
  lowConfidence: '確度が低い',
};

/** 比べないタスクの理由ごとの数(0 のものは出さない)。例: 未完了 3・判定なし 1。どれも 0 なら空 */
export function taskExcludedText(excluded: Partial<Record<TaskExcluded, number>>): string {
  return TASK_EXCLUDED.filter((k) => (excluded[k] ?? 0) > 0)
    .map((k) => `${TASK_EXCLUDED_LABEL[k]} ${int(excluded[k] ?? 0)}`)
    .join('・');
}

/** 完了の時刻の出所(Rust の DoneAtSource::label と同じ言葉) */
export const DONE_AT_SOURCE_LABEL: Record<TaskDoneAtSource, string> = { recorded: '記録', observed: '観測' };

/**
 * 完了を確認した時刻の表示。日付だけの完了日は、Rust が読んだときの暦の日付の文字(doneDate。"2026-11-20")をそのまま出す
 * (doneAt から日付に戻すと、見る PC の時間帯で 1 日ずれるため)
 */
export function doneAtText(t: Pick<TaskRow, 'doneAt' | 'doneDate'>): string {
  if (t.doneDate) return t.doneDate;
  return dateTime(t.doneAt, '—');
}

/** 完了の時刻の出所ごとの数。例: 完了の時刻は記録 3・観測 1。数が無い(古い埋め込み)か、どちらも 0 なら空 */
export function doneAtSourceText(c: TaskDoneAtCounts | undefined): string {
  if (!c || c.recorded + c.observed === 0) return '';
  return `完了の時刻は記録 ${int(c.recorded)}・観測 ${int(c.observed)}`;
}

/** 「比べられる完了タスク」の欄の注記(セッションが紐づいたタスクの数と、比べないものの理由、比べるものの完了の時刻の出所)。タスクの節と概況の「効いているか」で同じ言い方にする */
export function taskIncludedNote(s: Pick<TaskSummary, 'tasks' | 'excluded' | 'includedSources'>): string {
  const ex = taskExcludedText(s.excluded);
  const src = doneAtSourceText(s.includedSources);
  return `セッションが紐づいたタスク ${int(s.tasks)} 件のうち。${ex ? `比べないもの: ${ex}` : '比べないものはありません'}${src ? `。比べるもののうち、${src}` : ''}`;
}

const DAY = ['', '月', '火', '水', '木', '金', '土', '日'];

/** 稼働時間帯の曜日と時刻(例: 月〜金 9:00〜18:00)。曜日が続いていれば「〜」でつなぐ */
export function workHoursText(w: TasksReport['workHours']): string {
  const days = [...new Set(w.days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const dayText = days.length === 7 ? '毎日' : run ? `${DAY[days[0]]}〜${DAY[days[days.length - 1]]}` : days.map((d) => DAY[d]).join('・');
  const hm = (s: string): string => s.replace(/^0(\d):/, '$1:');
  return `${dayText} ${hm(w.start)}〜${hm(w.end)}`;
}

/** ミリ秒を時間(小数 2 桁まで)に。tasks.csv の時間の列と同じ丸め */
export function msHours(ms: number): string {
  return `${dec(Math.round(ms / 36_000) / 100)} 時間`;
}

/** 時間(小数 2 桁まで) */
export function hours(h: number): string {
  return `${dec(Math.round(h * 100) / 100)} 時間`;
}

/** 摩擦の合計(ツールの失敗・拒否 + 中断 + 文脈圧縮)。記録の無い古い埋め込みは null */
export function frictionTotal(t: Pick<TaskRow, 'friction'>): number | null {
  const f = t.friction;
  return f ? f.toolFailures + f.aborts + f.compactions : null;
}

/** 摩擦の内訳。例: 失敗・拒否 3・中断 1・圧縮 0 */
export function frictionText(f: TaskFriction): string {
  return `失敗・拒否 ${int(f.toolFailures)}・中断 ${int(f.aborts)}・圧縮 ${int(f.compactions)}`;
}

/** 割合(0〜1)を 1 桁の % に。null(分母が下限に届かない)は — */
export function rateText(x: number | null | undefined): string {
  return x == null ? '—' : percent(x, 1);
}

/** 依頼ごとの判定の内訳(数と割合)。例: 直し 2(33.3%)・不採用 1(16.7%)・的外れ 0(—)。確信度の低い判定があれば、その数を後ろに足す */
export function verdictBreakdown(v: TaskVerdicts): string {
  const low = v.lowConfidence ? `・確信度が低い ${int(v.lowConfidence)}(割合に入れない)` : '';
  return `直し ${int(v.fix)}(${rateText(v.fixRate)})・不採用 ${int(v.rejected)}(${rateText(v.rejectedRate)})・的外れ ${int(v.offTarget)}(${rateText(v.offTargetRate)})${low}`;
}

/** タスク 1 件の比を出さない理由の短い言葉(Rust の tasks::metrics::RatioWhy::label と同じ) */
export const TASK_RATIO_WHY_LABEL: Record<TaskRatioWhy, string> = {
  notComparable: '比べられる完了タスクでない',
  noActive: '実働の記録が無いセッションがある',
  fewSessions: '推定と実働の記録があるセッションが下限に届かない',
  zeroActive: 'AI の実働が 0',
};

/** タスク 1 件の比を出さない理由の 1 文(Rust の task_page::ratio_why_text と同じ文)。出すとき・古い埋め込みでは空 */
export function taskRatioWhyText(t: Pick<TaskRow, 'effect' | 'excluded'>, min: number): string {
  const e = t.effect;
  if (!e?.ratioWhy) return '';
  if (e.ratioWhy === 'notComparable') return t.excluded ? `比べられる完了タスクでない(${TASK_EXCLUDED_LABEL[t.excluded]})` : '比べられる完了タスクでない';
  if (e.ratioWhy === 'fewSessions') return `推定と実働の記録があるセッションが ${int(e.ratioSessions)} 件で、下限 ${int(min)} 件に届かない`;
  return TASK_RATIO_WHY_LABEL[e.ratioWhy];
}

/** タスク 1 件の費用の目安の補足(Rust の task_page::cost_scope_text と同じ文) */
export function taskCostScopeText(c: TaskEffect['cost']): string {
  if (c.sessions === 0) return 'セッションがありません';
  return c.withAiu < c.sessions ? `AIU の記録がある ${int(c.withAiu)} / ${int(c.sessions)} セッション分(等分)` : `AIU の記録がある全 ${int(c.sessions)} セッション分(等分)`;
}

/**
 * タスク 1 件の残存の補足(Rust の task_page::kept_scope_text と同じ文)。割合の分母・照合できた / AI の変更があったセッション・
 * 開始時の基準の記録と推定・照合不可の理由別の件数・比べた時点までの日数の中央値を並べる
 */
export function taskKeptScopeText(k: TaskEffect['kept'], min: number): string {
  const scope = `照合できた ${int(k.measured)} / AI の変更があった ${int(k.withAi)} セッション`;
  const reasons = k.unattributable.length ? `。照合不可: ${k.unattributable.map(([r, n]) => `${REASON_LABEL[r as UnattributableReason] ?? r} ${int(n)}`).join('・')}` : '';
  const base = k.measured > 0 ? `。基準は記録 ${int(k.baseline.observed)}・推定 ${int(k.baseline.estimated)}` : '';
  const lag = k.lagMedian != null ? `。比べた時点まで中央値 ${dec(Math.round(k.lagMedian * 10) / 10)} 日` : '';
  if (k.why === 'few') return `${scope}。下限 ${min} 件に届かないので割合なし${base}${reasons}`;
  if (k.why === 'mixed') return `${scope}。比べた版が混ざっているので割合なし${base}${reasons}`;
  if (k.why === 'none') return `照合できたまとまりがありません(AI の変更があった ${int(k.withAi)} セッション)${reasons}`;
  return `残っている(そのまま + 直されて)÷ 照合できた ${int(k.hunks)} まとまり。${scope}${base}${reasons}${lag}`;
}

/**
 * タスクの表の残存の欄に並べる短い行(全文の taskKeptScopeText は欄の title に置く)。並べるものは全文と同じ:
 * 割合の分母、照合できた / AI の変更があったセッション、開始時の基準の記録と推定、割合を出さない理由、照合不可の理由別の件数、日数の中央値
 */
export function taskKeptLines(k: TaskEffect['kept'], min: number): string[] {
  const lines: string[] = [];
  if (k.hunks > 0) lines.push(`残る ${int(k.kept)} / ${int(k.hunks)} まとまり`);
  lines.push(`照合 ${int(k.measured)} / AI の変更 ${int(k.withAi)} セッション`);
  if (k.measured > 0) lines.push(`基準 記録 ${int(k.baseline.observed)}・推定 ${int(k.baseline.estimated)}`);
  if (k.why === 'few') lines.push(`下限 ${int(min)} 件未満で割合なし`);
  if (k.why === 'mixed') lines.push('比べた版が混ざり割合なし');
  if (k.unattributable.length) lines.push(`照合不可: ${k.unattributable.map(([r, n]) => `${REASON_LABEL[r as UnattributableReason] ?? r} ${int(n)}`).join('・')}`);
  if (k.why == null && k.lagMedian != null) lines.push(`比べた時点まで中央値 ${dec(Math.round(k.lagMedian * 10) / 10)} 日`);
  return lines;
}

/** タスクの詳細ページへのリンク(atlas.html から)。ページを書いていない(古い埋め込み・セッションの紐づいていないタスク)なら null */
export function taskPageHref(t: Pick<TaskRow, 'page' | 'sessions'>): string | null {
  return t.page && t.sessions > 0 ? `tasks/${t.page}` : null;
}

/**
 * 申告の時間(管理ツールの XML の推定人手工数・実稼働時間)の欄を出すか: 版 24 からの埋め込みで、セッションの紐づいたタスクのどれかに申告があるとき。
 * 前の版の埋め込み(reported が無い)と、申告を設定していない集計では出さない
 */
export function hasReported(tasks: Pick<TasksReport, 'summary'> | null | undefined): boolean {
  const r = tasks?.summary.reported;
  return !!r && r.withEstimate + r.withActual > 0;
}

/** 浮いた時間(申告)の書き方(Rust の tasks::reported::saved_hours_text と同じ): 0 以上は時間の書き方のまま、負は「−n 時間(実稼働の方が長い)」 */
export function savedHoursText(h: number): string {
  return h < 0 ? `−${hoursText(-h)}(実稼働の方が長い)` : hoursText(h);
}

/** 申告の合計の比を出さない理由の 1 文(「。」なし。Rust の tasks::reported::reported_why_text と同じ)。出すときは空 */
export function reportedWhyText(s: Pick<ReportedSummary, 'ratioWhy' | 'tasks' | 'min'>): string {
  if (s.ratioWhy == null) return '';
  if (s.ratioWhy === 'none') return '推定人手工数と実稼働時間の申告がそろった完了タスクがありません';
  if (s.ratioWhy === 'few') return `申告がそろった完了タスクが ${int(s.tasks)} 件で、下限 ${int(s.min)} 件に届きません`;
  return '実稼働時間(申告)の合計が 0 です';
}

/**
 * 申告の時間の読み方の 1 段落(タスクのタブの要約と概況の「効いているか」の「読み方」で同じ文)。
 * 申告が記録でも LLM の推定でもないこと・2 つの項目名が何か・合計と比を数えるタスク・下限・片方だけのタスクの数・1 つの点数にしないこと
 */
export function reportedDefsText(s: Pick<ReportedSummary, 'min' | 'withEstimate' | 'withActual'>): string {
  return `「申告」の札の値は、作業者が管理ツールに入れた時間で、記録でも LLM の推定でもありません。「人手でやった場合(申告)」は推定人手工数(AI を使わずに人がやった場合の見込み)、「AI を使って終えるまで(申告)」は実稼働時間です。合計と比(推定人手工数(申告)÷ 実稼働時間(申告))と浮いた時間(その差)は、セッションが紐づいた完了タスクのうち、2 つの申告がそろったものだけで数え、そのタスクが下限(${int(s.min)} 件)に届かなければ比を出しません。片方だけのタスクは比べません(推定人手工数の申告 ${int(s.withEstimate)} 件・実稼働時間の申告 ${int(s.withActual)} 件)。申告と LLM の推定は、同じタスクでの合計を並べるだけで、差を 1 つの点数にしません。`;
}

/** 紐づけの出所ごとの数(0 のものは出さない)。例: 機械 2・手動 1 */
export function linkCounts(c: Record<TaskLinkSource, number>): string {
  return (Object.keys(LINK_SOURCE_LABEL) as TaskLinkSource[])
    .filter((k) => c[k] > 0)
    .map((k) => `${LINK_SOURCE_LABEL[k]} ${c[k]}`)
    .join('・');
}
