// タスクのタブの表示の言葉と、推定の幅の足し方(lib/tasks.ts・lib/task-effect.ts)。値は架空のもの
import { describe, expect, it } from 'vitest';
import { taskRowRange, taskTabWhyText, type TaskEffectState } from '../src/lib/task-effect.ts';
import { taskCostScopeText, taskKeptLines, taskKeptScopeText, taskPageHref, taskRatioWhyText } from '../src/lib/tasks.ts';
import type { SessionSummary, TaskEffect, TaskRow, TasksReport } from '../src/lib/types.ts';

const kept = (o: Partial<TaskEffect['kept']> = {}): TaskEffect['kept'] => ({ checked: 6, withAi: 6, measured: 6, hunks: 10, kept: 8, rate: 0.8, why: null, baseline: { observed: 5, estimated: 1 }, unattributable: [], lagMedian: 7, ...o });
const effect = (o: Partial<TaskEffect> = {}): TaskEffect => ({ ratioSessions: 2, ratio: null, ratioWhy: 'fewSessions', shortActive: false, cost: { sessions: 3, withAiu: 2, premiumOnly: 0, noRecord: 1, aiu: 4, usd: 0.04 }, kept: kept(), ...o });
const row = (o: Partial<TaskRow>): TaskRow => ({ id: 'T', humanHours: 0, excluded: null, sessions: 1, page: 'T-00000000.html', effect: effect(), ...o }) as unknown as TaskRow;

describe('タスクのタブの言葉', () => {
  it('比を出さない理由は、下限と件数・比べない理由を書く(詳細ページの Rust と同じ文)', () => {
    expect(taskRatioWhyText(row({}), 5)).toBe('推定と実働の記録があるセッションが 2 件で、下限 5 件に届かない');
    expect(taskRatioWhyText(row({ excluded: 'notDone', effect: effect({ ratioWhy: 'notComparable' }) }), 5)).toBe('比べられる完了タスクでない(未完了)');
    expect(taskRatioWhyText(row({ effect: effect({ ratioWhy: 'noActive' }) }), 5)).toBe('実働の記録が無いセッションがある');
    expect(taskRatioWhyText(row({ effect: effect({ ratio: 3, ratioWhy: null }) }), 5)).toBe('');
    // 古い埋め込み(効果の列が無い)では空
    expect(taskRatioWhyText(row({ effect: undefined }), 5)).toBe('');
  });

  it('費用は等分と記録の数を書き、残存は分母・照合できた数・基準の記録と推定・理由別の件数を並べる', () => {
    expect(taskCostScopeText(effect().cost)).toBe('AIU の記録がある 2 / 3 セッション分(等分)');
    expect(taskCostScopeText({ ...effect().cost, withAiu: 3 })).toBe('AIU の記録がある全 3 セッション分(等分)');
    expect(taskKeptScopeText(kept(), 5)).toBe('残っている(そのまま + 直されて)÷ 照合できた 10 まとまり。照合できた 6 / AI の変更があった 6 セッション。基準は記録 5・推定 1。比べた時点まで中央値 7 日');
    const few = kept({ measured: 2, withAi: 3, rate: null, why: 'few', unattributable: [['no_vcs', 1]] });
    expect(taskKeptScopeText(few, 5)).toBe('照合できた 2 / AI の変更があった 3 セッション。下限 5 件に届かないので割合なし。基準は記録 5・推定 1。照合不可: VCS の管理下でない 1');
    expect(taskKeptLines(few, 5)).toEqual(['残る 8 / 10 まとまり', '照合 2 / AI の変更 3 セッション', '基準 記録 5・推定 1', '下限 5 件未満で割合なし', '照合不可: VCS の管理下でない 1']);
  });

  it('詳細ページへのリンクは、ページを書いたタスク(セッションの紐づいたもの)だけ', () => {
    expect(taskPageHref(row({}))).toBe('tasks/T-00000000.html');
    expect(taskPageHref(row({ sessions: 0 }))).toBeNull();
    expect(taskPageHref(row({ page: undefined }))).toBeNull();
  });

  it('タスクのタブの要約で、タスク単位にしない理由は、効いているか と同じ件数と下限', () => {
    const off = (why: 'few' | 'fewActive' | 'fewSessions' | 'noRatio'): TaskEffectState => ({ mode: 'sessions', why, included: 3, base: 2, sessions: 4, linked: 6, min: 5, sessionMin: 5 });
    expect(taskTabWhyText(off('few'))).toBe('比べられる完了タスクが 3 件で、下限 5 件に届かないので、人手の推定と比は出していません');
    expect(taskTabWhyText(off('fewActive'))).toContain('実働の記録があるものが 2 件で、下限 5 件に届かない');
    expect(taskTabWhyText(off('fewSessions'))).toContain('が 4 件で、下限 5 件に届きません');
    expect(taskTabWhyText({ mode: 'sessions', why: 'none', included: 0, base: 0, sessions: null, linked: 0, min: 5, sessionMin: 5 })).toBe('');
  });
});

describe('タスク 1 件の推定の幅', () => {
  const s = (id: string, hours: number | null, low: number | null, high: number | null, confidence = 0.8): SessionSummary => ({ id, judgment: hours == null ? null : { hours, low, high, confidence } }) as unknown as SessionSummary;
  const links = (m: Record<string, string[]>): Pick<TasksReport, 'links'> => ({ links: Object.fromEntries(Object.entries(m).map(([sid, ids]) => [sid, { taskIds: ids, countedTaskIds: ids, source: 'manual' as const, reason: '' }])) });

  it('数えるセッションの幅を、工数と同じ等分で足す。確信度の低い推定は入れない', () => {
    const l = links({ a: ['T'], b: ['T', 'U'], c: ['T'] });
    const all = [s('a', 4, 2, 8), s('b', 2, 1, 4), s('c', 9, 1, 20, 0.2)];
    // T: a の全部 + b の半分(c は確信度が低い)
    expect(taskRowRange({ id: 'T', humanHours: 5 }, l, all)).toEqual({ low: 2.5, high: 10 });
  });

  it('幅の記録が無い推定がある・タスクの集計と合わない・推定が無いときは出さない', () => {
    const l = links({ a: ['T'] });
    expect(taskRowRange({ id: 'T', humanHours: 4 }, l, [s('a', 4, null, 8)])).toBeNull();
    expect(taskRowRange({ id: 'T', humanHours: 3 }, l, [s('a', 4, 2, 8)])).toBeNull();
    expect(taskRowRange({ id: 'T', humanHours: 0 }, l, [s('a', null, null, null)])).toBeNull();
  });
});
