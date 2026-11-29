// 段階 2: 依頼ごとの LLM 判定(turn-judgments.json)をレポートに載せる形。
// 読みは軽い検証だけ(形の合わない項目は捨てる。正しい形にして書くのは judge の取り込み側)。
// 埋め込みは 1 依頼 1 つの数値の組(VerdictTuple)。判定の理由(note)は HTML 本体に入れず、詳細ページにだけ出す。
import {
  addTurn,
  emptyTurnBucket,
  MISMATCHES,
  OUTCOMES,
  PHASES,
  REQUEST_KINDS,
  type Mismatch,
  type Outcome,
  type Phase,
  type RequestKind,
  type TurnBucket,
} from '../shared/turns.ts';
import { isLowVerdict } from './aggregate.ts';
import { inPhaseRange } from './main-phase.ts';
import { fromTuple, type TurnTuple } from './turns.ts';

export interface TurnVerdict {
  turn: number;
  kind: RequestKind;
  outcome: Outcome;
  mismatch: Mismatch | null;
  phase: string;
  confidence: number;
  note: string;
}

export interface VerdictIndex {
  phases: string[];
  model: string | null;
  ranAt: string | null;
  /** セッション ID → 依頼番号 → 判定 */
  bySession: Map<string, Map<number, TurnVerdict>>;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** turn-judgments.json を読む(形の合わない項目は捨てる) */
export function parseVerdicts(raw: unknown): VerdictIndex | null {
  if (!isObj(raw) || !Array.isArray(raw.phases) || !Array.isArray(raw.items)) return null;
  const phases = raw.phases.filter((x): x is string => typeof x === 'string');
  const bySession = new Map<string, Map<number, TurnVerdict>>();
  for (const it of raw.items) {
    if (!isObj(it) || typeof it.sessionId !== 'string' || typeof it.turn !== 'number') continue;
    if (!(REQUEST_KINDS as readonly unknown[]).includes(it.kind) || !(OUTCOMES as readonly unknown[]).includes(it.outcome) || typeof it.phase !== 'string') continue;
    const v: TurnVerdict = {
      turn: it.turn,
      kind: it.kind as RequestKind,
      outcome: it.outcome as Outcome,
      mismatch: (MISMATCHES as readonly unknown[]).includes(it.mismatch) ? (it.mismatch as Mismatch) : null,
      phase: it.phase,
      confidence: typeof it.confidence === 'number' ? it.confidence : 0,
      note: typeof it.note === 'string' ? it.note : '',
    };
    const m = bySession.get(it.sessionId) ?? bySession.set(it.sessionId, new Map()).get(it.sessionId)!;
    m.set(v.turn, v);
  }
  const j = isObj(raw.judge) ? raw.judge : {};
  return { phases, model: typeof j.model === 'string' ? j.model : null, ranAt: typeof j.ranAt === 'string' ? j.ranAt : null, bySession };
}

/** [依頼番号, 種類, 扱い, 合わなかった点(無ければ null), 普段の工程(phases の番号。無ければ -1), 確信度(0〜100)] */
export type VerdictTuple = [turn: number, kind: number, outcome: number, mismatch: number | null, phase: number, confidence: number];

export function verdictTuples(m: Map<number, TurnVerdict> | undefined, phases: readonly string[]): VerdictTuple[] {
  if (!m) return [];
  return [...m.values()]
    .sort((a, b) => a.turn - b.turn)
    .map((v) => [v.turn, REQUEST_KINDS.indexOf(v.kind), OUTCOMES.indexOf(v.outcome), v.mismatch == null ? null : MISMATCHES.indexOf(v.mismatch), phases.indexOf(v.phase), Math.round(v.confidence * 100)]);
}

/**
 * 扱いの数え方(1 つの工程・種類ごと)。judged は確信度の低い判定も含む判定した依頼の数。
 * lowConfidence はそのうち確信度の低い判定(isLowVerdict)で、byOutcome・byMismatch には入れない(割合の分子と分母から外す)
 */
export interface OutcomeCounts {
  judged: number;
  lowConfidence: number;
  byOutcome: Record<Outcome, number>;
  byMismatch: Record<Mismatch, number>;
  /** 同じ依頼の規則の集計(詰まり・失敗など。確信度の低い判定の依頼も含む) */
  turns: TurnBucket;
}

const emptyCounts = (): OutcomeCounts => ({
  judged: 0,
  lowConfidence: 0,
  byOutcome: Object.fromEntries(OUTCOMES.map((o) => [o, 0])) as Record<Outcome, number>,
  byMismatch: Object.fromEntries(MISMATCHES.map((m) => [m, 0])) as Record<Mismatch, number>,
  turns: emptyTurnBucket(),
});

export interface VerdictAggregate {
  judged: number;
  /** 判定済みの依頼があるセッション */
  sessions: number;
  /** 普段の工程名(判定に使ったもの) */
  phases: string[];
  total: OutcomeCounts;
  /** 普段の工程別(phases の並び) */
  byPhase: OutcomeCounts[];
  /** 規則の工程別(依頼ごとの記録と結べた判定だけ。工程の番号が範囲外の依頼は、phaseValue と同じくどの工程にも入れない) */
  byRulePhase: Record<Phase, OutcomeCounts>;
}

/** 一覧に無い工程名の判定をまとめる行の名前 */
export const UNLISTED_PHASE = '(一覧に無い工程)';

/** 絞り込み後のセッションの判定を集計する(規則の行と同じ依頼番号で結ぶ) */
export function verdictAggregate(sessions: { turnRows?: TurnTuple[]; turnVerdicts?: VerdictTuple[] }[], phases: readonly string[]): VerdictAggregate {
  const total = emptyCounts();
  // 一覧に無い工程名(番号 -1。手で直したファイルなど)も、合計と行が食い違わないよう 1 行にまとめる
  const names = [...phases, UNLISTED_PHASE];
  const byPhase = names.map(() => emptyCounts());
  const byRulePhase = Object.fromEntries(PHASES.map((p) => [p, emptyCounts()])) as Record<Phase, OutcomeCounts>;
  let judged = 0;
  let withAny = 0;
  for (const s of sessions) {
    const vs = s.turnVerdicts ?? [];
    if (!vs.length) continue;
    withAny++;
    for (const v of vs) {
      const outcome = OUTCOMES[v[2]];
      if (!outcome) continue;
      const mismatch = v[3] == null ? null : (MISMATCHES[v[3]] ?? null);
      const row = s.turnRows?.[v[0] - 1];
      const facts = row ? fromTuple(row) : null;
      const low = isLowVerdict(v[5]);
      const add = (c: OutcomeCounts): void => {
        c.judged++;
        if (low) c.lowConfidence++;
        else {
          c.byOutcome[outcome]++;
          if (mismatch) c.byMismatch[mismatch]++;
        }
        if (facts) addTurn(c.turns, facts);
      };
      judged++;
      add(total);
      add(byPhase[v[4] >= 0 && v[4] < phases.length ? v[4] : phases.length]);
      if (facts && row && inPhaseRange(row)) add(byRulePhase[facts.phase]);
    }
  }
  return { judged, sessions: withAny, phases: names, total, byPhase, byRulePhase };
}

/** 作業の依頼のうち判定できたもの(判定不能・質問の扱い・確信度の低い判定を除く)。採用率(そのまま採用の割合)の分母 */
export const workDecided = (c: Pick<OutcomeCounts, 'byOutcome'>): number => c.byOutcome.as_is + c.byOutcome.fix_content + c.byOutcome.fix_style + c.byOutcome.rejected;
/** 質問の依頼のうち判定できたもの(判定不能・確信度の低い判定を除く)。役に立った率の分母 */
export const questionDecided = (c: Pick<OutcomeCounts, 'byOutcome'>): number => c.byOutcome.helpful + c.byOutcome.follow_up + c.byOutcome.off_target;

/** 合わなかった点を付ける扱い(中身・体裁の修正、不採用、的外れ。判定の指示で mismatch を付けるもの) */
export const MISMATCH_OUTCOMES: readonly Outcome[] = ['fix_content', 'fix_style', 'rejected', 'off_target'];
/** 合わなかった点のある依頼の数(確信度の低い判定を除く)。合わなかった点の種類ごとの割合の分母 */
export const mismatchDecided = (c: Pick<OutcomeCounts, 'byOutcome'>): number => MISMATCH_OUTCOMES.reduce((n, o) => n + c.byOutcome[o], 0);
/** 割合に入れた判定(確信度の低い判定を除く)の数 */
export const countedVerdicts = (c: Pick<OutcomeCounts, 'judged' | 'lowConfidence'>): number => c.judged - c.lowConfidence;

/** 依頼ごとの判定の割合の列(採用率・役に立った率。どの表も同じ定義): 分子・分母と割合(分母が VERDICT_RATE_MIN_TURNS 件に届かなければ null) */
export interface VerdictRates {
  workDecided: number;
  asIs: number;
  /** そのまま採用 ÷ 判定できた作業の依頼 */
  adoptRate: number | null;
  questionDecided: number;
  helpful: number;
  /** 役に立った ÷ 判定できた質問の依頼 */
  helpfulRate: number | null;
}

export function verdictRates(c: Pick<OutcomeCounts, 'byOutcome'>): VerdictRates {
  const wd = workDecided(c);
  const qd = questionDecided(c);
  return { workDecided: wd, asIs: c.byOutcome.as_is, adoptRate: verdictRate(c.byOutcome.as_is, wd), questionDecided: qd, helpful: c.byOutcome.helpful, helpfulRate: verdictRate(c.byOutcome.helpful, qd) };
}

/**
 * 合わなかった点の種類ごとの割合(その工程の、合わなかった点のある依頼に占める割合)。
 * 分母(mismatchDecided)が VERDICT_RATE_MIN_TURNS 件に届かなければ null(件数だけを出す)
 */
export function mismatchShares(c: Pick<OutcomeCounts, 'byOutcome' | 'byMismatch'>): { base: number; shares: Record<Mismatch, number> | null } {
  const base = mismatchDecided(c);
  const enough = verdictRate(0, base) != null;
  return { base, shares: enough ? (Object.fromEntries(MISMATCHES.map((m) => [m, c.byMismatch[m] / base])) as Record<Mismatch, number>) : null };
}

/** 確信度の低い依頼ごとの判定の数(扱いの番号の合わないものは数えない。verdictAggregate と同じ) */
export function lowConfidenceVerdicts(sessions: readonly { turnVerdicts?: VerdictTuple[] }[]): number {
  let n = 0;
  for (const s of sessions) for (const v of s.turnVerdicts ?? []) if (OUTCOMES[v[2]] && isLowVerdict(v[5])) n++;
  return n;
}

/**
 * 依頼ごとの判定の割合(採用率・直しの割合・役に立った率など)を出す、分母の依頼の数の下限。これに届かない割合は「—」。
 * 「採用(LLM の判定)」の表・人別の表・タスクの表(Rust の tasks::extras::VERDICT_RATE_MIN_TURNS)で同じ数にする。
 * 「比べる」で工程どうしの割合を出す下限(COMPARE_MIN_TURNS)と同じ(表示の決まりで、どこかの環境の件数に合わせたものではない)
 */
export const VERDICT_RATE_MIN_TURNS = 5;

/** 割合(分母が VERDICT_RATE_MIN_TURNS 件に届かなければ null) */
export const verdictRate = (part: number, whole: number): number | null => (whole >= VERDICT_RATE_MIN_TURNS && whole > 0 ? part / whole : null);

/**
 * 人別の表に出す、依頼ごとの判定の値。割合は分母(判定できた作業の依頼)が min 件に届かなければ null、
 * 合わなかった点のいちばん多いものは判定した依頼(確信度の低い判定を除く)が min 件に届かなければ null
 */
export interface BucketVerdictView {
  judged: number;
  /** 確信度が低く、割合と合わなかった点から外した判定 */
  lowConfidence: number;
  /** そのまま採用 ÷ 判定できた作業の依頼 */
  adoptRate: number | null;
  /** 直し(中身・体裁)÷ 判定できた作業の依頼 */
  fixRate: number | null;
  /** 合わなかった点のいちばん多いもの(同じ数なら MISMATCHES の順)と、その数。合わなかった点が 1 件も無ければ null */
  topMismatch: { key: Mismatch; count: number } | null;
}

export function bucketVerdictView(
  v: { judged: number; lowConfidence: number; workDecided: number; asIs: number; fix: number; byMismatch: Record<Mismatch, number> },
  min: number = VERDICT_RATE_MIN_TURNS,
): BucketVerdictView {
  const enough = v.workDecided >= min && v.workDecided > 0;
  let top: BucketVerdictView['topMismatch'] = null;
  for (const m of MISMATCHES) if (v.byMismatch[m] > 0 && (!top || v.byMismatch[m] > top.count)) top = { key: m, count: v.byMismatch[m] };
  return { judged: v.judged, lowConfidence: v.lowConfidence, adoptRate: enough ? v.asIs / v.workDecided : null, fixRate: enough ? v.fix / v.workDecided : null, topMismatch: countedVerdicts(v) >= min ? top : null };
}

/** 1 セッションの依頼の上限(core の normalize の ANALYSIS_TURNS・判定の束の MAX_TURNS と同じ)。これより後の依頼は依頼ごとの記録が無く、判定の束にも入らない */
export const TURN_LIMIT = 200;

/**
 * 上限を超えて、依頼ごとの記録と判定の束に入らなかった本体の依頼の数と、そのセッションの数。
 * 集計のときに本体の依頼として数えたもの(analysis.turnsOverLimit)を足す。セッションの依頼の数(turns)からは数えない:
 * turns にはサブエージェントの依頼も入り、DB だけのセッション(依頼ごとの記録が無く、束にも入らない)の依頼も入るため。
 * 古い集計(turnsOverLimit の記録が無い)では 0 になる(集計し直すと出る)
 */
export function turnsOverLimit(sessions: readonly { analysis?: { turnsOverLimit?: number } }[]): { turns: number; sessions: number } {
  let turns = 0;
  let n = 0;
  for (const s of sessions) {
    const over = s.analysis?.turnsOverLimit ?? 0;
    if (over > 0) {
      turns += over;
      n++;
    }
  }
  return { turns, sessions: n };
}
