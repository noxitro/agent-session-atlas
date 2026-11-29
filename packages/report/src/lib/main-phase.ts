// セッションの主な工程: 依頼ごとの工程(使ったツールから決めるもの。shared/turns.ts の phaseOf)のうち、実働のいちばん長い工程。
// 概況の「何が効くか」で、工程を選んだときにセッションを絞るのに使う(セッション単位の値を、工程ごとに読めるようにする)。
// LLM は使わない
import { PHASES, type Phase } from '../shared/turns.ts';
import type { TurnTuple } from './turns.ts';

/**
 * 依頼ごとの記録から、主な工程を決める。工程ごとに依頼の実働(記録の無い依頼は 0)を足し、いちばん長い工程。
 * 同じ長さなら依頼の多い工程、それも同じなら PHASES の順(調査 → 計画 → 実装 → 検証 → 運用 → 回答のみ)で先のもの。
 * 依頼の記録が無い・どの依頼にも実働の記録が無い(合計が 0)なら null(主な工程は決まらない)
 */
export function mainPhaseOf(rows: readonly TurnTuple[] | undefined | null): Phase | null {
  if (!rows?.length) return null;
  const ms = PHASES.map(() => 0);
  const n = PHASES.map(() => 0);
  for (const x of rows) {
    const i = x[0];
    if (i < 0 || i >= PHASES.length) continue;
    ms[i] += x[3] ?? 0;
    n[i]++;
  }
  let best = -1;
  for (let i = 0; i < PHASES.length; i++) {
    if (ms[i] <= 0) continue;
    if (best < 0 || ms[i] > ms[best] || (ms[i] === ms[best] && n[i] > n[best])) best = i;
  }
  return best < 0 ? null : PHASES[best];
}

/** 主な工程ごとのセッションの数(PHASES の順。決まらないセッションは none) */
export function mainPhaseCounts(sessions: readonly { turnRows?: TurnTuple[] }[]): { byPhase: Record<Phase, number>; none: number } {
  const byPhase = Object.fromEntries(PHASES.map((p) => [p, 0])) as Record<Phase, number>;
  let none = 0;
  for (const s of sessions) {
    const p = mainPhaseOf(s.turnRows);
    if (p) byPhase[p]++;
    else none++;
  }
  return { byPhase, none };
}
