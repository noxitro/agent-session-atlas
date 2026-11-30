// 概況の「効いているか」をタスク単位で出すかと、タスク単位のときの比・幅・費用・成果の扱い・残存の母集団。
// タスクの値(タスクごとの推定人手工数・AI の実働)は集計(Rust の tasks::metrics)が決めたもので、ここでは数え直さない。
// 主役の組(推定人手工数と AI の実働の 2 つの時間)と、その下の比(セッション単位と同じ物差しの「推定人手工数 ÷ AI の実働」)を、比べられる完了タスクの合計どうしで出す
// (タスクの所要(開始〜完了の経過)は待ち・並行を含み工数ではないので、比に入れない)。
// 比の幅・費用・残存はセッションの値なので、比べられる完了タスクに紐づいたセッションを、タスクの工数と同じ等分(countedTaskIds の数で割る)で集める。
// どれも集計したときのタスクの記録から決まり、上の絞り込みに従わない(タスクの節と同じ)
import { isLowConfidence, type Bucket } from './aggregate.ts';
import { costPerHumanHour, costTally, ratioBaseSessions, type CostPerHour, type CostTally } from './cost.ts';
import { EFFORT_RATIO_MIN_SESSIONS, effortRatioRange, gatedEffortRatio, shortActive, shortRatio } from './effort-ratio.ts';
import { int, percent } from './format.ts';
import { keptSummary, type KeptSummary } from './retention.ts';
import { linkTaskIds } from './tasks.ts';
import type { SessionSummary, TaskLinkView, TaskRow, TasksReport } from './types.ts';
import { verdictAggregate, VERDICT_RATE_MIN_TURNS, workDecided } from './verdicts.ts';

const H = 3_600_000;

/** タスク単位の比に使うセッションの項目 */
type TaskSession = Pick<SessionSummary, 'id' | 'activeMs' | 'judgment'>;

/** 工数を数えるタスク(countedTaskIds。古い埋め込みには無いので、紐づいたタスクで代える) */
function countedOf(l: TaskLinkView): readonly string[] {
  return l.countedTaskIds ?? linkTaskIds(l);
}

/** タスク → そのタスクに工数を数えるセッションと、そのセッションの数えるタスクの数(等分の k) */
function countedSessions(links: TasksReport['links']): Map<string, { sid: string; k: number }[]> {
  const by = new Map<string, { sid: string; k: number }[]>();
  for (const [sid, l] of Object.entries(links)) {
    const counted = [...new Set(countedOf(l))];
    for (const id of counted) {
      const xs = by.get(id) ?? by.set(id, []).get(id)!;
      xs.push({ sid, k: counted.length });
    }
  }
  return by;
}

/**
 * タスク単位の比(推定人手工数 ÷ AI の実働)の母集団と値。
 * - 比べられる完了タスク(N)のうち、工数を数えるセッションのすべてに実働の記録があるタスク(K)だけで数える
 *   (セッション単位の比の母集団と同じ決まり。実働の記録が無いセッションは AI の実働に 0 として入るので、その推定を分子に入れると比が膨らむ)。
 * - 推定人手工数・AI の実働は、タスクごとの値(集計の humanHours・aiActiveMs)を K のタスクで足したもの(K = N なら summary の値と同じ)。
 * - sessions は、K のタスクに工数を数えるセッションのうち、推定(確信度の低いものを除く)と実働の記録の両方があるもの(セッション単位の比の母集団と同じ決まり)の数。
 *   1 つのセッションをいくつかのタスクに等分するので、タスクの数が下限に届いても、推定を出したセッションは数件しか無いことがある(その数件の推定で比が決まる)。
 *   重なりは 1 件に数える
 * - 幅は、K のタスクに数えるセッションの推定の幅(low・high)を、タスクの工数と同じ決まり(countedTaskIds の数で等分。判定なしと確信度の低い推定は入れない)で足したもの。
 *   セッションの推定から足した値がタスクの集計の推定人手工数と合わない(判定を取り込み直したなど)か、幅の記録が無い推定があれば、幅は出さない(rangeWhy)
 */
export interface TaskRatio {
  /** 比べられる完了タスク(N) */
  included: number;
  /** そのうち、工数を数えるセッションのすべてに実働の記録があるタスク(K) */
  base: number;
  /** K のタスクの id */
  baseIds: ReadonlySet<string>;
  /** K のタスクに数える、推定と実働の記録の両方があるセッションの数(重ならない数) */
  sessions: number;
  /** K のタスクの推定人手工数(時間)と AI の実働(ミリ秒)の合計 */
  hours: number;
  activeMs: number;
  /** K のタスクの推定の幅の下端・上端(時間)。そろえられなければ null */
  low: number | null;
  high: number | null;
  /** 幅を出さない理由(noRange: 幅の記録が無い推定がある、mismatch: セッションの推定とタスクの集計が合わない)。出すときは null */
  rangeWhy: 'noRange' | 'mismatch' | null;
}

/**
 * タスク 1 件の推定の幅(下端・上端。時間): このタスクに数えるセッションの推定の幅を、タスクの工数と同じ等分(countedTaskIds の数で割る。
 * 判定なしと確信度の低い推定は入れない)で足したもの。taskRatio の幅と同じ決まりで、タスクの詳細ページ(Rust の task_page)も同じ足し方をする。
 * 推定の無いタスク、幅の記録が無い推定がある、足した推定がタスクの集計の推定人手工数と合わないときは null
 */
export function taskRowRange(t: Pick<TaskRow, 'id' | 'humanHours'>, tasks: Pick<TasksReport, 'links'>, all: readonly TaskSession[]): { low: number; high: number } | null {
  const byId = new Map(all.map((s) => [s.id, s]));
  let h = 0;
  let low = 0;
  let high = 0;
  let n = 0;
  for (const x of countedSessions(tasks.links).get(t.id) ?? []) {
    const j = byId.get(x.sid)?.judgment;
    if (j?.hours == null || isLowConfidence(j)) continue;
    if (j.low == null || j.high == null) return null;
    n++;
    h += j.hours / x.k;
    low += j.low / x.k;
    high += j.high / x.k;
  }
  if (n === 0 || Math.abs(h - t.humanHours) > 1e-6 * Math.max(1, Math.abs(t.humanHours))) return null;
  return { low, high };
}

export function taskRatio(tasks: Pick<TasksReport, 'items' | 'links'>, all: readonly TaskSession[]): TaskRatio {
  const byId = new Map(all.map((s) => [s.id, s]));
  const counted = countedSessions(tasks.links);
  const comparable = tasks.items.filter((t) => t.comparable);
  const baseIds = new Set<string>();
  const baseSessions = new Set<string>();
  let hours = 0;
  let activeMs = 0;
  let low = 0;
  let high = 0;
  let rangeWhy: TaskRatio['rangeWhy'] = null;
  for (const t of comparable) {
    const xs = counted.get(t.id) ?? [];
    if (!xs.length || !xs.every((x) => byId.get(x.sid)?.activeMs != null)) continue;
    baseIds.add(t.id);
    hours += t.humanHours;
    activeMs += t.aiActiveMs;
    // 幅: タスクの工数と同じ決まりで、セッションの推定を等分して足す
    let h = 0;
    for (const x of xs) {
      const s = byId.get(x.sid);
      if (s && ratioBaseSessions([s]).length) baseSessions.add(x.sid);
      const j = s?.judgment;
      if (j?.hours == null || isLowConfidence(j)) continue;
      h += j.hours / x.k;
      if (j.low == null || j.high == null) {
        rangeWhy ??= 'noRange';
        continue;
      }
      low += j.low / x.k;
      high += j.high / x.k;
    }
    if (Math.abs(h - t.humanHours) > 1e-6 * Math.max(1, Math.abs(t.humanHours))) rangeWhy ??= 'mismatch';
  }
  const ok = rangeWhy == null && baseIds.size > 0;
  return { included: comparable.length, base: baseIds.size, baseIds, sessions: baseSessions.size, hours, activeMs, low: ok ? low : null, high: ok ? high : null, rangeWhy: baseIds.size > 0 ? rangeWhy : null };
}

/**
 * タスク単位で出すか。出すのは、タスクの記録があり、比べられる完了タスク(N)が下限(summary.ratioMin)以上で、
 * そのうち実働の記録がそろったタスク(K)も下限以上で、K のタスクに数える推定と実働の記録の両方があるセッション(重ならない数)が
 * セッション単位の比と同じ下限(EFFORT_RATIO_MIN_SESSIONS)以上で、AI の実働が 0 でないとき。
 * 出さないときの理由: none = タスクの記録が無い、few = 比べられる完了タスクが下限に届かない、
 * fewActive = 実働の記録がそろったタスクが下限に届かない、fewSessions = K のタスクに数えるセッションが下限に届かない、
 * noRatio = AI の実働の合計が 0。
 * sessions(K のタスクに数えるセッションの数)は taskRatio を数えたときだけ(none・few は null)。sessionMin はそのセッションの下限
 */
export type TaskEffectState =
  | ({ mode: 'tasks'; linked: number; min: number; sessionMin: number; ratio: number; range: { low: number; high: number } | null; workMs: number } & TaskRatio)
  | { mode: 'sessions'; why: 'none' | 'few' | 'fewActive' | 'fewSessions' | 'noRatio'; included: number; base: number; sessions: number | null; linked: number; min: number; sessionMin: number };

export function taskEffectState(tasks: TasksReport | null | undefined, all: readonly TaskSession[] = []): TaskEffectState {
  const sessionMin = EFFORT_RATIO_MIN_SESSIONS;
  if (!tasks) return { mode: 'sessions', why: 'none', included: 0, base: 0, sessions: null, linked: 0, min: 0, sessionMin };
  const s = tasks.summary;
  const linked = s.tasks;
  const min = s.ratioMin;
  if (s.included < min) return { mode: 'sessions', why: 'few', included: s.included, base: 0, sessions: null, linked, min, sessionMin };
  const r = taskRatio(tasks, all);
  const off = (why: 'fewActive' | 'fewSessions' | 'noRatio'): TaskEffectState => ({ mode: 'sessions', why, included: s.included, base: r.base, sessions: r.sessions, linked, min, sessionMin });
  if (r.base < min) return off('fewActive');
  if (r.sessions < sessionMin) return off('fewSessions');
  if (!(r.activeMs > 0)) return off('noRatio');
  const ah = r.activeMs / H;
  const range = r.low != null && r.high != null ? { low: r.low / ah, high: r.high / ah } : null;
  return { mode: 'tasks', ...r, linked, min, sessionMin, ratio: r.hours / ah, range, workMs: s.workMs };
}

/**
 * 主役の組(2 つの時間)の値。比と同じ母集団で数え、比は組の下の小さな 1 行に出す。
 * - tasks: 実働の記録がそろった比べられる完了タスク(K)の推定人手工数・幅と AI の実働の合計(比・比の幅と同じ値)
 * - sessions: 推定と実働の記録の両方があるセッション(集計の ratioBase)の推定人手工数・幅と AI の実働の合計(比を出すときだけ)
 * - shown: 比を出さない(未判定・判定済みが無い・下限未満など)。人手の推定は出さず、AI の実働は判定の有無に関わらず表示中の全セッションの合計
 *   (実働の記録があるものだけ。記録が 1 件も無ければ null)
 * short は、比を出すときに AI の実働が時間の書き方で 1 時間に届かない(分・秒で書く)か(effort-ratio.ts の shortActive)。
 * n は 2 つの時間を数えた母集団の数(tasks: K のタスク、sessions: 比の母集団のセッション、shown: 実働の記録がある表示中のセッション)
 */
export interface EffectTimes {
  base: 'tasks' | 'sessions' | 'shown';
  human: { hours: number; low: number | null; high: number | null } | null;
  /** AI の実働(ミリ秒) */
  aiMs: number | null;
  ratio: number | null;
  range: { low: number; high: number } | null;
  short: boolean;
  n: number;
}

type TimesBucket = Pick<Bucket, 'humanSessions' | 'ratioBase' | 'activeMs' | 'sessionsWithActive'>;

export function effectTimes(state: TaskEffectState, o: TimesBucket, judged: boolean): EffectTimes {
  if (state.mode === 'tasks') {
    return { base: 'tasks', human: { hours: state.hours, low: state.low, high: state.high }, aiMs: state.activeMs, ratio: state.ratio, range: state.range, short: shortActive(state.activeMs / H), n: state.base };
  }
  const g = gatedEffortRatio(o);
  if (judged && g.ratio != null) {
    const rb = o.ratioBase;
    return { base: 'sessions', human: { hours: rb.hours, low: rb.low, high: rb.high }, aiMs: rb.activeMs, ratio: g.ratio, range: effortRatioRange(o), short: shortRatio(o), n: rb.sessions };
  }
  return { base: 'shown', human: null, aiMs: o.sessionsWithActive > 0 ? o.activeMs : null, ratio: null, range: null, short: false, n: o.sessionsWithActive };
}

/** 主役の組の下の共通の 1 行の後半(推定の値を出すときだけ)。詳しい限定の文(人が付き添った時間などを含まない)は「読み方」に置く */
export const EFFECT_ESTIMATE_NOTE = 'LLM の推定で、削減量ではなく目安です';

/** LLM の推定の比の行の項目名。申告の比の行と並べるとき(と、タスクのタブの要約・タスクの詳細ページ)は、どちらの比かを言葉で分ける */
export const EFFECT_RATIO_LABEL = '推定人手工数 ÷ AI の実働';
export const EFFECT_RATIO_LABEL_QUALIFIED = '推定人手工数(LLM の推定)÷ AI の実働(記録)';
/** 申告どうしの比の行の項目名 */
export const EFFECT_REPORTED_RATIO_LABEL = '推定人手工数(申告)÷ 実稼働時間(申告)';
/**
 * 主役の組の時間の項目名(概況の「効いているか」・タスクのタブの要約・タスクの詳細ページ(Rust の effort_ratio::EFFECT_TIME_LABELS)で同じ。parity で比べる)。
 * 申告の 2 つは、申告があるときだけ並べる
 */
export const EFFECT_TIME_LABELS = {
  reportedHuman: '人手でやった場合(申告)',
  human: '人手でやった場合(LLM の推定)',
  reportedActual: 'AI を使って終えるまで(申告)',
  ai: 'AI が動いた時間(記録)',
} as const;

/**
 * 主役の組(2 つの時間)の下に 1 回だけ置く、何の合計かの句(「。」なし)。人手と AI は同じ母集団なので、値ごとに繰り返さない。
 * AI が動いた時間が、同じ画面の「規模と推移」の実働時間(表示中の全セッション)と違って見えるとき、どの母集団の値かを数字の近くで読めるように。
 * - tasks: 「比べられる完了タスク n 件の合計」(実働の記録がそろったタスク K が N より少なければ「実働の記録がそろった比べられる完了タスク k 件(n 件のうち)の合計」)
 * - sessions: 「推定のある n セッション(表示中の x%)の合計」(推定と実働の記録の両方があるセッション。割合は件数で)
 * - shown(比を出さない): 「AI が動いた時間は、表示中の全 s セッションの合計」(規模と推移の実働時間と同じ母集団。実働の記録が無いものは除いた数を添える)
 */
export function effectTimesScopeText(t: Pick<EffectTimes, 'base' | 'n'>, ctx: { shown: number; included?: number }): string {
  if (t.base === 'tasks') {
    const n = ctx.included ?? t.n;
    return t.n < n ? `実働の記録がそろった比べられる完了タスク ${int(t.n)} 件(${int(n)} 件のうち)の合計` : `比べられる完了タスク ${int(t.n)} 件の合計`;
  }
  if (t.base === 'sessions') return `推定のある ${int(t.n)} セッション(表示中の ${percent(t.n, ctx.shown)})の合計`;
  if (t.n === 0) return `表示中の ${int(ctx.shown)} セッションには、実働の記録がありません`;
  const off = ctx.shown - t.n;
  return `AI が動いた時間は、表示中の全 ${int(ctx.shown)} セッションの合計${off > 0 ? `(実働の記録が無い ${int(off)} セッションは除く)` : ''}`;
}

/** K のタスクに数えるセッションが下限に届かないときの 1 文(「。」なし。主役の枠の案内と信じてよいかの注意で同じ言葉) */
export function taskSessionsFewText(t: { sessions: number | null; sessionMin: number }): string {
  return `比べられる完了タスクに数えるセッション(推定と実働の記録の両方があるもの)が ${int(t.sessions ?? 0)} 件で、下限 ${int(t.sessionMin)} 件に届きません`;
}

/** タスク単位の幅を出さないときの 1 文 */
export function taskRangeWhyText(why: TaskRatio['rangeWhy']): string {
  if (why === 'noRange') return '幅は出していません(推定の幅の記録が無い推定があるため)';
  if (why === 'mismatch') return '幅は出していません(セッションの推定から足した値が、タスクの集計の推定人手工数と合わないため。集計し直すとそろいます)';
  return '';
}

/**
 * セッションの重み: そのセッションの工数を数えるタスク(countedTaskIds)のうち、ids に入るタスクの数 ÷ 工数を数えるタスクの数。
 * タスクの工数と同じ等分(2 つのタスクに数えるセッションで、入るのが 1 つなら 1/2)。紐づけが無い・入るタスクに数えないなら 0
 */
function shareOf(tasks: Pick<TasksReport, 'links'>, ids: ReadonlySet<string>): (s: { id: string }) => number {
  return (s) => {
    const l = tasks.links[s.id];
    if (!l) return 0;
    const counted = [...new Set(countedOf(l))];
    if (!counted.length) return 0;
    return counted.filter((id) => ids.has(id)).length / counted.length;
  };
}

/** セッションが紐づいたタスクのどれかに数えるセッションの重み(数えるタスクが一覧にあれば 1。タスクの値を足した全体と同じ) */
export function linkedShare(tasks: Pick<TasksReport, 'items' | 'links'>): (s: { id: string }) => number {
  return shareOf(tasks, new Set(tasks.items.map((t) => t.id)));
}

/**
 * タスクのタブの要約で、タスク単位の 2 つの時間と比を出さないときの 1 文(「。」なし。概況の「効いているか」がセッションの単位にする理由と同じ件数と下限)。
 * タスク単位で出すとき・タスクの記録が無いときは空
 */
export function taskTabWhyText(st: TaskEffectState): string {
  if (st.mode === 'tasks' || st.why === 'none') return '';
  const tail = '人手の推定と比は出していません';
  if (st.why === 'few') return `比べられる完了タスクが ${int(st.included)} 件で、下限 ${int(st.min)} 件に届かないので、${tail}`;
  if (st.why === 'fewActive') return `比べられる完了タスク ${int(st.included)} 件のうち、紐づいたセッションのすべてに実働の記録があるものが ${int(st.base)} 件で、下限 ${int(st.min)} 件に届かないので、${tail}`;
  if (st.why === 'fewSessions') return `${taskSessionsFewText(st)}。数件のセッションの推定で比が決まるので、${tail}`;
  return `比べられる完了タスクの AI の実働の合計が 0 なので、${tail}`;
}

/** 比べられる完了タスクに数えるセッションの重み(タスクの工数と同じ等分) */
export function comparableShare(tasks: Pick<TasksReport, 'items' | 'links'>): (s: { id: string }) => number {
  return shareOf(tasks, new Set(tasks.items.filter((t) => t.comparable).map((t) => t.id)));
}

/**
 * 主役の枠の費用。
 * - tally(費用の主の額): タスクが主役のときは、比べられる完了タスクに紐づいたセッション(全セッションから。絞り込みに従わない)の AIU を、
 *   タスクの工数と同じ等分の重みで足す。セッションが主役のときは、表示中のセッション全体のうち AIU の記録がある分の合計。
 * - perHour(推定人手 1 時間あたりの AI の費用): 比の母集団で数える。タスクが主役なら実働の記録がそろったタスク(K)に数えるセッションを等分で、
 *   セッションが主役なら、推定と実働の記録の両方があるセッション(集計の ratioBase と同じ)
 */
export interface EffectCost {
  mode: 'tasks' | 'sessions';
  tally: CostTally;
  perHour: CostPerHour;
  /** 比の母集団の数(perHour を数えた母集団。タスクならタスクの数、セッションならセッションの数) */
  base: number;
}

export function effectCost(state: TaskEffectState, shown: readonly SessionSummary[], all: readonly SessionSummary[], tasks: TasksReport | null | undefined): EffectCost {
  if (state.mode === 'tasks' && tasks) {
    return { mode: 'tasks', tally: costTally(all, comparableShare(tasks)), perHour: costPerHumanHour(all, shareOf(tasks, state.baseIds)), base: state.base };
  }
  const base = ratioBaseSessions(shown);
  return { mode: 'sessions', tally: costTally(shown), perHour: costPerHumanHour(base), base: base.length };
}

/** 比べられる完了タスクに紐づいたセッション(工数を数えるタスクに比べられるタスクがあるもの)の、AI の変更の残存 */
export function taskRetention(tasks: Pick<TasksReport, 'items' | 'links'>, all: readonly SessionSummary[]): KeptSummary {
  const share = comparableShare(tasks);
  return keptSummary(all.filter((s) => share(s) > 0));
}

/**
 * 比べられる完了タスクに紐づいたセッションの、依頼ごとの判定(LLM の推定)の合計: 直し(中身・体裁)+ 不採用 ÷ 判定できた作業の依頼。
 * セッションごとに 1 回だけ数える(いくつかの比べられるタスクに紐づいたセッションの依頼を、タスクごとに重ねて足さない)。
 * 分母が summary.verdictMin(無ければ VERDICT_RATE_MIN_TURNS)に届かなければ割合は null
 */
export interface TaskQuality {
  /** 比べられる完了タスクに紐づいたセッション */
  sessions: number;
  /** そのうち、判定した依頼があるセッション */
  judgedSessions: number;
  fix: number;
  rejected: number;
  workDecided: number;
  rate: number | null;
  min: number;
}

export function taskQuality(tasks: Pick<TasksReport, 'items' | 'links' | 'summary'>, all: readonly Pick<SessionSummary, 'id' | 'turnRows' | 'turnVerdicts'>[]): TaskQuality {
  const min = tasks.summary.verdictMin ?? VERDICT_RATE_MIN_TURNS;
  const share = comparableShare(tasks);
  const list = all.filter((s) => share(s) > 0);
  const v = verdictAggregate(list, []);
  const c = v.total.byOutcome;
  const wd = workDecided(v.total);
  const fix = c.fix_content + c.fix_style;
  return { sessions: list.length, judgedSessions: v.sessions, fix, rejected: c.rejected, workDecided: wd, rate: wd >= min && wd > 0 ? (fix + c.rejected) / wd : null, min };
}
