// 概況の 4 つの問い(効いているか・どこで効くか・何が効くか・信じてよいか)の計算。
// 費用(lib/cost.ts)・主な工程(lib/main-phase.ts)・工程ごとの行(lib/phase-value.ts)・設定の群(lib/setting-groups.ts)・タスク単位(lib/task-effect.ts)・残存の要約(lib/retention.ts の keptSummary)。
// 数字はどれも架空の値
import { describe, expect, it } from 'vitest';
import { COMPARE_MIN_SESSIONS, COMPARE_MIN_TURNS } from '../src/lib/compare.ts';
import { costPerHumanHour, costRecordText, costTally, ratioBaseSessions, USD_PER_AIU, usdText } from '../src/lib/cost.ts';
import { int } from '../src/lib/format.ts';
import { mainPhaseCounts, mainPhaseOf } from '../src/lib/main-phase.ts';
import { phaseValue, usualPhaseRows } from '../src/lib/phase-value.ts';
import { keptSummary, RETENTION_MIN_SESSIONS, type RetentionItem } from '../src/lib/retention.ts';
import { SETTING_NAMES_MAX, settingTable, usedNames, wikiAnswer } from '../src/lib/setting-groups.ts';
import { comparableShare, effectCost, taskEffectState, taskQuality, taskRetention } from '../src/lib/task-effect.ts';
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
    expect(costRecordText(t, int)).toBe('AIU の記録あり 2 / 4 セッション。premium request だけの 1 セッションは金額にしていません');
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
    expect(a.compare).toEqual({ kind: 'effort', model: 'm-a', effort: 'high' });
    // 件数が下限に届かない群は割合も差も出さない
    const mix = t.rows[2];
    expect(mix.stats.noRework.rate).toBeNull();
    expect(mix.diff).toBeNull();
    expect(mix.compare).toBeNull();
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
  });
});

describe('タスク単位(効いているか)', () => {
  const row = (id: string, comparable: boolean, verdicts: TaskRow['verdicts'] = null): TaskRow => ({ id, comparable, verdicts }) as unknown as TaskRow;
  const report = (items: TaskRow[], links: TasksReport['links'], s: Partial<TasksReport['summary']> = {}): TasksReport =>
    ({ items, links, summary: { tasks: items.length, included: items.filter((t) => t.comparable).length, ratioMin: 2, ratio: 3, verdictMin: VERDICT_RATE_MIN_TURNS, ...s } }) as unknown as TasksReport;

  it('比べられる完了タスクが下限以上で比があるときだけタスク単位。届かなければ件数と理由', () => {
    expect(taskEffectState(null)).toMatchObject({ mode: 'sessions', why: 'none' });
    expect(taskEffectState(report([row('T1', true), row('T2', true)], {}))).toMatchObject({ mode: 'tasks', included: 2, ratio: 3 });
    expect(taskEffectState(report([row('T1', true), row('T2', false)], {}))).toMatchObject({ mode: 'sessions', why: 'few', included: 1, min: 2 });
    expect(taskEffectState(report([row('T1', true), row('T2', true)], {}, { ratio: null }))).toMatchObject({ mode: 'sessions', why: 'noRatio' });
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
    const cost = effectCost(taskEffectState(tasks), [], all, tasks);
    expect(cost.mode).toBe('tasks');
    expect(cost.tally).toMatchObject({ sessions: 3, withAiu: 2, premiumOnly: 1 });
    expect(cost.tally.aiu).toBeCloseTo(150);
    // 推定と AIU の両方がある 2 セッションは下限に届かない
    expect(cost.perHour.why).toBe('few');
    // セッションが主役のときは、表示中のうち比の母集団
    const s = effectCost({ mode: 'sessions', why: 'none', included: 0, linked: 0, min: 0 }, [all[0], all[4]], all, null);
    expect(s.tally.sessions).toBe(1);
  });

  it('品質は比べられる完了タスクの判定の合計(直し + 不採用 ÷ 判定できた作業の依頼)。下限に届かなければ割合を出さない', () => {
    const v = (fix: number, rejected: number, workDecided: number) => ({ judged: workDecided, workDecided, questionDecided: 0, fix, rejected, offTarget: 0, fixRate: null, rejectedRate: null, offTargetRate: null });
    const q = taskQuality(report([row('T1', true, v(1, 1, 4)), row('T2', true, v(1, 0, 4)), row('T3', false, v(9, 9, 9))], {}));
    expect(q).toMatchObject({ tasks: 2, fix: 2, rejected: 1, workDecided: 8 });
    expect(q.rate).toBeCloseTo(3 / 8);
    expect(taskQuality(report([row('T1', true, v(1, 0, VERDICT_RATE_MIN_TURNS - 1))], {})).rate).toBeNull();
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
