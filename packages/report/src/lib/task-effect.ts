// 概況の「効いているか」をタスク単位で出すかと、タスク単位のときの費用・品質の母集団。
// タスクの値(比・3 つの時間)は集計(Rust の tasks::view)が決めたもので、ここでは数え直さない。
// 費用と残存はセッションの値なので、比べられる完了タスクに紐づいたセッションを、タスクの工数と同じ等分(countedTaskIds の数で割る)で集める。
// どれも集計したときのタスクの記録から決まり、上の絞り込みに従わない(タスクの節と同じ)
import { costPerHumanHour, costTally, ratioBaseSessions, type CostPerHour, type CostTally } from './cost.ts';
import { keptSummary, type KeptSummary } from './retention.ts';
import { linkTaskIds } from './tasks.ts';
import type { SessionSummary, TaskLinkView, TasksReport } from './types.ts';
import { VERDICT_RATE_MIN_TURNS } from './verdicts.ts';

/**
 * タスク単位で出すか。出すのは、タスクの記録があり、比べられる完了タスクが下限(summary.ratioMin)以上で、比が出ているとき。
 * 出さないときの理由: none = タスクの記録が無い、few = 比べられる完了タスクが下限に届かない、noRatio = 下限には届いたが比が無い(AI を使った場合の工数が 0)
 */
export type TaskEffectState = { mode: 'tasks'; included: number; linked: number; ratio: number } | { mode: 'sessions'; why: 'none' | 'few' | 'noRatio'; included: number; linked: number; min: number };

export function taskEffectState(tasks: TasksReport | null | undefined): TaskEffectState {
  if (!tasks) return { mode: 'sessions', why: 'none', included: 0, linked: 0, min: 0 };
  const s = tasks.summary;
  const linked = s.tasks;
  if (s.included < s.ratioMin) return { mode: 'sessions', why: 'few', included: s.included, linked, min: s.ratioMin };
  if (s.ratio == null) return { mode: 'sessions', why: 'noRatio', included: s.included, linked, min: s.ratioMin };
  return { mode: 'tasks', included: s.included, linked, ratio: s.ratio };
}

/** 工数を数えるタスク(countedTaskIds。古い埋め込みには無いので、紐づいたタスクで代える) */
function countedOf(l: TaskLinkView): readonly string[] {
  return l.countedTaskIds ?? linkTaskIds(l);
}

/**
 * セッションの重み: そのセッションの工数を数えるタスク(countedTaskIds)のうち、比べられる完了タスクの数 ÷ 工数を数えるタスクの数。
 * タスクの工数と同じ等分(2 つのタスクに数えるセッションで、比べられるのが 1 つなら 1/2)。紐づけが無い・比べられるタスクに数えないなら 0
 */
export function comparableShare(tasks: Pick<TasksReport, 'items' | 'links'>): (s: { id: string }) => number {
  const comparable = new Set(tasks.items.filter((t) => t.comparable).map((t) => t.id));
  return (s) => {
    const l = tasks.links[s.id];
    if (!l) return 0;
    const counted = countedOf(l);
    if (!counted.length) return 0;
    return counted.filter((id) => comparable.has(id)).length / counted.length;
  };
}

/**
 * 比べられる完了タスクの、依頼ごとの判定(LLM の推定)の合計: 直し(中身・体裁)+ 不採用 ÷ 判定できた作業の依頼。
 * タスクごとの判定(Rust の tasks::extras。紐づいたセッションを等分せずに数える)を足すので、いくつかの比べられるタスクに紐づいたセッションの依頼は、それぞれのタスクに入る。
 * 分母が summary.verdictMin(無ければ VERDICT_RATE_MIN_TURNS)に届かなければ割合は null
 */
export interface TaskQuality {
  /** 判定のある比べられる完了タスクの数 */
  tasks: number;
  fix: number;
  rejected: number;
  workDecided: number;
  rate: number | null;
  min: number;
}

/**
 * 主役の枠の費用。タスクが主役のときは、比べられる完了タスクに紐づいたセッション(全セッションから。絞り込みに従わない)の AIU を、
 * タスクの工数と同じ等分の重みで足す。セッションが主役のときは、比と同じ母集団(表示中のうち、合計に入れる推定と実働の記録の両方があるセッション)の AIU
 */
export interface EffectCost {
  mode: 'tasks' | 'sessions';
  tally: CostTally;
  perHour: CostPerHour;
}

export function effectCost(state: TaskEffectState, shown: readonly SessionSummary[], all: readonly SessionSummary[], tasks: TasksReport | null | undefined): EffectCost {
  if (state.mode === 'tasks' && tasks) {
    const share = comparableShare(tasks);
    return { mode: 'tasks', tally: costTally(all, share), perHour: costPerHumanHour(all, share) };
  }
  const base = ratioBaseSessions(shown);
  return { mode: 'sessions', tally: costTally(base), perHour: costPerHumanHour(base) };
}

/** 比べられる完了タスクに紐づいたセッション(工数を数えるタスクに比べられるタスクがあるもの)の、AI の変更の残存 */
export function taskRetention(tasks: Pick<TasksReport, 'items' | 'links'>, all: readonly SessionSummary[]): KeptSummary {
  const share = comparableShare(tasks);
  return keptSummary(all.filter((s) => share(s) > 0));
}

export function taskQuality(tasks: Pick<TasksReport, 'items' | 'summary'>): TaskQuality {
  const min = tasks.summary.verdictMin ?? VERDICT_RATE_MIN_TURNS;
  const q: TaskQuality = { tasks: 0, fix: 0, rejected: 0, workDecided: 0, rate: null, min };
  for (const t of tasks.items) {
    if (!t.comparable || !t.verdicts) continue;
    q.tasks++;
    q.fix += t.verdicts.fix;
    q.rejected += t.verdicts.rejected;
    q.workDecided += t.verdicts.workDecided;
  }
  q.rate = q.workDecided >= min && q.workDecided > 0 ? (q.fix + q.rejected) / q.workDecided : null;
  return q;
}
