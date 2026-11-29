// 「推定人手工数 ÷ AI の実働」の比と、比を出す下限(lib/effort-ratio.ts)。概況の「AI の効果(推定)」と「AI 投入量 vs 推定人手工数」が同じ値を出す。
// 比の分子と分母は同じセッション(合計に入れた推定と実働の記録の両方があるもの。集計の ratioBase)で数える。数字はどれも架空の値
import { describe, expect, it } from 'vitest';
import { bucket, partialMonthText } from '../src/lib/aggregate.ts';
import { COMPARE_MIN_SESSIONS } from '../src/lib/compare.ts';
import {
  EFFORT_RATIO_MIN_SESSIONS,
  effortRatio,
  effortRatioRange,
  gatedEffortRatio,
  hoursPairText,
  hoursRangeText,
  hoursShareText,
  hoursText,
  ratioRangeText,
  ratioScopeText,
  ratioText,
  ratioWhyText,
} from '../src/lib/effort-ratio.ts';
import { activeTotal, dateTime, duration, percent } from '../src/lib/format.ts';
import { backendLabel, judgmentOrigins, judgmentOriginText } from '../src/lib/judgment-labels.ts';
import type { SessionSummary } from '../src/lib/types.ts';

const H = 3_600_000;
const NB = ' ';
const min = EFFORT_RATIO_MIN_SESSIONS;

/** 判定の付いた架空のセッション(activeMs が null なら実働の記録なし) */
function session(id: number, hours: number, activeMs: number | null, confidence = 0.6, extra: Partial<SessionSummary['judgment']> = {}): SessionSummary {
  return fill({
    id: String(id),
    activeMs,
    tokens: { output: 0, input: null, premiumRequests: null, nanoAiu: null },
    judgment: { hours, low: hours / 2, high: hours * 2, confidence, ...extra },
  } as unknown as SessionSummary);
}
const plain = (id: number, activeMs: number | null): SessionSummary => fill({ id: String(id), activeMs, tokens: { output: 0, input: null, premiumRequests: null, nanoAiu: null }, judgment: null } as unknown as SessionSummary);
const all = (xs: SessionSummary[]) => bucket('all', '全体', xs);
const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

describe('推定人手工数 ÷ AI の実働', () => {
  it('下限は新しい数を作らず、「比べる」が割合を出す件数と同じ', () => {
    expect(EFFORT_RATIO_MIN_SESSIONS).toBe(COMPARE_MIN_SESSIONS);
  });

  it('比は、推定と実働の記録の両方があるセッションの推定人手工数 ÷ 同じセッションの実働。母集団が無い・実働が 0 なら null', () => {
    const b = all(times(min, (i) => session(i, 9.1, 0.5 * H)));
    expect(b.ratioBase).toEqual({ sessions: min, hours: 9.1 * min, low: 4.55 * min, high: 18.2 * min, activeMs: 0.5 * H * min });
    expect(effortRatio(b)).toBeCloseTo(18.2);
    expect(effortRatio(all(times(min, (i) => session(i, 9.1, null))))).toBeNull();
    expect(effortRatio(all(times(min, (i) => session(i, 9.1, 0))))).toBeNull();
  });

  it('実働が欠測のセッションの推定は、比にも比の幅にも入れない(分子と分母の母集団をそろえる)', () => {
    // 推定 10 時間 × (下限 + 2) 件、実働が分かるのは下限の件数だけ(各 1 時間)。欠測の 2 件を分子に入れると比が膨らむ
    const xs = [...times(min, (i) => session(i, 10, H)), session(100, 10, null), session(101, 10, null)];
    const b = all(xs);
    expect(b.humanSessions).toBe(min + 2);
    expect(b.humanHours).toBe(10 * (min + 2));
    expect(b.ratioBase.sessions).toBe(min);
    expect(gatedEffortRatio(b)).toEqual({ ratio: expect.closeTo(10), why: null });
    expect(effortRatioRange(b)).toEqual({ low: expect.closeTo(5), high: expect.closeTo(20) });
    expect(ratioText(gatedEffortRatio(b).ratio)).toBe(`約${NB}10${NB}倍`);
    expect(ratioScopeText(b)).toBe(`表示中 ${min + 2} セッションのうち、実働の記録がある ${min} 件(${percent(min, min + 2)})で比べています(合計に入れた推定 ${min + 2} 件のうち)。`);
    // 推定人手工数の合計は、合計に入れた全件のまま
    expect(b.humanHours).toBeGreaterThan(b.ratioBase.hours);
  });

  it('比の母集団が下限に届かなければ出さず、合計に入れた推定の件数と分けて理由を書く', () => {
    // 推定 10 時間 × 下限の件数、実働が分かるのは 1 件(1 時間)だけ: 前の数え方なら 10 × 下限 倍になる
    const b = all([session(0, 10, H), ...times(min - 1, (i) => session(i + 1, 10, null))]);
    const g = gatedEffortRatio(b);
    expect(g).toEqual({ ratio: null, why: 'few' });
    expect(ratioWhyText(g, b)).toBe(`実働の記録がある推定が 1 件のため(合計に入れた推定 ${min} 件のうち)、比は出していません(下限 ${min} 件)。`);
    // 実働の記録がどれにも無い
    const none = all(times(min, (i) => session(i, 10, null)));
    expect(gatedEffortRatio(none)).toEqual({ ratio: null, why: 'noActive' });
    expect(ratioWhyText(gatedEffortRatio(none), none)).toBe('合計に入れた推定のセッションに実働の記録が無いため、比は出していません。');
    const zero = all(times(min, (i) => session(i, 10, 0)));
    expect(ratioWhyText(gatedEffortRatio(zero), zero)).toBe('合計に入れた推定のセッションの実働が 0 のため、比は出していません。');
    // 全部に実働の記録があって下限未満: 今までどおりの文
    const few = all(times(min - 1, (i) => session(i, 10, H)));
    expect(ratioWhyText(gatedEffortRatio(few), few)).toBe(`合計に入れた推定が ${min - 1} 件のため、比は出していません(下限 ${min} 件)。`);
    const empty = all([plain(0, H)]);
    expect(gatedEffortRatio(empty)).toEqual({ ratio: null, why: 'none' });
    expect(ratioWhyText(gatedEffortRatio(empty), empty)).toBe('合計に入れる推定が無いため、比は出していません。');
    expect(ratioWhyText(gatedEffortRatio(all(times(min, (i) => session(i, 10, H)))), all(times(min, (i) => session(i, 10, H))))).toBe('');
  });

  it('確信度の低い推定は数に入れず、「判定済み」と「合計に入れた推定」を言い分ける', () => {
    // 下限ちょうどの数だが、1 件が確信度の低い推定: 合計に入るのは min - 1 件なので出さない
    const xs = [...times(min - 1, (i) => session(i, 10, H)), session(99, 10, H, 0.2)];
    const b = all(xs);
    expect(b.judgedSessions).toBe(min);
    expect(b.humanSessions).toBe(min - 1);
    expect(gatedEffortRatio(b).why).toBe('few');
    const ok = all([...xs, session(100, 10, H)]);
    expect(gatedEffortRatio(ok).ratio).toBeCloseTo(10);
    expect(ratioScopeText(ok)).toBe(`表示中 ${min + 1} セッションのうち、合計に入れた推定 ${min} 件(${percent(min, min + 1)})で比べています(判定済み ${min + 1} 件のうち。確信度の低い 1 件は除外)。`);
    expect(ratioScopeText(all(times(min, (i) => session(i, 10, H))))).toBe(`表示中 ${min} セッションのうち、合計に入れた推定 ${min} 件(100%)で比べています。`);
    // 実働の欠測と確信度の低い推定の両方: 1 つの文で
    const both = all([...xs, session(100, 10, H), session(101, 10, null)]);
    expect(ratioScopeText(both)).toBe(`表示中 ${min + 2} セッションのうち、実働の記録がある ${min} 件(${percent(min, min + 2)})で比べています(合計に入れた推定 ${min + 1} 件のうち。判定済み ${min + 2} 件から確信度の低い 1 件を除いた数)。`);
    // 未判定のセッションが多いと、表示中のうちどれだけで比べたかが割合で読める(割合は件数で)
    const wide = all([...times(min, (i) => session(i, 10, H)), ...times(min * 19, (i) => plain(1000 + i, H))]);
    expect(ratioScopeText(wide)).toBe(`表示中 ${min * 20} セッションのうち、合計に入れた推定 ${min} 件(5%)で比べています。`);
  });

  it('推定が覆う範囲を実働でも見る: 判定済み(確信度の低い推定も含む)の実働 ÷ 表示中の実働。実働の記録が無いセッションはどちらにも入れない', () => {
    const b = all([session(0, 10, 2 * H), session(1, 10, H, 0.2), session(2, 10, null), plain(3, 7 * H), plain(4, null)]);
    expect(b.judgedActive).toEqual({ ms: 3 * H, known: 2 });
    expect(b.sessionsWithActive).toBe(3);
    expect(b.activeMs).toBe(10 * H);
    expect(hoursShareText(b.judgedActive.ms / H, b.activeMs / H)).toBe('3 / 10 時間(30%)');
    expect(hoursShareText(37.1, 106.8)).toBe('37.1 / 106.8 時間(35%)');
    expect(hoursShareText(0.1, 0.5)).toBe('6分 / 30分(20%)');
    expect(hoursShareText(3, 10, '実働の記録が無い 2 セッションは除く')).toBe('3 / 10 時間(30%。実働の記録が無い 2 セッションは除く)');
  });

  it('比の幅は、推定の幅の下端・上端を同じ AI の実働で割る', () => {
    const b = { ratioBase: { sessions: 5, hours: 26, low: 16, high: 47.4, activeMs: 1 * H } };
    expect(effortRatioRange(b)).toEqual({ low: 16, high: 47.4 });
    expect(ratioRangeText(effortRatioRange(b))).toBe(`幅${NB}約${NB}16〜47${NB}倍`);
    expect(ratioRangeText({ low: 2, high: 9.94 })).toBe(`幅${NB}約${NB}2〜9.9${NB}倍`);
    expect(effortRatioRange({ ratioBase: { ...b.ratioBase, sessions: 0, activeMs: 0 } })).toBeNull();
    expect(ratioRangeText(null)).toBe('');
  });

  it('表示の丸め: 9.1 倍、100 時間以上は整数、0.1 倍未満と 1 時間の境目', () => {
    // 比は推定の比なので「約」を付け、10 以上は整数、10 未満は小数 1 桁。数と単位の間は改行しない空白
    expect(ratioText(9.149)).toBe(`約${NB}9.1${NB}倍`);
    expect(ratioText(26.12)).toBe(`約${NB}26${NB}倍`);
    expect(ratioText(458.8)).toBe(`約${NB}459${NB}倍`);
    expect(ratioText(null)).toBe('—');
    // 0.1 未満は「約 0 倍」と書かない
    expect(ratioText(0.04)).toBe(`0.1${NB}倍未満`);
    expect(ratioText(0)).toBe(`0.1${NB}倍未満`);
    expect(ratioText(0.1)).toBe(`約${NB}0.1${NB}倍`);
    expect(ratioRangeText({ low: 0.01, high: 0.04 })).toBe(`幅${NB}0.1${NB}倍未満`);
    expect(ratioRangeText({ low: 0.05, high: 2 })).toBe(`幅${NB}0.1${NB}倍未満〜約${NB}2${NB}倍`);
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
    // 1 時間の境目は丸めた後の値で決める(60 分に丸まる値を「1時間(1 時間)」と書かない)
    expect(hoursText(0.9999)).toBe('1 時間');
    expect(hoursPairText(0.9999, [40])).toBe('1 時間');
    expect(hoursPairText(0.99, [40])).toBe('59分(0.99 時間)');
    expect(hoursPairText(0.5, [0.9999])).toBe('30分(0.5 時間)');
    // 並べた相手が 1 時間以上なら、1 時間未満の値に時間の単位を括弧で添える(ごく短い値には添えない)
    expect(hoursPairText(0.15, [40])).toBe('9分(0.15 時間)');
    expect(hoursPairText(0.02, [1])).toBe('1分(0.02 時間)');
    expect(hoursPairText(0.002, [40])).toBe('7秒');
    expect(hoursPairText(0.15, [0.5])).toBe('9分');
    expect(hoursPairText(40, [0.15])).toBe('40 時間');
    expect(hoursRangeText(100.2, 300.4)).toBe('100〜300 時間');
  });
});

describe('判定の出所', () => {
  it('表示中の判定済みセッションの出所を、各判定の記録から数える。項目ごとの出所が無い古い判定は「最後の判定:」で', () => {
    const at = '2026-11-01T00:00:00Z';
    const meta = { backend: 'external', model: 'file-model', ranAt: at };
    const xs = [
      ...times(3, (i) => session(i, 1, H, 0.6, { backend: 'external', model: 'chat-a', ranAt: at })),
      session(10, 1, H, 0.2, { backend: 'copilot-cli', model: 'cli-b', ranAt: at }),
      session(11, 1, H, 0.6, { backend: 'external', model: 'file-model' }),
      plain(12, H),
    ];
    const o = judgmentOrigins(xs);
    expect(o).toEqual({ rows: [{ backend: 'external', model: 'chat-a', n: 3 }, { backend: 'copilot-cli', model: 'cli-b', n: 1 }], unrecorded: 1 });
    const text = judgmentOriginText(o, meta);
    const ext = backendLabel('external');
    const last = `最後の判定: ${ext}・file-model・${dateTime(at)}`;
    expect(text).toBe(`判定: ${ext}・chat-a 3 件、${backendLabel('copilot-cli')}・cli-b 1 件、出所の記録が無い 1 件(${last})`);
    // どれにも項目ごとの出所が無い: ファイル全体の値に「最後の判定:」
    expect(judgmentOriginText(judgmentOrigins([session(0, 1, H)]), meta)).toBe(last);
    expect(judgmentOriginText(judgmentOrigins([]), { backend: null, model: null, ranAt: null })).toBe('最後の判定: 不明');
  });
});

describe('月ごとの値の最後の月', () => {
  it('記録期間の最後の日が月の途中なら「11 月は 23 日まで」。月末・その後の月まで記録があるときは出さない', () => {
    expect(partialMonthText('2026-11', '2026-11-23T10:00:00Z')).toBe('11 月は 23 日まで');
    expect(partialMonthText('2026-11', '2026-11-30T10:00:00Z')).toBeNull();
    expect(partialMonthText('2026-02', '2026-02-28T00:00:00Z')).toBeNull();
    expect(partialMonthText('2026-10', '2026-11-23T10:00:00Z')).toBeNull();
    expect(partialMonthText(undefined, '2026-11-23T10:00:00Z')).toBeNull();
    expect(partialMonthText('2026-11', null)).toBeNull();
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
