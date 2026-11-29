// 概況の「どこで効くか」: 工程(使ったツールから決めるもの)ごとの依頼・実働・AI の費用・詰まり・次の依頼で直し、と、
// 依頼ごとの LLM の判定があれば「普段の工程」ごとの採用。絞り込み後のセッションで集計し直す(既存の turnAggregate・verdictAggregate を使う)。
// 推定人手工数はセッション単位の値で依頼に割り振れないので、ここでは出さない
import { MISMATCHES, PHASE_LABEL, PHASES, type Mismatch, type Phase } from '../shared/turns.ts';
import { COMPARE_MIN_TURNS } from './compare.ts';
import { aiuOfNano, usdOfAiu } from './cost.ts';
import { inPhaseRange } from './main-phase.ts';
import { turnAggregate, type TurnTuple } from './turns.ts';
import { questionDecided, VERDICT_RATE_MIN_TURNS, verdictRate, workDecided, type VerdictAggregate } from './verdicts.ts';

export interface PhaseValueRow {
  phase: Phase;
  label: string;
  turns: number;
  /** 依頼の数の、全体に占める割合(0〜1) */
  turnShare: number;
  activeMs: number;
  /** 実働の、全体に占める割合(0〜1。全体の実働が 0 なら null) */
  activeShare: number | null;
  /** AIU の記録がある依頼の数(費用はその依頼だけの和) */
  aiuTurns: number;
  /** AIU の記録がある依頼の AI の費用(USD の目安)。記録のある依頼が無ければ null */
  usd: number | null;
  stuck: number;
  /** 詰まりのあった依頼の割合。依頼が COMPARE_MIN_TURNS に届かなければ null */
  stuckRate: number | null;
  followedByFix: number;
  withNext: number;
  /** 次の依頼で直し・差し戻しの割合(分母は次の依頼があった依頼)。分母が COMPARE_MIN_TURNS に届かなければ null */
  fixRate: number | null;
}

export interface PhaseValue {
  rows: PhaseValueRow[];
  total: Omit<PhaseValueRow, 'phase' | 'label' | 'turnShare' | 'activeShare'>;
  /** 依頼ごとの記録があるセッション */
  sessions: number;
  /** 依頼があるのに依頼ごとの記録が無いセッション */
  sessionsWithoutTurns: number;
  /** 工程の番号が範囲外で数えなかった依頼(主な工程と同じく捨てる) */
  dropped: number;
  /** 割合を出す下限(COMPARE_MIN_TURNS) */
  min: number;
}

const rate = (part: number, whole: number): number | null => (whole >= COMPARE_MIN_TURNS && whole > 0 ? part / whole : null);

/** 工程ごとの行(依頼のある工程だけ、PHASES の順)。工程の番号が範囲外の依頼は、どの工程にも合計にも入れない */
export function phaseValue(input: readonly { turns: number; turnRows?: TurnTuple[] }[]): PhaseValue {
  let dropped = 0;
  const sessions = input.map((s) => {
    const rows = s.turnRows ?? [];
    const kept = rows.filter(inPhaseRange);
    dropped += rows.length - kept.length;
    return kept.length === rows.length ? s : { ...s, turnRows: kept };
  });
  const agg = turnAggregate(sessions);
  // AIU の記録がある依頼の数(TurnBucket は記録の無い依頼の AIU を 0 として足すので、記録の有無を別に数える)
  const aiuTurns = Object.fromEntries(PHASES.map((p) => [p, 0])) as Record<Phase, number>;
  for (const s of sessions) for (const x of s.turnRows ?? []) if (x[12] != null) aiuTurns[PHASES[x[0]]]++;
  const usdOf = (nano: number, n: number): number | null => (n > 0 ? usdOfAiu(aiuOfNano(nano)) : null);
  const totalActive = agg.total.activeMs;
  const rows = PHASES.filter((p) => agg.byPhase[p].turns > 0).map((p): PhaseValueRow => {
    const b = agg.byPhase[p];
    return {
      phase: p,
      label: PHASE_LABEL[p],
      turns: b.turns,
      turnShare: agg.turns > 0 ? b.turns / agg.turns : 0,
      activeMs: b.activeMs,
      activeShare: totalActive > 0 ? b.activeMs / totalActive : null,
      aiuTurns: aiuTurns[p],
      usd: usdOf(b.nanoAiu, aiuTurns[p]),
      stuck: b.stuck,
      stuckRate: rate(b.stuck, b.turns),
      followedByFix: b.followedByFix,
      withNext: b.withNext,
      fixRate: rate(b.followedByFix, b.withNext),
    };
  });
  const t = agg.total;
  const allAiu = PHASES.reduce((n, p) => n + aiuTurns[p], 0);
  return {
    rows,
    total: { turns: t.turns, activeMs: t.activeMs, aiuTurns: allAiu, usd: usdOf(t.nanoAiu, allAiu), stuck: t.stuck, stuckRate: rate(t.stuck, t.turns), followedByFix: t.followedByFix, withNext: t.withNext, fixRate: rate(t.followedByFix, t.withNext) },
    sessions: agg.sessions,
    sessionsWithoutTurns: agg.sessionsWithoutTurns,
    dropped,
    min: COMPARE_MIN_TURNS,
  };
}

/** 「普段の工程」ごとの採用の行(LLM の判定。判定した依頼のある工程だけ) */
export interface UsualPhaseRow {
  name: string;
  judged: number;
  workDecided: number;
  /** そのまま採用 ÷ 判定できた作業の依頼(分母が VERDICT_RATE_MIN_TURNS に届かなければ null) */
  adoptRate: number | null;
  questionDecided: number;
  /** 役に立った ÷ 判定できた質問(分母が VERDICT_RATE_MIN_TURNS に届かなければ null) */
  helpfulRate: number | null;
  /** いちばん多い合わなかった点(同じ数なら MISMATCHES の順)。判定した依頼が VERDICT_RATE_MIN_TURNS に届かない・1 件も無ければ null */
  topMismatch: { key: Mismatch; count: number } | null;
}

export function usualPhaseRows(v: VerdictAggregate): UsualPhaseRow[] {
  return v.phases
    .map((name, i) => ({ name, c: v.byPhase[i] }))
    .filter((r) => r.c && r.c.judged > 0)
    .map(({ name, c }) => {
      const wd = workDecided(c);
      const qd = questionDecided(c);
      let top: UsualPhaseRow['topMismatch'] = null;
      if (c.judged >= VERDICT_RATE_MIN_TURNS) for (const m of MISMATCHES) if (c.byMismatch[m] > 0 && (!top || c.byMismatch[m] > top.count)) top = { key: m, count: c.byMismatch[m] };
      return { name, judged: c.judged, workDecided: wd, adoptRate: verdictRate(c.byOutcome.as_is, wd), questionDecided: qd, helpfulRate: verdictRate(c.byOutcome.helpful, qd), topMismatch: top };
    });
}
