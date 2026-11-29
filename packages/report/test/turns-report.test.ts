// 段階 2: 依頼ごとの判定のレポートでの集計(一覧に無い工程名も合計と行が食い違わないこと)
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  bucketVerdictView,
  lowConfidenceVerdicts,
  mismatchDecided,
  mismatchShares,
  TURN_LIMIT,
  turnsOverLimit,
  VERDICT_RATE_MIN_TURNS,
  verdictAggregate,
  verdictRate,
  verdictRates,
  UNLISTED_PHASE,
  type VerdictTuple,
} from '../src/lib/verdicts.ts';
import { COMPARE_MIN_TURNS } from '../src/lib/compare.ts';
import { bucket, isLowVerdict, LOW_CONFIDENCE } from '../src/lib/aggregate.ts';
import { rulePhaseVerdicts, usualPhaseRows } from '../src/lib/phase-value.ts';
import type { SessionSummary } from '../src/lib/types.ts';
import type { TurnTuple } from '../src/lib/turns.ts';

const row = (phase: number): TurnTuple => [phase, 0, null, 1000, 1, 0, 0, 0, 0, 0, 0, 0, null, 0, 0];

describe('依頼ごとの判定の集計', () => {
  it('採用率の分母は判定できた作業の依頼、一覧に無い工程名は「(一覧に無い工程)」の行に入る', () => {
    // [依頼番号, 種類, 扱い, 合わなかった点, 工程の番号, 確信度]。扱いの番号は OUTCOMES の並び(as_is=0, fix_content=1, rejected=3, helpful=4, unknown=7)
    const v: VerdictTuple[] = [
      [1, 0, 0, null, 0, 80],
      [2, 0, 1, 0, 0, 70],
      [3, 0, 7, null, 1, 50],
      [4, 1, 4, null, -1, 60],
    ];
    const a = verdictAggregate([{ turnRows: [row(2), row(2), row(0), row(5)], turnVerdicts: v }], ['実装', 'テスト']);
    expect(a.judged).toBe(4);
    expect(a.phases).toEqual(['実装', 'テスト', UNLISTED_PHASE]);
    expect(a.byPhase.map((c) => c.judged)).toEqual([2, 1, 1]);
    expect(a.byPhase.reduce((x, c) => x + c.judged, 0)).toBe(a.total.judged);
    expect(a.total.byOutcome).toMatchObject({ as_is: 1, fix_content: 1, unknown: 1, helpful: 1 });
    expect(a.total.byMismatch.requirement).toBe(1);
    // 規則の工程(implement = 2)にも結ぶ
    expect(a.byRulePhase.implement.judged).toBe(2);
  });

  it('人別の表: 集計の判定の数から採用率・直しの割合・合わなかった点のいちばん多いものを出す(下限に届かなければ —)', () => {
    // [依頼番号, 種類, 扱い, 合わなかった点, 工程, 確信度]。扱い 0 = as_is・1 = fix_content・2 = fix_style・99 は形の合わないもの
    const v: VerdictTuple[] = [
      [1, 0, 0, null, 0, 80],
      [2, 0, 1, 1, 0, 70],
      [3, 0, 2, 2, 0, 70],
      [4, 0, 0, null, 0, 70],
      [5, 0, 1, 1, 0, 70],
      [6, 0, 99, null, 0, 70],
    ];
    const b = bucket('p', 'p', [{ ...minimalSession('s1'), turnVerdicts: v } as unknown as SessionSummary]).turnVerdicts;
    expect(b).toEqual({ judged: 5, lowConfidence: 0, workDecided: 5, asIs: 2, fix: 3, byMismatch: { requirement: 0, defect: 2, quality: 1, scope: 0, environment: 0, other: 0 } });
    const view = bucketVerdictView(b, 5);
    expect(view).toEqual({ judged: 5, lowConfidence: 0, adoptRate: 2 / 5, fixRate: 3 / 5, topMismatch: { key: 'defect', count: 2 } });
    // 判定できた作業の依頼が下限に届かなければ割合も合わなかった点も出さない
    expect(bucketVerdictView(b, 6)).toEqual({ judged: 5, lowConfidence: 0, adoptRate: null, fixRate: null, topMismatch: null });
    // 同じ数なら MISMATCHES の順
    expect(bucketVerdictView({ ...b, byMismatch: { ...b.byMismatch, requirement: 2 } }, 5).topMismatch).toEqual({ key: 'requirement', count: 2 });
  });

  it('確信度が LOW_CONFIDENCE 以下の判定は、判定した依頼に数え、扱いの数・割合の分子と分母・合わなかった点に入れない', () => {
    // 確信度は 0〜100。30 は LOW_CONFIDENCE(0.3)と同じなので低い、31 は低くない
    expect(LOW_CONFIDENCE).toBe(0.3);
    expect([isLowVerdict(30), isLowVerdict(31), isLowVerdict(0)]).toEqual([true, false, true]);
    const v: VerdictTuple[] = [
      [1, 0, 0, null, 0, 80],
      [2, 0, 0, null, 0, 80],
      [3, 0, 0, null, 0, 80],
      [4, 0, 1, 1, 0, 80],
      [5, 0, 3, 0, 0, 31],
      // ここから確信度の低い判定(そのまま採用 2・中身の直し 1・判定不能 1)
      [6, 0, 0, null, 0, 30],
      [7, 0, 0, null, 0, 10],
      [8, 0, 1, 1, 0, 20],
      [9, 0, 7, null, 0, 0],
      // 扱いの番号の合わないものは、確信度が低くても数えない
      [10, 0, 99, null, 0, 0],
    ];
    const a = verdictAggregate([{ turnRows: Array.from({ length: 10 }, () => row(2)), turnVerdicts: v }], ['実装']);
    expect([a.judged, a.total.judged, a.total.lowConfidence]).toEqual([9, 9, 4]);
    expect(a.total.byOutcome).toMatchObject({ as_is: 3, fix_content: 1, rejected: 1, unknown: 0 });
    expect(a.total.byMismatch).toMatchObject({ requirement: 1, defect: 1 });
    // 採用率 = そのまま採用 3 ÷ 判定できた作業の依頼 5(確信度の低い 3 件を入れると 5 / 8 になる)
    expect(verdictRates(a.total)).toMatchObject({ workDecided: 5, asIs: 3, adoptRate: 3 / 5 });
    // 普段の工程・規則の工程の行も同じ
    expect(usualPhaseRows(a)[0]).toMatchObject({ judged: 9, lowConfidence: 4, workDecided: 5, adoptRate: 3 / 5 });
    expect(rulePhaseVerdicts(a).byPhase.implement).toMatchObject({ judged: 9, lowConfidence: 4, workDecided: 5, adoptRate: 3 / 5 });
    // 人別の表(bucket)も同じ数え方
    const b = bucket('p', 'p', [{ ...minimalSession('s1'), turnVerdicts: v } as unknown as SessionSummary]).turnVerdicts;
    expect(b).toEqual({ judged: 9, lowConfidence: 4, workDecided: 5, asIs: 3, fix: 1, byMismatch: { requirement: 1, defect: 1, quality: 0, scope: 0, environment: 0, other: 0 } });
    // 合わなかった点の最多は、確信度の低い判定を除いた判定が下限に届いたときだけ(9 件あっても、除けば 5 件)
    expect(bucketVerdictView(b, 5).topMismatch).toEqual({ key: 'requirement', count: 1 });
    expect(bucketVerdictView(b, 6).topMismatch).toBeNull();
    expect(lowConfidenceVerdicts([{ turnVerdicts: v }, {}])).toBe(4);
  });

  it('規則の工程ごとの採用率: 依頼ごとの記録と結べた判定を、その依頼の工程(使ったツールから決めたもの)で数える。定義と下限は普段の工程の表と同じ', () => {
    // 実装(2)に作業の依頼 6 件(そのまま 4)、検証(3)に 2 件(そのまま 1)、工程の番号が範囲外の依頼に 1 件、記録と結べない依頼に 1 件
    const rows: TurnTuple[] = [row(2), row(2), row(2), row(2), row(2), row(2), row(3), row(3), row(42)];
    const v: VerdictTuple[] = [
      [1, 0, 0, null, 0, 80],
      [2, 0, 0, null, 0, 80],
      [3, 0, 0, null, 0, 80],
      [4, 0, 0, null, 0, 80],
      [5, 0, 1, 1, 0, 80],
      [6, 0, 3, 0, 0, 80],
      [7, 0, 0, null, 0, 80],
      [8, 0, 2, 2, 0, 80],
      [9, 0, 0, null, 0, 80],
      [10, 0, 0, null, 0, 80],
    ];
    const a = verdictAggregate([{ turnRows: rows, turnVerdicts: v }], ['実装']);
    const r = rulePhaseVerdicts(a);
    expect(r.byPhase.implement).toMatchObject({ judged: 6, workDecided: 6, asIs: 4, adoptRate: 4 / 6 });
    // 検証は判定できた作業の依頼が 2 件で下限に届かないので —
    expect(r.byPhase.verify).toMatchObject({ judged: 2, workDecided: 2, asIs: 1, adoptRate: null });
    // 工程の番号が範囲外の依頼(9)と、依頼ごとの記録と結べない判定(10)は、規則の工程のどこにも入れない(普段の工程の合計には入る)
    expect(r.total).toMatchObject({ judged: 8, workDecided: 8, asIs: 5, adoptRate: 5 / 8 });
    expect(a.total.judged).toBe(10);
    expect(a.byRulePhase.research.judged).toBe(0);
    expect(verdictRates(a.byRulePhase.implement)).toEqual({ workDecided: 6, asIs: 4, adoptRate: 4 / 6, questionDecided: 0, helpful: 0, helpfulRate: null });
  });

  it('合わなかった点の割合: 合わなかった点のある依頼(中身・体裁の修正、不採用、的外れ)に占める種類ごとの割合。分母が下限に届かなければ件数だけ', () => {
    // 扱いの番号: fix_content=1, fix_style=2, rejected=3, off_target=6。合わなかった点: requirement=0, defect=1, quality=2
    const enough: VerdictTuple[] = [
      [1, 0, 1, 1, 0, 80],
      [2, 0, 1, 1, 0, 80],
      [3, 0, 2, 2, 0, 80],
      [4, 0, 3, 0, 0, 80],
      [5, 1, 6, 0, 0, 80],
      [6, 0, 0, null, 0, 80],
      // 確信度の低い直しは分母にも分子にも入れない
      [7, 0, 1, 1, 0, 30],
    ];
    const few: VerdictTuple[] = [
      [1, 0, 1, 1, 1, 80],
      [2, 0, 3, 0, 1, 80],
    ];
    const a = verdictAggregate([{ turnVerdicts: enough }, { turnVerdicts: few }], ['実装', 'テスト']);
    const impl = a.byPhase[0];
    expect(mismatchDecided(impl)).toBe(5);
    const s = mismatchShares(impl);
    expect(s.base).toBe(VERDICT_RATE_MIN_TURNS);
    expect(s.shares).toMatchObject({ requirement: 2 / 5, defect: 2 / 5, quality: 1 / 5, scope: 0 });
    // テストの工程は 2 件で下限に届かないので割合を出さない(件数だけ)
    expect(mismatchShares(a.byPhase[1])).toEqual({ base: 2, shares: null });
    // 合計の列は工程の和(7 件)で割合を出す
    expect(mismatchShares(a.total)).toMatchObject({ base: 7, shares: { requirement: 3 / 7, defect: 3 / 7, quality: 1 / 7 } });
    // 1 件足りなければ出さない
    expect(mismatchShares(verdictAggregate([{ turnVerdicts: enough.slice(1) }], ['実装']).total).shares).toBeNull();
  });

  it('依頼の上限を超えて判定の束に入らなかった依頼を数える(集計のときに本体の依頼として数えた数。上限は Rust の判定の束と同じ)', () => {
    const over = (n?: number) => ({ analysis: n == null ? {} : { turnsOverLimit: n } });
    expect(turnsOverLimit([over(30), over(), over(0), over(1)])).toEqual({ turns: 31, sessions: 2 });
    // 依頼の数(turns)からは数えない: サブエージェントの依頼も入る・DB だけのセッション(依頼ごとの記録が無い)の依頼も入るため
    expect(turnsOverLimit([{ turns: TURN_LIMIT + 300, analysis: {} }] as { turns: number; analysis: {} }[])).toEqual({ turns: 0, sessions: 0 });
    expect(turnsOverLimit([])).toEqual({ turns: 0, sessions: 0 });
    const rs = readFileSync(join(import.meta.dirname, '..', '..', '..', 'crates', 'atlas-judge', 'src', 'turn_bundle.rs'), 'utf8');
    expect(rs).toContain(`const MAX_TURNS: usize = ${TURN_LIMIT};`);
    const core = readFileSync(join(import.meta.dirname, '..', '..', '..', 'crates', 'atlas-core', 'src', 'normalize.rs'), 'utf8');
    expect(core).toContain(`const ANALYSIS_TURNS: usize = ${TURN_LIMIT};`);
  });

  it('依頼ごとの判定の割合の下限は、Rust のタスクの表と「比べる」の工程どうしと同じ', () => {
    const rs = readFileSync(join(import.meta.dirname, '..', '..', '..', 'crates', 'atlas-report', 'src', 'tasks', 'extras.rs'), 'utf8');
    expect(rs).toContain(`pub const VERDICT_RATE_MIN_TURNS: usize = ${VERDICT_RATE_MIN_TURNS};`);
    expect(VERDICT_RATE_MIN_TURNS).toBe(COMPARE_MIN_TURNS);
    expect(verdictRate(2, VERDICT_RATE_MIN_TURNS)).toBe(2 / VERDICT_RATE_MIN_TURNS);
    expect(verdictRate(1, VERDICT_RATE_MIN_TURNS - 1)).toBeNull();
    expect(verdictRate(0, 0)).toBeNull();
  });
});

/** bucket に渡す最小のセッション(数える項目だけ) */
function minimalSession(id: string): Partial<SessionSummary> {
  return {
    id,
    turns: 0,
    autopilotContinuations: 0,
    empty: false,
    tokens: { input: null, output: 0, cacheRead: null, cacheWrite: null, reasoning: null, premiumRequests: null, nanoAiu: null, requests: null } as unknown as SessionSummary['tokens'],
    tools: { total: 0, internal: 0 } as SessionSummary['tools'],
    lines: { added: 0, removed: 0, source: 'none' } as SessionSummary['lines'],
    skills: {},
    agents: { total: 0, failed: 0 } as SessionSummary['agents'],
    hooks: { total: 0 } as SessionSummary['hooks'],
    instructions: {},
    wiki: { indexReads: 0, pageReads: 0, skillCalls: 0, writes: 0, otherCalls: 0, pages: [] } as unknown as SessionSummary['wiki'],
    friction: { compactions: 0, aborts: 0, errors: 0, permissionRequests: 0, askUser: 0, modelChanges: 0, modeChanges: 0, toolFailures: 0, subagentFailures: 0 },
    judgment: null,
  };
}
