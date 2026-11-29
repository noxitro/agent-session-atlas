// 概況の「効いているか」をタスク単位で出すかと、タスク単位のときの比・幅・費用・成果の扱い・残存の母集団。
// タスクの値(タスクごとの推定人手工数・AI の実働)は集計(Rust の tasks::metrics)が決めたもので、ここでは数え直さない。
// 主役の比は、セッション単位と同じ物差しの「推定人手工数 ÷ AI の実働」を、比べられる完了タスクの合計どうしで出す
// (タスクの所要(開始〜完了の経過)は待ち・並行を含み工数ではないので、比に入れない)。
// 比の幅・費用・残存はセッションの値なので、比べられる完了タスクに紐づいたセッションを、タスクの工数と同じ等分(countedTaskIds の数で割る)で集める。
// どれも集計したときのタスクの記録から決まり、上の絞り込みに従わない(タスクの節と同じ)
import { isLowConfidence } from './aggregate.ts';
import { costPerHumanHour, costTally, ratioBaseSessions, type CostPerHour, type CostTally } from './cost.ts';
import { int } from './format.ts';
import { keptSummary, type KeptSummary } from './retention.ts';
import { linkTaskIds } from './tasks.ts';
import type { SessionSummary, TaskLinkView, TasksReport } from './types.ts';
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
  /** K のタスクの推定人手工数(時間)と AI の実働(ミリ秒)の合計 */
  hours: number;
  activeMs: number;
  /** K のタスクの推定の幅の下端・上端(時間)。そろえられなければ null */
  low: number | null;
  high: number | null;
  /** 幅を出さない理由(noRange: 幅の記録が無い推定がある、mismatch: セッションの推定とタスクの集計が合わない)。出すときは null */
  rangeWhy: 'noRange' | 'mismatch' | null;
}

export function taskRatio(tasks: Pick<TasksReport, 'items' | 'links'>, all: readonly TaskSession[]): TaskRatio {
  const byId = new Map(all.map((s) => [s.id, s]));
  const counted = countedSessions(tasks.links);
  const comparable = tasks.items.filter((t) => t.comparable);
  const baseIds = new Set<string>();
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
      const j = byId.get(x.sid)?.judgment;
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
  return { included: comparable.length, base: baseIds.size, baseIds, hours, activeMs, low: ok ? low : null, high: ok ? high : null, rangeWhy: baseIds.size > 0 ? rangeWhy : null };
}

/**
 * タスク単位で出すか。出すのは、タスクの記録があり、比べられる完了タスク(N)が下限(summary.ratioMin)以上で、
 * そのうち実働の記録がそろったタスク(K)も下限以上で、AI の実働が 0 でないとき。
 * 出さないときの理由: none = タスクの記録が無い、few = 比べられる完了タスクが下限に届かない、
 * fewActive = 実働の記録がそろったタスクが下限に届かない、noRatio = AI の実働の合計が 0
 */
export type TaskEffectState =
  | ({ mode: 'tasks'; linked: number; min: number; ratio: number; range: { low: number; high: number } | null; workMs: number } & TaskRatio)
  | { mode: 'sessions'; why: 'none' | 'few' | 'fewActive' | 'noRatio'; included: number; base: number; linked: number; min: number };

export function taskEffectState(tasks: TasksReport | null | undefined, all: readonly TaskSession[] = []): TaskEffectState {
  if (!tasks) return { mode: 'sessions', why: 'none', included: 0, base: 0, linked: 0, min: 0 };
  const s = tasks.summary;
  const linked = s.tasks;
  const min = s.ratioMin;
  if (s.included < min) return { mode: 'sessions', why: 'few', included: s.included, base: 0, linked, min };
  const r = taskRatio(tasks, all);
  if (r.base < min) return { mode: 'sessions', why: 'fewActive', included: s.included, base: r.base, linked, min };
  if (!(r.activeMs > 0)) return { mode: 'sessions', why: 'noRatio', included: s.included, base: r.base, linked, min };
  const ah = r.activeMs / H;
  const range = r.low != null && r.high != null ? { low: r.low / ah, high: r.high / ah } : null;
  return { mode: 'tasks', ...r, linked, min, ratio: r.hours / ah, range, workMs: s.workMs };
}

/** どのタスクの比かの 1 文(「。」まで)。セッション単位の ratioScopeText と同じ形で、K と N を言い分ける */
export function taskRatioScopeText(t: Pick<TaskRatio, 'included' | 'base'> & { linked: number }): string {
  if (t.base < t.included) return `実働の記録がある ${int(t.base)} 件で比べています(比べられる完了タスク ${int(t.included)} 件のうち。紐づいたセッションのどれかに実働の記録が無いタスクは除外。紐づいたタスクは ${int(t.linked)} 件)。`;
  return `比べられる完了タスク ${int(t.included)} 件の合計どうしで比べています(紐づいたタスク ${int(t.linked)} 件のうち)。`;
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
