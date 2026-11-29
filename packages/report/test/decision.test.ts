// 概況の 4 つの問い(効いているか・どこで効くか・何が効くか・信じてよいか)の計算。
// 費用(lib/cost.ts)・主な工程(lib/main-phase.ts)・工程ごとの行(lib/phase-value.ts)・設定の群(lib/setting-groups.ts)・タスク単位(lib/task-effect.ts)・残存の要約(lib/retention.ts の keptSummary)。
// 数字はどれも架空の値
import { describe, expect, it } from 'vitest';
import { COMPARE_MIN_SESSIONS, COMPARE_MIN_TURNS, resolveCompareRequest } from '../src/lib/compare.ts';
import { COST_PARTIAL_SHORT, COST_PARTIAL_TEXT, costPartial, costPerHumanHour, costScopeShortText, costTally, perHourShortText, perHourText, ratioBaseSessions, USD_PER_AIU, usdText } from '../src/lib/cost.ts';
import { int, percent } from '../src/lib/format.ts';
import { mainPhaseCounts, mainPhaseOf, outOfRangeTurns } from '../src/lib/main-phase.ts';
import { phaseValue, usualPhaseRows } from '../src/lib/phase-value.ts';
import { keptSummary, RETENTION_MIN_SESSIONS, type RetentionItem } from '../src/lib/retention.ts';
import { diffVerdict, diffVerdictText, groupStats, rowHasValue, SETTING_NAMES_MAX, settingTable, splitFolded, usedNames, wikiAnswer } from '../src/lib/setting-groups.ts';
import { bucket } from '../src/lib/aggregate.ts';
import { EFFORT_RATIO_MIN_SESSIONS, SHORT_ACTIVE_CELL, SHORT_ACTIVE_TEXT, hoursText, shortActive, shortRatio } from '../src/lib/effort-ratio.ts';
import { comparableShare, effectCost, effectTimes, effectTimesScopeText, taskEffectState, taskQuality, taskRangeWhyText, taskRatio, taskRetention, taskSessionsFewText } from '../src/lib/task-effect.ts';
import type { TurnTuple } from '../src/lib/turns.ts';
import type { SessionSummary, TaskRow, TasksReport } from '../src/lib/types.ts';
import { VERDICT_RATE_MIN_TURNS, verdictAggregate, type VerdictTuple } from '../src/lib/verdicts.ts';
import { OUTCOMES, PHASES, REQUEST_KINDS } from '../src/shared/turns.ts';

const H = 3_600_000;
const NANO = 1e9;
const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

/** 依頼 1 件の組([工程, 種類, 次の種類, 実働, ...0, nano AIU, 0, 0]) */
function turn(phase: (typeof PHASES)[number], activeMs: number | null, o: { kind?: (typeof REQUEST_KINDS)[number]; next?: (typeof REQUEST_KINDS)[number] | null; nanoAiu?: number | null; aborts?: number; failures?: number } = {}): TurnTuple {
  const next = o.next === undefined ? null : o.next;
  return [PHASES.indexOf(phase), REQUEST_KINDS.indexOf(o.kind ?? 'task'), next == null ? null : REQUEST_KINDS.indexOf(next), activeMs, 1, o.failures ?? 0, 0, o.aborts ?? 0, 0, 0, 0, 0, o.nanoAiu ?? null, 0, 0];
}

/** 架空のセッション(集計の読む項目を最小限で埋める) */
function session(id: string, o: Partial<SessionSummary> & { nano?: number | null; premium?: number | null; hours?: number | null; confidence?: number } = {}): SessionSummary {
  const { nano = null, premium = null, hours = null, confidence = 0.6, ...rest } = o;
  return {
    id,
    turns: rest.turnRows?.length ?? 0,
    autopilotContinuations: 0,
    tools: { total: 0, internal: 0, byName: {}, mcp: {}, issues: {}, durations: {}, outliers: {} },
    lines: { added: 0, removed: 0, source: 'none' },
    skills: {},
    agents: { total: 0, failed: 0, byName: {} },
    hooks: { total: 0, byType: {} },
    instructions: {},
    wiki: null,
    friction: { compactions: 0, aborts: 0, errors: 0, permissionRequests: 0, askUser: 0, modelChanges: 0, modeChanges: 0, toolFailures: 0, subagentFailures: 0 },
    durationMs: 0,
    activeMs: H,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: null,
    tokens: { input: null, output: 0, cacheRead: null, cacheWrite: null, reasoning: null, premiumRequests: premium, nanoAiu: nano, requests: null, source: 'none' },
    exec: { modes: {}, modesInferred: 0, efforts: {}, modelEfforts: {}, mainModelEfforts: {}, initiators: {}, context: null, latency: {} },
    judgment: hours == null ? null : ({ hours, low: hours / 2, high: hours * 2, confidence, effects: { instructions: null, wiki: null, skillsAgents: null } } as SessionSummary['judgment']),
    turnVerdicts: [],
    ...rest,
  } as unknown as SessionSummary;
}

describe('AI の費用(定価換算の目安)', () => {
  it('単価は公式の 1 AI クレジット = $0.01 で、USD は「$123.45」の形。1 セント未満は 0 に丸めない', () => {
    expect(USD_PER_AIU).toBe(0.01);
    expect(usdText(123.45)).toBe('$123.45');
    expect(usdText(1234.5)).toBe('$1,234.50');
    expect(usdText(0)).toBe('$0.00');
    expect(usdText(0.001)).toBe('$0.01 未満');
    expect(usdText(null)).toBe('—');
  });

  it('AIU の記録があるものだけ足し、premium request だけのもの・記録の無いものは件数だけ数える', () => {
    const t = costTally([session('a', { nano: 300 * NANO }), session('b', { nano: 200 * NANO }), session('c', { premium: 3 }), session('d')]);
    expect(t).toMatchObject({ sessions: 4, withAiu: 2, premiumOnly: 1, noRecord: 1, aiu: 500 });
    expect(t.usd).toBeCloseTo(5);
    // 主役の枠の値の下の短い 1 行(premium request だけの数は「信じてよいか」の AIU の行)。全部にあれば「全 n セッション分」
    expect(costScopeShortText(t, int)).toBe('AIU の記録がある 2 / 4 セッション分');
    expect(costScopeShortText(costTally([session('a', { nano: NANO }), session('b', { nano: NANO })]), int)).toBe('AIU の記録がある全 2 セッション分');
    // 記録が一部だけなら注意(額は実際より少なく出る)
    expect(costPartial(t)).toBe(true);
    expect(costPartial(costTally([session('a', { nano: NANO })]))).toBe(false);
    expect(COST_PARTIAL_TEXT).toBe('記録が一部だけなので、実際より少なく出ます');
    expect(COST_PARTIAL_SHORT).toBe('実際より少なく出ます');
    // 足したセッションが無ければ金額は無い(0 ドルと書かない)
    expect(costTally([session('c', { premium: 1 })]).usd).toBeNull();
  });

  it('等分の重みを掛けて足し、重みが 0 のセッションは母集団に入れない', () => {
    const xs = [session('a', { nano: 100 * NANO }), session('b', { nano: 100 * NANO }), session('c', { nano: 100 * NANO })];
    const w: Record<string, number> = { a: 1, b: 0.5, c: 0 };
    const t = costTally(xs, (s) => w[s.id]);
    expect(t.sessions).toBe(2);
    expect(t.aiu).toBeCloseTo(150);
  });

  it('推定人手 1 時間あたりの費用は、推定(確信度の低いものを除く)と AIU の両方があるセッションで、下限に届かなければ出さない', () => {
    const min = COMPARE_MIN_SESSIONS;
    const ok = times(min, (i) => session(`s${i}`, { nano: 100 * NANO, hours: 10 }));
    const r = costPerHumanHour([...ok, session('low', { nano: 100 * NANO, hours: 10, confidence: 0.2 }), session('noaiu', { hours: 10 })]);
    expect(r.sessions).toBe(min);
    expect(r.perHour).toBeCloseTo(0.1); // $1 ÷ 10 時間
    const few = costPerHumanHour(ok.slice(0, min - 1));
    expect(few).toMatchObject({ perHour: null, why: 'few', sessions: min - 1 });
    expect(costPerHumanHour([session('x', { nano: NANO })])).toMatchObject({ perHour: null, why: 'none' });
  });

  it('推定人手工数の合計が 0 時間なら、「両方があるセッションが無い」ではなく 0 時間だと書く', () => {
    const min = COMPARE_MIN_SESSIONS;
    const zero = costPerHumanHour(times(min, (i) => session(`z${i}`, { nano: NANO, hours: 0 })));
    expect(zero).toMatchObject({ perHour: null, why: 'zero', sessions: min });
    const scope = '比の母集団(推定と実働の記録の両方がある 9 セッション)';
    expect(perHourText(zero, scope, int)).toBe(`${scope}のうち、推定人手工数と AIU の記録の両方がある ${min} セッションの推定人手工数の合計が 0 時間なので出していません`);
    expect(perHourText(costPerHumanHour([]), scope, int)).toBe(`${scope}に、推定人手工数と AIU の記録の両方があるセッションが無いので出していません`);
    // 主役の枠の短い 1 行(母集団の全文は「信じてよいか」)
    expect(perHourShortText(zero, int)).toBe(`推定と AIU の両方がある ${min} セッションの推定が計 0 時間です`);
    expect(perHourShortText(costPerHumanHour([]), int)).toBe('推定と AIU の両方があるセッションがありません');
    const few = costPerHumanHour(times(min - 1, (i) => session(`f${i}`, { nano: NANO, hours: 1 })));
    expect(perHourShortText(few, int)).toBe(`推定と AIU の両方がある ${min - 1} セッションで、下限 ${min} 件に届きません`);
    const ok = costPerHumanHour(times(min, (i) => session(`o${i}`, { nano: NANO, hours: 1 })));
    expect(perHourShortText(ok, int)).toBe(`推定と AIU の両方がある ${min} セッション`);
  });

  it('セッションが主役のときの母集団は、比と同じ(合計に入れる推定と実働の記録の両方がある)セッション', () => {
    const xs = [session('a', { hours: 2 }), session('b', { hours: 2, activeMs: null }), session('c', { hours: 2, confidence: 0.1 }), session('d')];
    expect(ratioBaseSessions(xs).map((s) => s.id)).toEqual(['a']);
  });
});

describe('主な工程', () => {
  it('実働のいちばん長い工程。同じなら依頼の多い工程、それも同じなら PHASES の順', () => {
    expect(mainPhaseOf([turn('research', 10), turn('implement', 30), turn('research', 10)])).toBe('implement');
    expect(mainPhaseOf([turn('research', 20), turn('implement', 10), turn('implement', 10)])).toBe('implement');
    expect(mainPhaseOf([turn('verify', 10), turn('research', 10)])).toBe('research');
  });
  it('依頼の記録が無い・実働の記録が無い(合計 0)なら決まらない', () => {
    expect(mainPhaseOf(undefined)).toBeNull();
    expect(mainPhaseOf([turn('research', null), turn('implement', 0)])).toBeNull();
    const c = mainPhaseCounts([{ turnRows: [turn('verify', 5)] }, { turnRows: [] }, {}]);
    expect(c.byPhase.verify).toBe(1);
    expect(c.none).toBe(2);
  });
  it('工程の番号が範囲外の依頼は、主な工程にも「どこで効くか」にも入れず(調査に入れない)、捨てた数を数える', () => {
    const bad = (activeMs: number): TurnTuple => [99, 0, null, activeMs, 1, 0, 0, 0, 0, 0, 0, 0, 10 * NANO, 0, 0];
    const neg = (activeMs: number): TurnTuple => [-1, 0, null, activeMs, 1, 0, 0, 0, 0, 0, 0, 0, null, 0, 0];
    const rows = [bad(100 * H), neg(50 * H), turn('verify', H)];
    expect(mainPhaseOf(rows)).toBe('verify');
    expect(outOfRangeTurns([{ turnRows: rows }])).toBe(2);
    const pv = phaseValue([{ turns: rows.length, turnRows: rows }]);
    expect(pv.dropped).toBe(2);
    expect(pv.rows.map((r) => r.phase)).toEqual(['verify']);
    expect(pv.total.turns).toBe(1);
    expect(pv.total.activeMs).toBe(H);
    expect(pv.total.aiuTurns).toBe(0);
    // 全部が範囲外のセッションは、工程の行を作らない
    expect(phaseValue([{ turns: 1, turnRows: [bad(H)] }]).rows).toEqual([]);
  });
});

describe('どこで効くか(工程ごとの行)', () => {
  it('依頼・実働の割合・記録のある依頼の費用・詰まりと直しの割合。割合は分母が下限に届かなければ出さない', () => {
    const n = COMPARE_MIN_TURNS;
    const rows = [...times(n, (i) => turn('implement', H, { nanoAiu: i === 0 ? null : 50 * NANO, next: 'fix', failures: i === 1 ? 1 : 0 })), turn('research', H, { nanoAiu: 10 * NANO, next: 'task' })];
    const pv = phaseValue([{ turns: rows.length, turnRows: rows }]);
    const impl = pv.rows.find((r) => r.phase === 'implement')!;
    expect(impl.turns).toBe(n);
    expect(impl.aiuTurns).toBe(n - 1);
    expect(impl.usd).toBeCloseTo((n - 1) * 50 * 0.01);
    expect(impl.activeShare).toBeCloseTo(n / (n + 1));
    expect(impl.stuckRate).toBeCloseTo(1 / n);
    expect(impl.fixRate).toBe(1);
    const res = pv.rows.find((r) => r.phase === 'research')!;
    expect(res.stuckRate).toBeNull();
    expect(res.fixRate).toBeNull();
    // AIU の記録が 1 件も無い工程は費用を出さない(0 ドルにしない)
    expect(phaseValue([{ turns: 1, turnRows: [turn('verify', H)] }]).rows[0].usd).toBeNull();
    expect(pv.total.turns).toBe(n + 1);
  });

  it('普段の工程ごとの採用率・役に立った率は、分母が VERDICT_RATE_MIN_TURNS に届かなければ出さない', () => {
    const min = VERDICT_RATE_MIN_TURNS;
    const v = (turn: number, outcome: (typeof OUTCOMES)[number], phase: number, mismatch: number | null = null): VerdictTuple => [turn, 0, OUTCOMES.indexOf(outcome), mismatch, phase, 80];
    const vs = [...times(min, (i) => v(i + 1, i === 0 ? 'fix_content' : 'as_is', 0, i === 0 ? 1 : null)), v(min + 1, 'helpful', 1)];
    const agg = verdictAggregate([{ turnVerdicts: vs }], ['設計', 'テスト']);
    const rows = usualPhaseRows(agg);
    expect(rows.map((r) => r.name)).toEqual(['設計', 'テスト']);
    expect(rows[0].adoptRate).toBeCloseTo((min - 1) / min);
    expect(rows[0].topMismatch?.count).toBe(1);
    expect(rows[1].helpfulRate).toBeNull();
    expect(rows[1].topMismatch).toBeNull();
  });
});

describe('何が効くか(設定の群)', () => {
  const effort = (model: string, e: string): Partial<SessionSummary> => ({ exec: { mainModelEfforts: { [model]: { [e]: 10 } } } as unknown as SessionSummary['exec'] });
  const reworkRows = (clean: boolean): TurnTuple[] => [turn('implement', H), turn('implement', H, { kind: clean ? 'task' : 'fix' })];

  it('モデルと強度は本体の主な組ごと。決まらないものは混在、記録の無いものは記録なし(最後に並べる)', () => {
    const min = COMPARE_MIN_SESSIONS;
    const xs = [
      ...times(min + 1, (i) => session(`a${i}`, { ...effort('m-a', 'high'), turnRows: reworkRows(true) })),
      ...times(min, (i) => session(`b${i}`, { ...effort('m-b', 'low'), turnRows: reworkRows(i > 0) })),
      session('mix', { exec: { mainModelEfforts: { 'm-a': { high: 5 }, 'm-b': { low: 5 } } } as unknown as SessionSummary['exec'] }),
      session('none'),
    ];
    const t = settingTable(xs, 'model');
    expect(t.rows.map((r) => r.label)).toEqual(['m-a · high', 'm-b · low', '混在', '記録なし']);
    const a = t.rows[0];
    expect(a.stats.noRework).toMatchObject({ scored: min + 1, clean: min + 1, rate: 1 });
    // 差はこの群 − ほかの群すべて(ほかの採点できたセッションは b の群だけ)
    expect(a.diff!.d).toBeCloseTo(1 - (min - 1) / min);
    expect(a.diff!.ci).not.toBeNull();
    // m-a には強度が 1 つ(high)しか無いので、推論強度どうしではなくモデルどうしで開く(A と B が同じにならない)
    expect(a.compare).toEqual({ kind: 'model', a: 'm-a', b: 'm-b', effort: '' });
    // 件数が下限に届かない群は割合も差も出さない
    const mix = t.rows[2];
    expect(mix.stats.noRework.rate).toBeNull();
    expect(mix.diff).toBeNull();
    expect(mix.compare).toBeNull();
    // 値が 1 つも出ない群(混在・記録なし)は畳む
    const parts = splitFolded(t.rows, false);
    expect(parts.shown.map((r) => r.label)).toEqual(['m-a · high', 'm-b · low']);
    expect(parts.folded.map((r) => r.label)).toEqual(['混在', '記録なし']);
    expect(rowHasValue(mix, true)).toBe(false);
  });

  it('群の「比べる」は A と B が違う組だけ: 強度が 2 つ以上あるモデルは推論強度どうし、1 つだけならモデルどうし、相手が無ければ出さない', () => {
    const min = COMPARE_MIN_SESSIONS;
    const xs = [...times(min, (i) => session(`a${i}`, effort('m-a', 'high'))), ...times(min, (i) => session(`b${i}`, effort('m-b', 'high'))), ...times(min, (i) => session(`c${i}`, effort('m-b', 'low')))];
    const rows = settingTable(xs, 'model').rows;
    const of = (label: string) => rows.find((r) => r.label === label)!.compare;
    expect(of('m-b · high')).toEqual({ kind: 'effort', model: 'm-b', effort: 'high' });
    expect(of('m-b · low')).toEqual({ kind: 'effort', model: 'm-b', effort: 'low' });
    // m-a は high だけ。同じ強度のある m-b とモデルどうしで、強度は high
    expect(of('m-a · high')).toEqual({ kind: 'model', a: 'm-a', b: 'm-b', effort: 'high' });
    // モデルも強度も 1 つしか無ければ「比べる」を出さない
    expect(settingTable(xs.slice(0, min), 'model').rows[0].compare).toBeNull();
    // 「比べる」の側でも、A と B が同じになる選び方にはしない
    const cs = xs as unknown as Parameters<typeof resolveCompareRequest>[0];
    expect(resolveCompareRequest(cs, { kind: 'effort', model: 'm-b', effort: 'high' }, 'high')).toEqual({ kind: 'effort', model: 'm-b', a: 'high', b: 'low' });
    expect(resolveCompareRequest(cs, { kind: 'effort', model: 'm-a', effort: 'high' }, 'high')).toEqual({ kind: 'model', a: 'm-a', b: 'm-b', effort: 'high' });
    expect(resolveCompareRequest(cs, { kind: 'model', a: 'm-a', b: 'm-a', effort: 'high' })).toEqual({ kind: 'model', a: 'm-a', b: 'm-b', effort: 'high' });
    const one = xs.slice(0, min) as unknown as Parameters<typeof resolveCompareRequest>[0];
    expect(resolveCompareRequest(one, { kind: 'effort', model: 'm-a', effort: 'high' })).toBeNull();
    for (const r of [resolveCompareRequest(cs, { kind: 'effort', model: 'm-a', effort: 'high' }), resolveCompareRequest(cs, { kind: 'effort', model: 'm-b', effort: 'low' }, 'low')]) {
      expect(r && r.kind !== 'wiki' && r.a !== r.b).toBe(true);
    }
  });

  it('群の値に AI の変更の残存を持たない(残存は「比べる」で条件をそろえて比べる)', () => {
    const s = groupStats([session('a')]);
    expect('retention' in s).toBe(false);
    for (const r of settingTable([session('a')], 'model').rows) expect('retention' in r.stats).toBe(false);
  });

  it('判断に使える列(手戻りなし・人手 ÷ 実働・採用率)のどれも出ない群は、実働・費用の平均が出ていても畳む', () => {
    const min = COMPARE_MIN_SESSIONS;
    const asIs = (n: number): VerdictTuple[] => times(n, (i) => [i + 1, 0, OUTCOMES.indexOf('as_is'), null, -1, 80]);
    const xs = [
      // 実働と費用だけ(依頼の記録が無いので手戻りを採点できず、判定も無い)
      ...times(min, (i) => session(`act${i}`, { ...effort('m-a', 'high'), nano: NANO })),
      // 推定人手工数 ÷ AI の実働だけ
      ...times(min, (i) => session(`rat${i}`, { ...effort('m-b', 'high'), hours: 2 })),
      // 採用率だけ(LLM の判定)
      ...times(min, (i) => session(`adp${i}`, { ...effort('m-c', 'high'), turnVerdicts: asIs(VERDICT_RATE_MIN_TURNS) })),
    ];
    const rows = settingTable(xs, 'model').rows;
    const act = rows.find((r) => r.label === 'm-a · high')!;
    expect(act.stats.active.mean).not.toBeNull();
    expect(act.stats.cost.mean).not.toBeNull();
    expect(rowHasValue(act, true)).toBe(false);
    expect(rowHasValue(rows.find((r) => r.label === 'm-b · high')!, false)).toBe(true);
    const adp = rows.find((r) => r.label === 'm-c · high')!;
    expect(adp.stats.adopt.rate).not.toBeNull();
    // 採用率は、依頼ごとの判定を出すときだけ判断に使える列に入る
    expect(rowHasValue(adp, true)).toBe(true);
    expect(rowHasValue(adp, false)).toBe(false);
    const parts = splitFolded(rows, true);
    expect(parts.shown.map((r) => r.label).sort()).toEqual(['m-b · high', 'm-c · high']);
    // 畳んだ群も、開けば実働・費用の値はそのまま
    expect(parts.folded.map((r) => r.label)).toEqual(['m-a · high']);
    expect(parts.folded[0].stats.active.mean).toBe(act.stats.active.mean);
    // 使った / 使わなかったの組(割らない): 2 行とも実働だけなら組ごと畳む
    const onlyActive = times(min * 2, (i) => session(`k${i}`, i < min ? { skills: { a: [1, 0, 0] } } : {}));
    const pair = splitFolded(settingTable(onlyActive, 'skill').rows, false);
    expect(pair.shown).toEqual([]);
    expect(pair.folded.map((r) => r.side)).toEqual(['used', 'unused']);
    // 使わなかった側(比べる相手)にだけ判断に使える値があっても、使った側に無ければ組ごと畳む
    const judged = session('j', { hours: 2 }).judgment;
    const unusedOnly = onlyActive.map((s, i) => (i >= min ? { ...s, judgment: judged } : s));
    const u = splitFolded(settingTable(unusedOnly, 'skill').rows, false);
    expect(u.shown).toEqual([]);
    expect(u.folded.map((r) => r.side)).toEqual(['used', 'unused']);
    expect(rowHasValue(u.folded[1], false)).toBe(true);
    // 使った側に値があれば組ごと残す
    const usedOnly = onlyActive.map((s, i) => (i < min ? { ...s, judgment: judged } : s));
    expect(splitFolded(settingTable(usedOnly, 'skill').rows, false).shown.map((r) => r.side)).toEqual(['used', 'unused']);
  });

  it('「使った / 使わなかった」の組は割らずに畳む(使った側に値があれば、使わなかった側が 0 件でも残す)', () => {
    const min = COMPARE_MIN_SESSIONS;
    const xs = times(min * 2, (i) => session(`s${i}`, { skills: { all: [1, 0, 0] }, turnRows: reworkRows(true) }));
    const t = settingTable(xs, 'skill');
    // 使わなかった側は 0 件で値が無いが、使った側に値があるので組ごと表に残す
    const parts = splitFolded(t.rows, false);
    expect(parts.shown.map((r) => r.side)).toEqual(['used', 'unused']);
    expect(parts.folded).toEqual([]);
  });

  it('skill・agent・MCP は、使ったセッションが下限以上の名前ごとに「使った / 使わなかった」の 2 行(上位の数まで)', () => {
    const min = COMPARE_MIN_SESSIONS;
    const names = times(SETTING_NAMES_MAX + 1, (i) => `skill-${i}`);
    const xs = times(min * 2, (i) => session(`s${i}`, { skills: Object.fromEntries(names.map((n) => [n, [1, 0, 0]])), turnRows: reworkRows(true) }));
    xs.push(session('rare', { skills: { rare: [1, 0, 0] } }));
    expect(usedNames(xs, 'skill').at(-1)).toEqual({ name: 'rare', sessions: 1 });
    const t = settingTable(xs, 'skill');
    expect(t.rows).toHaveLength(SETTING_NAMES_MAX * 2);
    expect(t.omitted).toBe(1);
    expect(t.rows[0]).toMatchObject({ name: 'skill-0', side: 'used' });
    expect(t.rows[1]).toMatchObject({ name: 'skill-0', side: 'unused' });
    expect(t.rows[1].diff).toBeUndefined();
    // 下限に届く名前が無ければ理由
    expect(settingTable(xs.slice(0, min - 1), 'agent').empty).toContain(`${min} 件以上`);
  });

  it('llm-wiki の答え: 記録(手戻りの割合と差)と LLM の見立て(ページの役立った率・効果の分布)を分けて返す', () => {
    const min = COMPARE_MIN_SESSIONS;
    const ref = (i: number, effect: number | null, pages: [number, 'yes' | 'no' | 'unknown'][]) =>
      session(`r${i}`, {
        wiki: { indexReads: 1, pageReads: pages.length, skillCalls: 0, writes: 0, otherCalls: 0, pages: pages.map(([p]) => p) },
        turnRows: reworkRows(true),
        judgment: { hours: 1, low: 1, high: 1, confidence: 0.6, effects: { instructions: null, wiki: effect, skillsAgents: null }, wikiPages: pages } as unknown as SessionSummary['judgment'],
      });
    const xs = [ref(0, 2, [[0, 'yes']]), ref(1, 1, [[0, 'yes'], [1, 'no']]), ref(2, 0, [[1, 'yes']]), ref(3, -1, [[0, 'yes']]), ref(4, null, [[1, 'yes']]), ...times(min, (i) => session(`n${i}`, { turnRows: reworkRows(i > 1) }))];
    const w = wikiAnswer(xs, ['a.md', 'b.md']);
    expect(w.ref).toMatchObject({ sessions: min, scored: min, clean: min, rate: 1 });
    expect(w.noref.rate).toBeCloseTo((min - 2) / min);
    expect(w.diff!.d).toBeCloseTo(2 / min);
    expect(w.pages).toMatchObject({ yes: 5, no: 1, rate: 5 / 6 });
    expect(w.effects).toEqual({ judged: 4, helped: 2, none: 1, hurt: 1 });
    // 大きな字の横に出す、差があるかの読み(差の幅から決める)
    expect(w.verdict).toBe(diffVerdict(w.diff));
    expect(wikiAnswer(xs.slice(0, 2), ['a.md', 'b.md']).verdict).toBe('few');
  });

  it('差があるかの 1 文: 幅が 0 をまたげば「差があるとは言えません」、またがなければ「差があります」と相関の断り', () => {
    const min = COMPARE_MIN_SESSIONS;
    expect(diffVerdict(null)).toBe('few');
    expect(diffVerdict({ d: 0.1, ci: null })).toBe('noCi');
    expect(diffVerdict({ d: 0.08, ci: [-0.1, 0.2] })).toBe('none');
    expect(diffVerdict({ d: 0.2, ci: [0.05, 0.3] })).toBe('diff');
    expect(diffVerdict({ d: -0.2, ci: [-0.3, -0.05] })).toBe('diff');
    expect(diffVerdictText('none', min)).toBe('差があるとは言えません(幅が 0 をまたぐ)');
    expect(diffVerdictText('diff', min)).toBe('差があります(幅が 0 をまたがない)。相関で、原因とは限りません');
    expect(diffVerdictText('few', min)).toContain(`${min} 件に届かない`);
  });
});

describe('タスク単位(効いているか)', () => {
  const row = (id: string, comparable: boolean, verdicts: TaskRow['verdicts'] = null, o: Partial<TaskRow> = {}): TaskRow => ({ id, comparable, verdicts, humanHours: 0, aiActiveMs: 0, ...o }) as unknown as TaskRow;
  const report = (items: TaskRow[], links: TasksReport['links'], s: Partial<TasksReport['summary']> = {}): TasksReport =>
    ({ items, links, summary: { tasks: items.length, included: items.filter((t) => t.comparable).length, ratioMin: 2, ratio: 3, verdictMin: VERDICT_RATE_MIN_TURNS, workMs: 100 * H, ...s } }) as unknown as TasksReport;
  const link = (counted: string[]): TasksReport['links'][string] => ({ taskIds: counted, countedTaskIds: counted, source: 'manual', reason: '' });

  /** K のタスクに数えるセッションを下限まで足すための、T5 だけに紐づいたセッションの数(a・b と合わせて下限ちょうど) */
  const pad = EFFORT_RATIO_MIN_SESSIONS - 2;

  /**
   * 比べられる完了タスク T1・T2・T3・T5 と、比べないタスク T4。
   * a(T1 だけ。推定 4 時間、実働 1 時間)・b(T1 と T2 に等分。推定 6 時間、実働 2 時間)・c(T3。実働の記録なし)・d(T2。確信度の低い推定、実働 1 時間)・
   * f0〜(T5 だけ。推定 2 時間、実働 1 時間、AIU の記録なし。K のタスクに数える推定と実働の記録の両方があるセッションを、a・b と合わせて下限ちょうどにする)。
   * タスクの値(集計の humanHours・aiActiveMs)は、Rust の決まり(等分・確信度の低い推定は入れない・実働の記録なしは 0)で足したもの
   */
  const fixture = () => {
    const fillers = times(pad, (i) => `f${i}`);
    const tasks = report(
      [
        row('T1', true, null, { humanHours: 4 + 3, aiActiveMs: H + H }),
        row('T2', true, null, { humanHours: 3, aiActiveMs: H + H }),
        row('T3', true, null, { humanHours: 2, aiActiveMs: 0 }),
        row('T4', false, null, { humanHours: 50, aiActiveMs: 10 * H }),
        row('T5', true, null, { humanHours: 2 * pad, aiActiveMs: pad * H }),
      ],
      { a: link(['T1']), b: link(['T1', 'T2']), c: link(['T3']), d: link(['T2']), e: link(['T4']), ...Object.fromEntries(fillers.map((id) => [id, link(['T5'])])) },
    );
    const all = [
      session('a', { hours: 4, activeMs: H, nano: 100 * NANO }),
      session('b', { hours: 6, activeMs: 2 * H, nano: 100 * NANO }),
      session('c', { hours: 2, activeMs: null, nano: 100 * NANO }),
      session('d', { hours: 10, confidence: 0.1, activeMs: H, nano: 100 * NANO }),
      session('e', { hours: 50, activeMs: 10 * H, nano: 100 * NANO }),
      ...fillers.map((id) => session(id, { hours: 2, activeMs: H })),
    ];
    return { tasks, all };
  };

  it('主役の比は、比べられる完了タスクのうち実働の記録があるタスク(K)の推定人手工数 ÷ AI の実働。幅は等分で足し、確信度の低い推定は入れない', () => {
    const { tasks, all } = fixture();
    const r = taskRatio(tasks, all);
    // T3 は紐づいたセッション c に実働の記録が無いので入れない(N = 4、K = 3)
    expect(r).toMatchObject({ included: 4, base: 3, hours: 10 + 2 * pad, activeMs: (4 + pad) * H, rangeWhy: null });
    expect([...r.baseIds].sort()).toEqual(['T1', 'T2', 'T5']);
    // K のタスクに数える推定と実働の記録の両方があるセッション: a・b・f0〜(d は確信度が低い、c は K のタスクに数えない。b は 2 つのタスクに数えても 1 件)
    expect(r.sessions).toBe(EFFORT_RATIO_MIN_SESSIONS);
    // 幅: a(2〜8)+ b の半分ずつ(1.5〜6)を T1 と T2 に + f0〜(1〜4 ずつ)、d は確信度が低いので入れない
    expect(r.low).toBeCloseTo(2 + 1.5 + 1.5 + pad);
    expect(r.high).toBeCloseTo(8 + 6 + 6 + 4 * pad);
    const st = taskEffectState(tasks, all);
    expect(st.mode).toBe('tasks');
    if (st.mode !== 'tasks') throw new Error('タスク単位になっていません');
    expect(st.ratio).toBeCloseTo((10 + 2 * pad) / (4 + pad));
    expect(st.range!.low).toBeCloseTo((5 + pad) / (4 + pad));
    expect(st.range!.high).toBeCloseTo((20 + 4 * pad) / (4 + pad));
    // 主役の組の下の共通の 1 行は、N と K を言い分ける
    expect(effectTimesScopeText({ base: 'tasks', n: st.base }, { shown: 99, included: st.included })).toBe('実働の記録がそろった比べられる完了タスク 3 件(4 件のうち)の合計');
    // K = N なら件数だけ
    expect(effectTimesScopeText({ base: 'tasks', n: 3 }, { shown: 99, included: 3 })).toBe('比べられる完了タスク 3 件の合計');
  });

  it('K が下限に届かなければセッション単位に戻し、理由を分ける。比べられる完了タスクが下限に届かないとき・実働が 0 のときも', () => {
    const { tasks, all } = fixture();
    expect(taskEffectState(null)).toMatchObject({ mode: 'sessions', why: 'none' });
    expect(taskEffectState({ ...tasks, summary: { ...tasks.summary, ratioMin: 4 } }, all)).toMatchObject({ mode: 'sessions', why: 'fewActive', included: 4, base: 3, sessions: EFFORT_RATIO_MIN_SESSIONS, min: 4 });
    expect(taskEffectState({ ...tasks, summary: { ...tasks.summary, ratioMin: 5 } }, all)).toMatchObject({ mode: 'sessions', why: 'few', included: 4, sessions: null });
    const ids = times(EFFORT_RATIO_MIN_SESSIONS, (i) => `z${i}`);
    const zero = report([row('T1', true), row('T2', true)], Object.fromEntries(ids.map((id, i) => [id, link([i % 2 ? 'T2' : 'T1'])])));
    expect(taskEffectState(zero, ids.map((id) => session(id, { hours: 1 })))).toMatchObject({ mode: 'sessions', why: 'noRatio' });
    // 所要で割った比(summary.ratio)は主役の比に使わない: 所要の比が無くても主役は出る
    expect(taskEffectState({ ...tasks, summary: { ...tasks.summary, ratio: null } }, all).mode).toBe('tasks');
  });

  it('1 つのセッションをいくつかのタスクに等分しても、K のタスクに数える重ならないセッションが下限に届かなければタスク単位にしない(件数と理由を出す)', () => {
    // 実働 30 秒・推定 10 時間の 1 セッションを 5 つのタスクに紐づける(タスクの数は下限 5 件に届く)
    const ids = times(5, (i) => `T${i + 1}`);
    const tasks = report(
      ids.map((id) => row(id, true, null, { humanHours: 10 / 5, aiActiveMs: 30_000 / 5 })),
      { x: link(ids) },
      { ratioMin: 5 },
    );
    const all = [session('x', { hours: 10, activeMs: 30_000 })];
    const r = taskRatio(tasks, all);
    expect(r).toMatchObject({ included: 5, base: 5, sessions: 1 });
    // 下限を見なければ、この 1 件の推定だけで約 1,200 倍の比が出てしまう
    expect(r.hours / (r.activeMs / H)).toBeCloseTo(1200);
    const st = taskEffectState(tasks, all);
    expect(st).toMatchObject({ mode: 'sessions', why: 'fewSessions', included: 5, base: 5, sessions: 1, sessionMin: EFFORT_RATIO_MIN_SESSIONS });
    expect(taskSessionsFewText(st as { sessions: number; sessionMin: number })).toBe(`比べられる完了タスクに数えるセッション(推定と実働の記録の両方があるもの)が 1 件で、下限 ${EFFORT_RATIO_MIN_SESSIONS} 件に届きません`);
    // セッションが主役のときの費用(1 時間あたりも、セッション単位の比の母集団で数える)
    expect(effectCost(st, all, all, tasks).mode).toBe('sessions');
  });

  it('K のタスクに数える重ならないセッションが下限ちょうどならタスク単位で出す。確信度の低い推定・実働の記録が無いセッション・K に入らないタスクのセッションは数えない', () => {
    const min = EFFORT_RATIO_MIN_SESSIONS;
    const ids = times(5, (i) => `T${i + 1}`);
    const at = (n: number) => {
      const sids = times(n, (i) => `s${i}`);
      // どのセッションも 5 つのタスクすべてに等分する(セッションの数は 1 件ずつ)
      const tasks = report(
        [...ids.map((id) => row(id, true, null, { humanHours: (2 * n) / 5, aiActiveMs: (n * H) / 5 })), row('T9', true, null, { humanHours: 3, aiActiveMs: 0 })],
        { ...Object.fromEntries(sids.map((id) => [id, link(ids)])), low: link(['T1']), off: link(['T9']) },
        { ratioMin: 5 },
      );
      const all = [...sids.map((id) => session(id, { hours: 2, activeMs: H })), session('low', { hours: 50, confidence: 0.1, activeMs: H }), session('off', { hours: 3, activeMs: null })];
      return { tasks, all };
    };
    const ok = at(min);
    expect(taskRatio(ok.tasks, ok.all).sessions).toBe(min);
    const st = taskEffectState(ok.tasks, ok.all);
    expect(st).toMatchObject({ mode: 'tasks', base: 5, included: 6, sessions: min, sessionMin: min });
    const few = at(min - 1);
    expect(taskEffectState(few.tasks, few.all)).toMatchObject({ mode: 'sessions', why: 'fewSessions', sessions: min - 1 });
  });

  it('セッションの推定がタスクの集計と合わない・幅の記録が無い推定があるときは、幅を出さず理由を書く', () => {
    const { tasks, all } = fixture();
    const off = { ...tasks, items: tasks.items.map((t) => (t.id === 'T1' ? { ...t, humanHours: 99 } : t)) };
    expect(taskRatio(off, all)).toMatchObject({ rangeWhy: 'mismatch', low: null, high: null });
    const noRange = all.map((s) => (s.id === 'a' ? { ...s, judgment: { ...s.judgment!, low: null } } : s));
    expect(taskRatio(tasks, noRange)).toMatchObject({ rangeWhy: 'noRange', low: null });
    const st = taskEffectState(off, all);
    expect(st.mode === 'tasks' && st.range).toBe(null);
    expect(taskRangeWhyText('mismatch')).toContain('幅は出していません');
  });

  it('主役の組(2 つの時間)は比と同じ母集団: タスク単位は K のタスクの推定人手工数・幅と AI の実働の合計。AI の実働が分・秒で書く長さなら比の行に注意', () => {
    const { tasks, all } = fixture();
    const st = taskEffectState(tasks, all);
    if (st.mode !== 'tasks') throw new Error('タスク単位になっていません');
    // タスク単位ではセッションの集計(o)を使わない
    const o = bucket('all', '全体', []);
    const t = effectTimes(st, o, true);
    expect(t).toMatchObject({ base: 'tasks', human: { hours: st.hours, low: st.low, high: st.high }, aiMs: st.activeMs, ratio: st.ratio, range: st.range, short: false, n: st.base });
    // 比は 2 つの時間の比と同じ値(組と比の行で母集団が食い違わない)
    expect(t.ratio).toBeCloseTo(t.human!.hours / (t.aiMs! / H));
    // 2 つの時間の下の共通の 1 行は、実働の記録がそろった比べられる完了タスク(K)の数
    expect(effectTimesScopeText(t, { shown: 0, included: st.base })).toBe(`比べられる完了タスク ${int(st.base)} 件の合計`);
    // AI の実働が 1 時間に届かない(分・秒で書く)なら注意。境目は時間の書き方が切り替わる所と同じ(丸めて 60 分になる値は「1 時間」で注意しない)
    expect(effectTimes({ ...st, activeMs: 8 * 60_000 }, o, true).short).toBe(true);
    expect(effectTimes({ ...st, activeMs: 59.9 * 60_000 }, o, true).short).toBe(false);
    for (const m of [0.5, 30, 59.4, 59.6, 60, 61, 125]) expect(shortActive(m / 60), `${m} 分`).toBe(!hoursText(m / 60).endsWith('時間'));
    expect(SHORT_ACTIVE_TEXT).toBe('AI の実働が短く、比は数十秒の違いで大きく動きます');
  });

  it('主役の組(セッション単位): 比を出すときは推定と実働の記録の両方があるセッションの合計、出さないときは人手の推定を出さず、AI の時間は表示中の全セッションの実働', () => {
    const none = taskEffectState(null);
    const judgedXs = times(EFFORT_RATIO_MIN_SESSIONS, (i) => session(`s${i}`, { hours: 3, activeMs: H / 2 }));
    // 実働の記録が無い推定と、未判定のセッション(どちらも 2 つの時間に入れない)
    const xs = [...judgedXs, session('noActive', { hours: 50, activeMs: null }), session('plain', { activeMs: 4 * H })];
    const o = bucket('all', '全体', xs);
    const t = effectTimes(none, o, true);
    expect(t).toMatchObject({ base: 'sessions', aiMs: (EFFORT_RATIO_MIN_SESSIONS * H) / 2, short: false, n: EFFORT_RATIO_MIN_SESSIONS });
    expect(t.human).toEqual({ hours: 3 * EFFORT_RATIO_MIN_SESSIONS, low: 1.5 * EFFORT_RATIO_MIN_SESSIONS, high: 6 * EFFORT_RATIO_MIN_SESSIONS });
    expect(t.ratio).toBeCloseTo(6);
    expect(t.range!.low).toBeCloseTo(3);
    expect(t.range!.high).toBeCloseTo(12);
    // 2 つの時間の下の共通の 1 行は、比の母集団(推定と実働の記録の両方がある)の数と、表示中に占める件数の割合。実働の記録が無い推定と未判定は数えない
    expect(effectTimesScopeText(t, { shown: o.sessions })).toBe(`推定のある ${int(EFFORT_RATIO_MIN_SESSIONS)} セッション(表示中の ${percent(EFFORT_RATIO_MIN_SESSIONS, xs.length)})の合計`);
    // 下限未満: 人手の推定は出さず(比も出さない)、AI の時間は判定の有無に関わらず表示中の全セッションの実働(記録のあるもの)
    const few = bucket('all', '全体', [...judgedXs.slice(1), session('plain', { activeMs: 4 * H })]);
    expect(effectTimes(none, few, true)).toEqual({ base: 'shown', human: null, aiMs: few.activeMs, ratio: null, range: null, short: false, n: EFFORT_RATIO_MIN_SESSIONS });
    expect(few.activeMs).toBe(((EFFORT_RATIO_MIN_SESSIONS - 1) * H) / 2 + 4 * H);
    expect(effectTimesScopeText(effectTimes(none, few, true), { shown: few.sessions })).toBe(`AI が動いた時間は、表示中の全 ${int(few.sessions)} セッションの合計`);
    // 未判定も同じ。実働の記録が 1 件も無ければ null(「記録なし」)
    const plain = bucket('all', '全体', [session('p1', { activeMs: H }), session('p2', { activeMs: 2 * H })]);
    expect(effectTimes(none, plain, false)).toMatchObject({ base: 'shown', human: null, aiMs: 3 * H });
    expect(effectTimesScopeText(effectTimes(none, plain, false), { shown: plain.sessions })).toBe('AI が動いた時間は、表示中の全 2 セッションの合計');
    // 実働の記録が無いセッションは除いた数を添える。1 件も無ければその旨
    const mixed = bucket('all', '全体', [session('m1', { activeMs: H }), session('m2', { activeMs: null })]);
    expect(effectTimesScopeText(effectTimes(none, mixed, false), { shown: mixed.sessions })).toBe('AI が動いた時間は、表示中の全 2 セッションの合計(実働の記録が無い 1 セッションは除く)');
    const blank = bucket('all', '全体', [session('b1', { activeMs: null })]);
    expect(effectTimesScopeText(effectTimes(none, blank, false), { shown: blank.sessions })).toBe('表示中の 1 セッションには、実働の記録がありません');
    // セッション単位でも、比の母集団の AI の実働が分・秒で書く長さなら注意(集計の単位の判定 shortRatio と同じ)
    const shortXs = bucket('all', '全体', times(EFFORT_RATIO_MIN_SESSIONS, (i) => session(`t${i}`, { hours: 3, activeMs: 60_000 })));
    expect(effectTimes(none, shortXs, true).short).toBe(true);
    expect(shortRatio(shortXs)).toBe(true);
    expect(effectTimes(none, bucket('all', '全体', [session('q', { activeMs: null })]), false).aiMs).toBeNull();
  });

  it('比の分母が短いときの注意は、比を出す所(効いているか・AI 投入量 vs 推定人手工数・何が効くかの群)で同じ判定(shortRatio)', () => {
    const min = EFFORT_RATIO_MIN_SESSIONS;
    // 比の母集団の AI の実働の合計が分・秒で書く長さ(1 時間に届かない)なら注意。境目は時間の書き方(丸めて 60 分なら「1 時間」で注意しない)
    const of = (n: number, activeMs: number) => bucket('g', '', times(n, (i) => session(`s${i}`, { hours: 2, activeMs })));
    expect(shortRatio(of(min, 60_000))).toBe(true);
    expect(shortRatio(of(min, (59.4 * 60_000) / min))).toBe(true);
    expect(shortRatio(of(min, (59.6 * 60_000) / min))).toBe(false);
    expect(shortRatio(of(min, H))).toBe(false);
    // 比を出さない(下限未満・推定なし)ときは注意も出さない(注意は比に添えるもの)
    expect(shortRatio(of(min - 1, 60_000))).toBe(false);
    expect(shortRatio(bucket('g', '', times(min, (i) => session(`p${i}`, { activeMs: 60_000 }))))).toBe(false);
    // 何が効くかの群の値も同じ判定(群の比の母集団の実働で)
    expect(groupStats(times(min, (i) => session(`s${i}`, { hours: 2, activeMs: 60_000 })))).toMatchObject({ ratio: { why: null }, ratioShort: true });
    expect(groupStats(times(min, (i) => session(`s${i}`, { hours: 2, activeMs: H })))).toMatchObject({ ratio: { why: null }, ratioShort: false });
    expect(groupStats(times(min - 1, (i) => session(`s${i}`, { hours: 2, activeMs: 60_000 })))).toMatchObject({ ratio: { ratio: null }, ratioShort: false });
    // 表のセルの短い言葉(全文は title と読み上げで)
    expect(SHORT_ACTIVE_CELL).toBe('実働が短い');
  });

  it('費用は比べられるタスクに紐づいたセッションの AIU を、工数を数えるタスクの数で等分して足す(絞り込みに従わない)', () => {
    const tasks = report([row('T1', true), row('T2', true), row('T3', false)], {
      a: { taskIds: ['T1'], countedTaskIds: ['T1'], source: 'machine', reason: '' },
      b: { taskIds: ['T2', 'T3'], countedTaskIds: ['T2', 'T3'], source: 'manual', reason: '' },
      c: { taskIds: ['T3'], countedTaskIds: ['T3'], source: 'llm', reason: '' },
      // 古い埋め込み(countedTaskIds が無い)は紐づいたタスクで代える
      d: { taskIds: ['T1'], source: 'machine', reason: '' },
    });
    const all = [session('a', { nano: 100 * NANO, hours: 4 }), session('b', { nano: 100 * NANO, hours: 4 }), session('c', { nano: 100 * NANO, hours: 4 }), session('d', { premium: 2 }), session('e', { nano: NANO })];
    const share = comparableShare(tasks);
    expect(all.map(share)).toEqual([1, 0.5, 0, 1, 0]);

    // タスクが主役: 主の額は比べられる完了タスクに紐づいたセッションの等分、1 時間あたりは比の母集団(K のタスク)の等分
    const f = fixture();
    const st = taskEffectState(f.tasks, f.all);
    const cost = effectCost(st, [], f.all, f.tasks);
    expect(cost.mode).toBe('tasks');
    expect(cost.tally).toMatchObject({ sessions: 4 + pad, withAiu: 4, premiumOnly: 0 });
    expect(cost.tally.aiu).toBeCloseTo(400);
    expect(cost.base).toBe(3);
    // K のタスクに数え、推定(確信度の低い d を除く)と AIU の両方がある a と b の 2 セッションは下限に届かない
    expect(cost.perHour).toMatchObject({ why: 'few', sessions: 2 });
  });

  it('セッションが主役のとき、費用の主の額は表示中のセッション全体の AIU(未判定でも出る)。1 時間あたりは比の母集団で数える', () => {
    const sessionsState = taskEffectState(null);
    const shown = [session('a', { nano: 100 * NANO, hours: 4 }), session('x', { nano: 50 * NANO }), session('p', { premium: 2 })];
    const s = effectCost(sessionsState, shown, shown, null);
    expect(s.tally).toMatchObject({ sessions: 3, withAiu: 2, premiumOnly: 1 });
    expect(s.tally.usd).toBeCloseTo(1.5);
    expect(costPartial(s.tally)).toBe(true);
    expect(s.base).toBe(1);
    expect(s.perHour).toMatchObject({ why: 'few', sessions: 1 });
    // 未判定: 比の母集団は無いが、主の額は記録のある全体から出る(「記録なし」にしない)
    const unjudged = [session('u1', { nano: 100 * NANO }), session('u2', { nano: 100 * NANO })];
    const u = effectCost(sessionsState, unjudged, unjudged, null);
    expect(u.tally.usd).toBeCloseTo(2);
    expect(costPartial(u.tally)).toBe(false);
    expect(u.perHour.why).toBe('none');
    expect(u.base).toBe(0);
  });

  it('成果の扱い(LLM の判定)は、比べられる完了タスクに紐づいたセッションごとに 1 回だけ数える(いくつかのタスクに紐づいても重ねない)', () => {
    const vt = (turn: number, outcome: (typeof OUTCOMES)[number]): VerdictTuple => [turn, 0, OUTCOMES.indexOf(outcome), null, -1, 80];
    // タスクごとの判定(Rust の extras。等分せずに数える)は、b を T1 と T2 の両方に入れている。画面はこれを足さない
    const v = (fix: number, rejected: number, workDecided: number) => ({ judged: workDecided, workDecided, questionDecided: 0, fix, rejected, offTarget: 0, fixRate: null, rejectedRate: null, offTargetRate: null });
    const tasks = report([row('T1', true, v(2, 0, 6)), row('T2', true, v(1, 0, 4)), row('T3', false, v(9, 9, 9))], { a: link(['T1']), b: link(['T1', 'T2']), c: link(['T3']) });
    const all = [
      session('a', { turnVerdicts: [vt(1, 'fix_content'), vt(2, 'as_is')] }),
      session('b', { turnVerdicts: [vt(1, 'fix_style'), vt(2, 'as_is'), vt(3, 'as_is'), vt(4, 'rejected')] }),
      session('c', { turnVerdicts: [vt(1, 'rejected'), vt(2, 'rejected')] }),
    ];
    const q = taskQuality(tasks, all);
    // a と b を 1 回ずつ: 判定できた作業の依頼 6、直し 2(中身 1・体裁 1)、不採用 1。比べない T3 の c は入れない
    expect(q).toMatchObject({ sessions: 2, judgedSessions: 2, workDecided: 6, fix: 2, rejected: 1 });
    expect(q.rate).toBeCloseTo(3 / 6);
    // 重ねて足すと分母が 10 になり下限を越えてしまうが、1 回ずつなら下限に届かない
    const few = taskQuality({ ...tasks, summary: { ...tasks.summary, verdictMin: 7 } }, all);
    expect(few.workDecided).toBe(6);
    expect(few.rate).toBeNull();
    expect(taskQuality(tasks, all.slice(0, 1)).rate).toBeNull();
  });

  it('残存は比べられるタスクに紐づいたセッションで、照合できたセッションが下限に届かなければ割合を出さない', () => {
    const measured = (kept: number): RetentionItem => ({ outcome: 'measured', reason: null, vcs: 'git', baseline: 'observed', on: 'local', mapped: false, hunks: [kept, 0, 4 - kept, 1], lines: [0, 0, 0, 0], mode: 'worktree' });
    const ids = times(RETENTION_MIN_SESSIONS, (i) => `s${i}`);
    const tasks = report([row('T1', true)], Object.fromEntries(ids.map((id) => [id, { taskIds: ['T1'], countedTaskIds: ['T1'], source: 'machine' as const, reason: '' }])));
    const all = [...ids.map((id) => session(id, { retention: measured(3) })), session('other', { retention: measured(0) })];
    const k = taskRetention(tasks, all);
    expect(k).toMatchObject({ measured: RETENTION_MIN_SESSIONS, hunks: 4 * RETENTION_MIN_SESSIONS, kept: 3 * RETENTION_MIN_SESSIONS, why: null });
    expect(k.rate).toBeCloseTo(0.75);
    expect(keptSummary(all.slice(0, RETENTION_MIN_SESSIONS - 1))).toMatchObject({ rate: null, why: 'few' });
    // 比べた版が混ざっていれば出さない
    const mixed = all.slice(0, RETENTION_MIN_SESSIONS).map((s, i) => ({ ...s, retention: { ...measured(3), mode: i === 0 ? ('fixed' as const) : ('worktree' as const) } }));
    expect(keptSummary(mixed)).toMatchObject({ rate: null, why: 'mixed' });
  });
});
