// 「推定人手工数 ÷ AI の実働」の比と、比を出す下限(lib/effort-ratio.ts)。概況の「AI の効果(推定)」と「AI 投入量 vs 推定人手工数」が同じ値を出す
import { describe, expect, it } from 'vitest';
import { bucket } from '../src/lib/aggregate.ts';
import { COMPARE_MIN_SESSIONS } from '../src/lib/compare.ts';
import { EFFORT_RATIO_MIN_SESSIONS, effortRatio, effortRatioRange, gatedEffortRatio, hoursPairText, hoursRangeText, hoursText, ratioRangeText, ratioText, ratioWhyText } from '../src/lib/effort-ratio.ts';
import { activeTotal, duration } from '../src/lib/format.ts';
import type { SessionSummary } from '../src/lib/types.ts';

const H = 3_600_000;
const input = (humanSessions: number, humanHours: number, activeMs: number, activeKnown = humanSessions) => ({
  humanSessions,
  humanHours,
  judgedAi: { activeMs, activeKnown, output: 0, input: 0, inputKnown: 0, premiumRequests: 0 },
});

describe('推定人手工数 ÷ AI の実働', () => {
  it('下限は新しい数を作らず、「比べる」が割合を出す件数と同じ', () => {
    expect(EFFORT_RATIO_MIN_SESSIONS).toBe(COMPARE_MIN_SESSIONS);
  });

  it('比は推定人手工数を同じセッションの実働(時間)で割る。実働の記録が無ければ null', () => {
    expect(effortRatio(input(5, 91, 10 * H))).toBeCloseTo(9.1);
    expect(effortRatio(input(5, 91, 0, 0))).toBeNull();
    expect(effortRatio(input(5, 91, 0, 3))).toBeNull();
  });

  it('合計に入れた判定済みが下限に届かなければ出さず、理由を分ける', () => {
    const min = EFFORT_RATIO_MIN_SESSIONS;
    expect(gatedEffortRatio(input(min, 91, 10 * H))).toEqual({ ratio: expect.closeTo(9.1), why: null });
    const few = gatedEffortRatio(input(min - 1, 91, 10 * H));
    expect(few).toEqual({ ratio: null, why: 'few' });
    expect(ratioWhyText(few, min - 1)).toBe(`合計に入れた推定が ${min - 1} 件のため、比は出していません(下限 ${min} 件)。`);
    expect(gatedEffortRatio(input(0, 0, 10 * H))).toEqual({ ratio: null, why: 'none' });
    expect(gatedEffortRatio(input(min, 91, 0, 0))).toEqual({ ratio: null, why: 'noActive' });
    expect(ratioWhyText(gatedEffortRatio(input(min, 91, 10 * H)), min)).toBe('');
  });

  it('確信度の低い推定は数に入れない(集計の humanSessions で下限を見る)', () => {
    const session = (id: number, confidence: number): SessionSummary =>
      ({
        id: String(id),
        activeMs: H,
        tokens: { output: 0, input: null, premiumRequests: null, nanoAiu: null },
        judgment: { hours: 10, low: 5, high: 20, confidence },
      }) as unknown as SessionSummary;
    const min = EFFORT_RATIO_MIN_SESSIONS;
    // 下限ちょうどの数だが、1 件が確信度の低い推定: 合計に入るのは min - 1 件なので出さない
    const xs = [...Array.from({ length: min - 1 }, (_, i) => session(i, 0.6)), session(99, 0.2)];
    const b = bucket('all', '全体', xs.map(fill));
    expect(b.judgedSessions).toBe(min);
    expect(b.humanSessions).toBe(min - 1);
    expect(gatedEffortRatio(b).why).toBe('few');
    const ok = bucket('all', '全体', [...xs, session(100, 0.6)].map(fill));
    expect(gatedEffortRatio(ok).ratio).toBeCloseTo(10);
  });

  it('比の幅は、推定の幅の下端・上端を同じ AI の実働で割る。実働の記録が無ければ出さない', () => {
    const b = { ...input(5, 26, 1 * H), humanLow: 16, humanHigh: 47.4 };
    expect(effortRatioRange(b)).toEqual({ low: 16, high: 47.4 });
    expect(ratioRangeText(effortRatioRange(b))).toBe('幅 約 16〜47 倍');
    expect(ratioRangeText(effortRatioRange({ ...b, humanLow: 2, humanHigh: 9.94 }))).toBe('幅 約 2〜9.9 倍');
    expect(effortRatioRange({ ...b, judgedAi: { ...b.judgedAi, activeKnown: 0, activeMs: 0 } })).toBeNull();
    expect(ratioRangeText(null)).toBe('');
  });

  it('表示の丸め: 9.1 倍、100 時間以上は整数、ごく小さい値は 0 と書かない', () => {
    // 比は推定の比なので「約」を付け、10 以上は整数、10 未満は小数 1 桁。数と単位の間は改行しない空白
    expect(ratioText(9.149)).toBe('約 9.1 倍');
    expect(ratioText(26.12)).toBe('約 26 倍');
    expect(ratioText(458.8)).toBe('約 459 倍');
    expect(ratioText(null)).toBe('—');
    expect(activeTotal(10 * 60_000)).toBe('10分');
    expect(activeTotal(23 * 3_600_000)).toBe('23時間');
    expect(activeTotal(100.54 * 3_600_000)).toBe('100.5 時間');
    expect(activeTotal(null)).toBe('—');
    expect(hoursText(1000.4)).toBe('1,000 時間');
    expect(hoursText(30.1)).toBe('30.1 時間');
    expect(hoursText(1)).toBe('1 時間');
    // 1 時間未満は表や指標と同じ分・秒の書き方(同じ実働を場所によって違う書き方で出さない)
    expect(hoursText(0.15)).toBe('9分');
    expect(hoursText(0.15)).toBe(duration(0.15 * 3_600_000));
    expect(hoursText(0.002)).toBe('7秒');
    expect(hoursText(0)).toBe('0秒');
    // 並べた相手が 1 時間以上なら、1 時間未満の値に時間の単位を括弧で添える(ごく短い値には添えない)
    expect(hoursPairText(0.15, [40])).toBe('9分(0.15 時間)');
    expect(hoursPairText(0.002, [40])).toBe('7秒');
    expect(hoursPairText(0.15, [0.5])).toBe('9分');
    expect(hoursPairText(40, [0.15])).toBe('40 時間');
    expect(hoursRangeText(100.2, 300.4)).toBe('100〜300 時間');
  });
});

/** bucket() が読む項目を最小限で埋める(テスト用の架空のセッション) */
function fill(s: SessionSummary): SessionSummary {
  const base: Record<string, unknown> = {
    turns: 0,
    autopilotContinuations: 0,
    tools: { total: 0, internal: 0 },
    lines: { added: 0, removed: 0, source: 'none' },
    skills: {},
    agents: { total: 0, failed: 0 },
    hooks: { total: 0 },
    instructions: {},
    wiki: null,
    friction: { compactions: 0, aborts: 0, errors: 0, permissionRequests: 0, askUser: 0, modelChanges: 0, modeChanges: 0, toolFailures: 0, subagentFailures: 0 },
    durationMs: 0,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: null,
    turnVerdicts: [],
  };
  return { ...base, ...s } as unknown as SessionSummary;
}
