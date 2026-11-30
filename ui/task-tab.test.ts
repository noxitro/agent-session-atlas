// 「タスク」のタブとタスクの詳細ページ(Playwright の Chromium。生成した atlas.html と tasks/*.html を file:// で開く)。
// 架空の ~/.copilot(一時フォルダの git リポジトリを編集する 12 セッション)と、架空の管理ツールの XML(完了 5・未完了 1)、手動の紐づけで作る。
//  a. 目次のタブは 概況・タスク・内訳・一覧 の順。タスクの表は概況から外れ、タスクのタブにある
//  b. タブの上の要約は、概況の「効いているか」(タスク単位)と同じ値(2 つの時間・比・費用)
//  c. 表の列: 比は下限と短い実働の注意が効いているか と同じ決まり(満たさなければ — と理由)。費用・採用率・合わなかった点・残存。並べ替えられる
//  d. タスクの名前は詳細ページへのリンク、「このタスクで絞り込む」は別の操作。詳細ページの値は表と同じで、流れ・工程ごとの傾向・合わなかった点の内訳が出る。
//     詳細ページからタスクのタブと、そのタスクで絞り込んだ一覧へ戻れる
//  e. タスクの設定が無いレポートでも、タスクのタブは出て、設定の仕方を案内する
//  f. 390px で、タスクのタブと詳細ページが横にはみ出さない
// どの画面でもページ内の例外とコンソールのエラーが無いこと。ログ・パス・本文・タスクはすべて架空のもの
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { shotOnFailure } from './failure-shot.ts';
import { FIXTURES, ROOT, cliCommand } from '../e2e/fixture-home.ts';
import { extractEmbedded, serializeForScript } from '../packages/report/src/lib/embed.ts';
import { costTally, usdText } from '../packages/report/src/lib/cost.ts';
import { EFFORT_RATIO_MIN_SESSIONS, SHORT_ACTIVE_CELL, hoursText, plainRatioText, ratioText } from '../packages/report/src/lib/effort-ratio.ts';
import { percent } from '../packages/report/src/lib/format.ts';
import { RETENTION_MIN_SESSIONS } from '../packages/report/src/lib/retention.ts';
import { comparableShare, effectCost, taskEffectState } from '../packages/report/src/lib/task-effect.ts';
import { savedHoursText, taskCostScopeText, taskKeptScopeText, taskRatioWhyText } from '../packages/report/src/lib/tasks.ts';
import { REASON_LABEL } from '../packages/report/src/lib/retention.ts';
import type { ReportData, TaskRow } from '../packages/report/src/lib/types.ts';

const WORK = join(ROOT, 'out', 'ui-task-tab');
const HOME = join(WORK, 'copilot-home');
const at = (m: number) => new Date(Date.UTC(2026, 10, 2, 9, m)).toISOString();
const fileUrl = (p: string): string => `file:///${p.replace(/\\/g, '/')}`;
const sid = (n: number): string => `00000000-0000-4000-8000-0000002300${String(n).padStart(2, '0')}`;
const N = 12;

function git(repo: string, args: string[]): string {
  return execFileSync('git', ['-C', repo, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_NAME: 'zz', GIT_AUTHOR_EMAIL: 'zz@example.invalid', GIT_COMMITTER_NAME: 'zz', GIT_COMMITTER_EMAIL: 'zz@example.invalid', GIT_AUTHOR_DATE: at(0), GIT_COMMITTER_DATE: at(0) },
  }).trim();
}

/** 1 セッション分のログ(依頼 → 編集 → 応答、次の依頼 → 確かめる → 応答)。fail なら 2 つ目の依頼のツールが失敗する(詰まり)。nanoAiu は依頼ごとの AI 使用量(null なら記録なし) */
async function writeSession(id: string, repo: string, head: string, name: string, line: string, start: number, fail: boolean, nanoAiu: number | null): Promise<void> {
  const dir = join(HOME, 'session-state', id);
  await mkdir(dir, { recursive: true });
  const file = join(repo, name);
  const p = file.replace(/\\/g, '/');
  const diff = [`diff --git a/${p} b/${p}`, `--- a/${p}`, `+++ b/${p}`, '@@ -1,1 +1,2 @@', ' base', `+${line}`, ''].join('\n');
  const usage = (m: number) => (nanoAiu == null ? [] : [{ type: 'session.usage_record', timestamp: at(m), data: { usage: { model: 'gpt-5.5', inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0, reasoningTokens: 0, cost: 1, initiator: 'user', copilotUsage: { totalNanoAiu: nanoAiu } } } }]);
  const ev = [
    { type: 'session.start', timestamp: at(start), data: { sessionId: id, context: { cwd: repo, gitRoot: repo, branch: 'main', headCommit: head } } },
    { type: 'user.message', timestamp: at(start + 1), data: { content: '関数を足して' } },
    { type: 'tool.execution_start', timestamp: at(start + 2), data: { toolCallId: 'c1', toolName: 'edit', arguments: { path: file, old_str: 'base', new_str: `base\n${line}` } } },
    { type: 'tool.execution_complete', timestamp: at(start + 2), data: { toolCallId: 'c1', success: true, result: { content: 'ok', detailedContent: diff } } },
    ...usage(start + 3),
    { type: 'assistant.message', timestamp: at(start + 3), data: { content: '足しました' } },
    { type: 'assistant.turn_end', timestamp: at(start + 4), data: {} },
    { type: 'user.message', timestamp: at(start + 5), data: { content: '動くか確かめて' } },
    { type: 'tool.execution_start', timestamp: at(start + 6), data: { toolCallId: 'c2', toolName: 'view', arguments: { path: file } } },
    { type: 'tool.execution_complete', timestamp: at(start + 6), data: fail ? { toolCallId: 'c2', success: false, error: { code: 'failure', message: 'not found' } } : { toolCallId: 'c2', success: true, result: { content: 'ok' } } },
    ...usage(start + 7),
    { type: 'assistant.message', timestamp: at(start + 7), data: { content: '確かめました' } },
    { type: 'assistant.turn_end', timestamp: at(start + 8), data: {} },
  ];
  await writeFile(join(dir, 'events.jsonl'), ev.map((e) => JSON.stringify(e)).join('\n') + '\n');
  await writeFile(join(dir, 'workspace.yaml'), `id: ${id}\ncwd: ${JSON.stringify(repo)}\n`);
}

describe('タスクのタブとタスクの詳細ページ', () => {
  const out = join(WORK, 'out');
  const outPlain = join(WORK, 'out-plain');
  const notes = join(WORK, 'notes');
  const repo = join(WORK, 'repo');
  let d: ReportData;
  let plain: ReportData;
  let browser: Browser;
  let page: Page;
  const problems: string[] = [];

  function atlas(args: string[], env: NodeJS.ProcessEnv = {}): void {
    const r = spawnSync(...cliCommand(args), { cwd: ROOT, encoding: 'utf8', timeout: 300_000, env: { ...process.env, TZ: 'UTC', ...env } });
    expect(r.status, r.stdout + r.stderr).toBe(0);
  }

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    await mkdir(repo, { recursive: true });
    const names = Array.from({ length: N }, (_, i) => `f${i + 1}.ts`);
    git(repo, ['init', '-q', '-b', 'main']);
    for (const f of names) await writeFile(join(repo, f), 'base\n');
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '-m', 'base']);
    const head = git(repo, ['rev-parse', 'HEAD']);
    for (const [i, name] of names.entries()) {
      const line = `export const a${i + 1} = ${i + 1};`;
      // s03 だけ AI 使用量の記録が無い(Q-1 の費用は記録が一部だけ)
      await writeSession(sid(i + 1), repo, head, name, line, 10 + i * 10, i % 3 === 0, i === 2 ? null : 1_500_000_000 + i * 100_000_000);
      // 2 つのセッションだけ、照合時のファイルに AI の行が無い
      await writeFile(join(repo, name), i === 2 || i === 9 ? 'base\nsomething else\n' : `base\n${line}\n`);
    }
    // 管理ツールの XML(架空): Q-1〜Q-5 は完了(完了日の記録あり)、Q-6 は未完了。
    // 申告の時間(推定人手工数・実稼働時間)を、いろいろな書き方で入れる(Q-3 は実稼働の方が長い。Q-6 の推定人手工数は読めない値)
    const xml = join(WORK, 'export.xml');
    const hours: Record<string, [string, string]> = { 'Q-1': ['6', '1.5'], 'Q-2': ['3時間', '90m'], 'Q-3': ['PT2H', '2:30'], 'Q-4': ['2h30m', '1'], 'Q-5': ['4', '2'], 'Q-6': ['たくさん', '0.5'] };
    const task = (id: string, done: boolean): string =>
      `<Task EstimateHours="${hours[id][0]}"><Id>${id}</Id><Name>架空のタスク ${id}</Name><Status>${done ? 'Done' : 'Open'}</Status>${done ? '<ClosedDate>2026-11-20</ClosedDate>' : ''}<ActualHours>${hours[id][1]}</ActualHours></Task>`;
    await writeFile(xml, `<?xml version="1.0" encoding="UTF-8"?>\n<Export><Tasks>${['Q-1', 'Q-2', 'Q-3', 'Q-4', 'Q-5'].map((t) => task(t, true)).join('')}${task('Q-6', false)}</Tasks></Export>\n`);
    const cfg = join(WORK, 'atlas.config.json');
    await writeFile(cfg, JSON.stringify({ tasks: { file: xml, doneAt: 'ClosedDate', actualHours: 'ActualHours', estimateHours: '@EstimateHours' } }));
    // Q-1 に 6 セッション(比と残存の下限に届く)、Q-2〜Q-4 に 1 つずつ、Q-5 に 2 つ(1 つは未完了の Q-6 と共有)、Q-6 にもう 1 つ
    await mkdir(notes, { recursive: true });
    const manual = (taskIds: string[]) => ({ taskIds, source: 'manual', reason: '検査用の手動の紐づけ', at: '2026-11-01T00:00:00.000Z' });
    const links: Record<string, ReturnType<typeof manual>> = {};
    for (let i = 1; i <= 6; i++) links[sid(i)] = manual(['Q-1']);
    links[sid(7)] = manual(['Q-2']);
    links[sid(8)] = manual(['Q-3']);
    links[sid(9)] = manual(['Q-4']);
    links[sid(10)] = manual(['Q-5']);
    links[sid(11)] = manual(['Q-6']);
    links[sid(12)] = manual(['Q-5', 'Q-6']);
    await writeFile(join(notes, 'task-links.json'), JSON.stringify({ version: 2, links }));
    atlas(['all', '--home', HOME, '--out', out, '--notes-dir', notes], { ATLAS_CONFIG: cfg });
    // 工数の判定(架空の値)と依頼ごとの判定(架空の値)を取り込む
    const sample = JSON.parse(await readFile(join(FIXTURES, 'judgments-sample.json'), 'utf8')) as { items: Record<string, unknown>[] };
    const items = Array.from({ length: N }, (_, i) => ({ ...sample.items[0], sessionId: sid(i + 1), humanEffort: { hours: 2 + i, low: 1 + i / 2, high: 4 + i * 2, confidence: 0.8, rationale: '検査用の架空の値' } }));
    await writeFile(join(WORK, 'judgments.json'), JSON.stringify({ ...sample, items }));
    atlas(['judge', 'import', join(WORK, 'judgments.json'), '--out', out, '--notes-dir', notes], { ATLAS_CONFIG: cfg });
    atlas(['bundle', '--unjudged', '--out', out, '--notes-dir', notes], { ATLAS_CONFIG: cfg });
    const m = JSON.parse(await readFile(join(out, 'bundle', 'manifest.json'), 'utf8')) as { phases: string[]; packets: { sessionId: string; turns: number[] }[] };
    const outcomes = ['as_is', 'fix_content', 'as_is', 'rejected', 'as_is'] as const;
    const mismatch = ['requirement', 'quality', 'quality', 'defect'] as const;
    const turnItems = m.packets.flatMap((c, k) => c.turns.map((turn, i) => ({ sessionId: c.sessionId, turn, kind: 'task', outcome: outcomes[(k + i) % outcomes.length], mismatch: outcomes[(k + i) % outcomes.length] === 'as_is' ? null : mismatch[(k + i) % mismatch.length], phase: m.phases[turn % 2], confidence: 0.7, note: '検査用の架空の判定' })));
    await writeFile(join(WORK, 'turn-judgments.json'), JSON.stringify({ schemaVersion: 1, judge: { model: null }, items: turnItems }));
    atlas(['judge', 'import', join(WORK, 'turn-judgments.json'), '--out', out, '--notes-dir', notes], { ATLAS_CONFIG: cfg });
    atlas(['build', '--out', out, '--notes-dir', notes], { ATLAS_CONFIG: cfg });
    d = extractEmbedded<ReportData>(await readFile(join(out, 'atlas.html'), 'utf8'));
    // タスクの設定が無い集計(同じセッション)
    const noTasks = join(WORK, 'atlas.config.plain.json');
    await writeFile(noTasks, JSON.stringify({}));
    atlas(['all', '--home', HOME, '--out', outPlain, '--notes-dir', join(WORK, 'notes-plain')], { ATLAS_CONFIG: noTasks });
    plain = extractEmbedded<ReportData>(await readFile(join(outPlain, 'atlas.html'), 'utf8'));

    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
    });
  }, 900_000);
  afterAll(async () => {
    await browser?.close();
  });
  beforeEach((ctx) => shotOnFailure(ctx, () => page));
  afterEach(() => {
    expect(problems.splice(0)).toEqual([]);
  });

  const row = (id: string): TaskRow => d.tasks!.items.find((t) => t.id === id)!;
  const cell = (id: string, testid: string) => page.getByTestId('tasks-table').locator(`tr[data-task="${id}"]`).getByTestId(testid);
  const first = async (l: ReturnType<Page['locator']>): Promise<string> => (await l.innerText()).split('\n')[0].trim();
  const openTasks = async (file = join(out, 'atlas.html')): Promise<void> => {
    await page.goto(fileUrl(file) + '#tab=tasks');
    await page.locator('[data-tab-panel="tasks"]:not([hidden])').waitFor();
  };

  it('a. 目次のタブは 概況・タスク・内訳・一覧 の順。タスクの表は概況から外れ、タスクのタブにある', async () => {
    await page.goto(fileUrl(join(out, 'atlas.html')));
    await page.getByTestId('effect').waitFor();
    expect(await page.locator('.toc-tabs a.toc-tab').allInnerTexts()).toEqual(['概況', 'タスク', '内訳', '一覧']);
    expect(await page.locator('[data-tab-panel="overview"] [data-testid="tasks-panel"]').count()).toBe(0);
    expect(await page.locator('[data-tab-panel="tasks"] [data-testid="tasks-panel"]').count()).toBe(1);
    // 概況の目次の節に、タスクの節は無い(タスクのタブの行は閉じていて、数だけ出る)。タスクのタブを開くと、その節が並ぶ
    expect(await page.locator('.toc a[href="#tasks"]').count()).toBe(0);
    expect(await page.getByTestId('toc-disc-tasks').getAttribute('aria-expanded')).toBe('false');
    expect(await page.getByTestId('toc-count-tasks').innerText()).toBe('2');
    await page.getByTestId('toc-tab-tasks').click();
    expect(await page.locator('.toc-secs a').allInnerTexts()).toEqual(['タスクの効果', 'タスクごと']);
    expect(page.url()).toContain('tab=tasks');
    // 効いているか の「タスクごとの内訳」から、タスクのタブの表へ移る
    await page.getByTestId('toc-tab-overview').click();
    await page.getByTestId('effect-tasks-link').click();
    await page.getByTestId('tasks-table').waitFor({ state: 'visible' });
  });

  it('b. タブの上の要約は、効いているか(タスク単位)と同じ値', async () => {
    const st = taskEffectState(d.tasks, d.sessions);
    expect(st.mode).toBe('tasks');
    await page.goto(fileUrl(join(out, 'atlas.html')));
    const effect = {
      human: await page.getByTestId('effect-human').innerText(),
      ai: await page.getByTestId('effect-ai').innerText(),
      ratio: await page.getByTestId('effect-ratio').innerText(),
      cost: await page.getByTestId('effect-cost-usd').innerText(),
    };
    await page.getByTestId('toc-tab-tasks').click();
    const s = page.getByTestId('task-summary');
    expect(await s.getAttribute('data-mode')).toBe('tasks');
    expect(await s.getByTestId('task-summary-human').innerText()).toBe(effect.human);
    expect(await s.getByTestId('task-summary-ai').innerText()).toBe(effect.ai);
    expect(await s.getByTestId('task-summary-ratio').innerText()).toBe(effect.ratio);
    expect(await s.getByTestId('task-summary-cost').innerText()).toBe(effect.cost);
    if (st.mode === 'tasks') expect(effect.ratio).toBe(ratioText(st.ratio));
    // 費用はタスクの等分で、表の行の費用(Rust が決めたもの)を比べられる完了タスクで足すと、要約の費用(TS)と同じ
    const tally = effectCost(st, [], d.sessions, d.tasks).tally;
    const rows = d.tasks!.items.filter((t) => t.comparable);
    expect(rows.reduce((a, t) => a + t.effect!.cost.aiu, 0)).toBeCloseTo(tally.aiu, 9);
    expect(costTally(d.sessions, comparableShare(d.tasks!)).withAiu).toBe(tally.withAiu);
    expect(await s.getByTestId('task-summary-times-of').innerText()).toContain('絞り込みに従いません');
    // タスク単位のときの見出しの文
    expect(await s.getByTestId('task-summary-lead').innerText()).toContain('完了した比べられるタスクの合計です');
  });

  it('c. 表の列: 比の下限と短い実働の注意、費用・採用率・合わなかった点・残存。並べ替えられる', async () => {
    await openTasks();
    expect(d.tasks!.summary.effectMin).toBe(EFFORT_RATIO_MIN_SESSIONS);
    expect(d.tasks!.summary.retentionMin).toBe(RETENTION_MIN_SESSIONS);
    // Q-1 は 6 セッションで、比を出す(AI の実働が短いので注意を添える)
    const q1 = row('Q-1');
    expect(q1.effect!.ratioSessions).toBeGreaterThanOrEqual(EFFORT_RATIO_MIN_SESSIONS);
    expect(q1.effect!.ratio).not.toBeNull();
    expect(await first(cell('Q-1', 'task-ratio'))).toBe(ratioText(q1.effect!.ratio));
    expect(q1.effect!.shortActive).toBe(true);
    expect(await cell('Q-1', 'task-ratio-short').innerText()).toContain(SHORT_ACTIVE_CELL);
    // Q-2 は 1 セッションなので — と理由(下限)
    const q2 = row('Q-2');
    expect(q2.effect!.ratio).toBeNull();
    expect(await first(cell('Q-2', 'task-ratio'))).toBe('—');
    expect(await cell('Q-2', 'task-ratio-why').innerText()).toBe(taskRatioWhyText(q2, EFFORT_RATIO_MIN_SESSIONS));
    expect(await cell('Q-2', 'task-ratio-why').innerText()).toContain(`下限 ${EFFORT_RATIO_MIN_SESSIONS} 件`);
    // 未完了の Q-6 は比べない
    expect(await cell('Q-6', 'task-ratio-why').innerText()).toContain('比べられる完了タスクでない(未完了)');
    // 費用の目安: Q-5 と Q-6 は共有のセッションを半分ずつ
    expect(await first(cell('Q-1', 'task-cost'))).toBe(usdText(q1.effect!.cost.usd));
    expect(await cell('Q-1', 'task-cost').innerText()).toContain(taskCostScopeText(q1.effect!.cost));
    expect(q1.effect!.cost.withAiu).toBe(5);
    expect(await cell('Q-1', 'task-cost-partial').count()).toBe(1);
    // Q-5: s10 の全部と、Q-6 と共有の s12 の半分
    // 1 セッションに 2 つの依頼(依頼ごとに AI 使用量の記録が 1 つ)
    const aiu = (i: number): number => (2 * (1_500_000_000 + (i - 1) * 100_000_000)) / 1e9;
    expect(row('Q-5').effect!.cost.aiu).toBeCloseTo(aiu(10) + aiu(12) / 2, 9);
    expect(await cell('Q-5', 'task-shared').innerText()).toBe('共有 1');
    // 採用率と合わなかった点(LLM の判定)。分母が下限に届かないタスクは —
    expect(q1.verdicts!.workDecided).toBeGreaterThanOrEqual(5);
    expect(await first(cell('Q-1', 'task-adopt'))).toBe(percent(q1.verdicts!.adoptRate!, 1));
    expect(await first(cell('Q-2', 'task-adopt'))).toBe('—');
    expect(await cell('Q-1', 'task-mismatch').innerText()).toContain(`${q1.verdicts!.topMismatch!.count} 件`);
    // 残存(VCS の記録): Q-1 は照合できたセッションが下限以上で割合を出す。分母と照合できた件数をいつも並べる
    expect(q1.effect!.kept.measured).toBeGreaterThanOrEqual(RETENTION_MIN_SESSIONS);
    expect(await first(cell('Q-1', 'task-kept'))).toBe(percent(q1.effect!.kept.rate!, 1));
    expect(await cell('Q-1', 'task-kept').getAttribute('title')).toContain(taskKeptScopeText(q1.effect!.kept, RETENTION_MIN_SESSIONS));
    expect(await cell('Q-1', 'task-kept').innerText()).toContain(`照合 ${q1.effect!.kept.measured} / AI の変更 ${q1.effect!.kept.withAi} セッション`);
    expect(await cell('Q-1', 'task-kept').innerText()).toContain(`基準 記録 ${q1.effect!.kept.baseline.observed}・推定 ${q1.effect!.kept.baseline.estimated}`);
    expect(await first(cell('Q-2', 'task-kept'))).toBe('—');
    expect(await cell('Q-2', 'task-kept').innerText()).toContain(`下限 ${RETENTION_MIN_SESSIONS} 件未満で割合なし`);
    expect(await cell('Q-2', 'task-kept').getAttribute('title')).toContain(`下限 ${RETENTION_MIN_SESSIONS} 件に届かないので割合なし`);
    // 時間: 人手(推定)と AI(記録)、着手から完了まで(稼働時間)は比にしない別の列
    expect(await first(cell('Q-1', 'task-human'))).toBe(hoursText(q1.humanHours));
    expect(await cell('Q-1', 'task-human-range').count()).toBe(1);
    expect(await cell('Q-1', 'task-work').innerText()).toBe(hoursText(q1.workMs! / 3_600_000));
    // tasks.csv: 残存は割合のほかに、照合できた数(AI の変更があったうち)・基準の記録と推定・照合不可の理由別・日数を、比は短い実働の印を、最後の列に持つ
    const lines = (await readFile(join(out, 'tables', 'tasks.csv'), 'utf8')).replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.split(','));
    const head = lines[0];
    // (その後ろに申告の 4 列。下の h で見る)
    expect(head.slice(-9, -4)).toEqual(['開始時の基準(記録)', '開始時の基準(推定)', '照合不可(理由別)', '比べた時点までの日数(中央値)', 'AI の実働が短い']);
    const csvOf = (id: string) => (h: string): string => lines.find((l) => l[0] === id)![head.indexOf(h)];
    const c1 = csvOf('Q-1');
    expect([c1('AI の変更があったセッション'), c1('照合できたセッション'), c1('開始時の基準(記録)'), c1('開始時の基準(推定)'), c1('AI の実働が短い')]).toEqual([q1.effect!.kept.withAi, q1.effect!.kept.measured, q1.effect!.kept.baseline.observed, q1.effect!.kept.baseline.estimated, 1].map(String));
    expect(Number(c1('残っている割合(まとまり)'))).toBeCloseTo(q1.effect!.kept.rate!, 3);
    expect(c1('照合不可(理由別)')).toBe(q1.effect!.kept.unattributable.map(([r, n]) => `${REASON_LABEL[r as keyof typeof REASON_LABEL]} ${n}`).join('; '));
    // 比を出さないタスクの短い実働の印は空
    expect(csvOf('Q-2')('AI の実働が短い')).toBe('');
    // 並べ替え: 比の列で多い順(— は最後)
    await page.getByTestId('tasks-table').getByRole('button', { name: '推定人手(LLM)÷ AI の実働(記録)' }).click();
    expect(await page.getByTestId('tasks-table').locator('th[aria-sort="descending"]').innerText()).toContain('推定人手(LLM)÷ AI の実働(記録)');
    expect(await page.getByTestId('tasks-table').locator('tbody tr').first().getAttribute('data-task')).toBe('Q-1');
    // 行にホバーの色を付けない(押せない行が押せるように見えるため)
    await page.getByTestId('tasks-table').locator('tr[data-task="Q-2"] td').first().hover();
    const bg = await page.getByTestId('tasks-table').locator('tr[data-task="Q-2"] td').first().evaluate((e) => (globalThis as unknown as { getComputedStyle: (x: unknown) => { backgroundColor: string } }).getComputedStyle(e).backgroundColor);
    await page.mouse.move(0, 0);
    expect(await page.getByTestId('tasks-table').locator('tr[data-task="Q-2"] td').first().evaluate((e) => (globalThis as unknown as { getComputedStyle: (x: unknown) => { backgroundColor: string } }).getComputedStyle(e).backgroundColor)).toBe(bg);
  });

  it('d. 名前は詳細ページへ、「このタスクで絞り込む」は別の操作。詳細ページの値は表と同じで、流れ・傾向・内訳が出て、タブと一覧へ戻れる', async () => {
    await openTasks();
    // 絞り込み: 名前とは別のリンク。押すとそのタスクのセッションだけ
    await cell('Q-1', 'task-pick').click();
    await expect.poll(() => page.getByTestId('shown-count').innerText()).toBe('6');
    expect(await cell('Q-1', 'task-pick').getAttribute('aria-current')).toBe('true');
    await cell('Q-1', 'task-pick').click();
    await expect.poll(() => page.getByTestId('shown-count').innerText()).toBe(String(d.sessions.filter((s) => !s.empty).length));
    // 名前: 詳細ページへのリンク(ファイル名は ID から決めた安全な名前)
    const q1 = row('Q-1');
    expect(q1.page).toMatch(/^Q-1-[0-9a-f]{8}\.html$/);
    expect(existsSync(join(out, 'tasks', q1.page!))).toBe(true);
    // セッションの紐づいたタスクの数だけページがある
    for (const t of d.tasks!.items) expect(existsSync(join(out, 'tasks', t.page!)), t.id).toBe(t.sessions > 0);
    expect(await cell('Q-1', 'task-page-link').getAttribute('href')).toBe(`tasks/${q1.page}`);
    await cell('Q-1', 'task-page-link').click();
    await page.getByTestId('task-page').waitFor();
    expect(await page.locator('h1').innerText()).toBe('架空のタスク Q-1');
    expect(await page.getByTestId('task-when').innerText()).toContain('Q-1');
    // 要約は表と同じ値。形はタスクのタブの要約・概況の「効いているか」と同じ(時間の組と比の行、右に小さな欄)
    const tv = async (id: string): Promise<string> => (await page.getByTestId(id).innerText()).trim();
    const v = async (k: string): Promise<string> => (await page.getByTestId(`task-metric-${k}`).locator('.fv').innerText()).trim();
    expect(await tv('task-summary-human')).toBe(hoursText(q1.humanHours));
    expect(await tv('task-summary-ai')).toBe(hoursText(q1.aiActiveMs / 3_600_000));
    expect(await tv('task-summary-ratio')).toBe(ratioText(q1.effect!.ratio));
    expect(await page.getByTestId('task-summary-ratio-line').getByTestId('task-ratio-short').count()).toBe(1);
    expect(await page.getByTestId('task-ratio-short').count()).toBe(1);
    expect(await v('cost')).toBe(usdText(q1.effect!.cost.usd));
    expect(await page.getByTestId('task-metric-cost').innerText()).toContain(taskCostScopeText(q1.effect!.cost));
    expect(await v('adopt')).toBe(percent(q1.verdicts!.adoptRate!, 1));
    expect(await v('kept')).toBe(percent(q1.effect!.kept.rate!, 1));
    expect(await page.getByTestId('task-metric-kept').innerText()).toContain(taskKeptScopeText(q1.effect!.kept, RETENTION_MIN_SESSIONS));
    expect(await v('work')).toBe(hoursText(q1.workMs! / 3_600_000));
    // 流れ: 紐づいたセッションを開始の順に。依頼ごとの印(工程・扱い・詰まり)と、各セッションの詳細ページへのリンク
    const flow = page.getByTestId('task-flow').locator('> li');
    expect(await flow.count()).toBe(6);
    expect(await flow.evaluateAll((ls) => ls.map((l) => (l as unknown as { dataset: Record<string, string> }).dataset.session))).toEqual([1, 2, 3, 4, 5, 6].map(sid));
    expect(await flow.first().locator('a').first().getAttribute('href')).toMatch(/^\.\.\/sessions\/.+\.html$/);
    expect(await flow.first().locator('.strip li').count()).toBe(2);
    // s01・s04 は 2 つ目の依頼のツールが失敗した(詰まり)
    expect(await flow.first().getByTestId('task-flow-sum').innerText()).toContain('詰まり 1(#2)');
    expect(await page.getByTestId('task-flow').locator('.strip li.stuck').count()).toBe(2);
    expect(await page.getByTestId('task-phases').locator('tfoot').innerText()).toContain('12');
    expect(await page.getByTestId('task-mismatch').locator('tbody tr').count()).toBeGreaterThan(0);
    expect(await page.getByTestId('task-mismatch-base').innerText()).toContain('合わなかった点のある扱い');
    // このタスクで起きたこと: 詰まりの場所(S はセッションの番号)と、いちばん多い原因(規則)。合わなかった点(LLM)は判定があるので出る
    const story = page.getByTestId('task-story');
    expect(await story.getByTestId('task-story-counts').innerText()).toContain('詰まり 2 件(S1 #2・S4 #2)');
    expect(await story.getByTestId('task-story-cause').innerText()).toMatch(/^いちばん多い原因\(規則\): ツールの失敗\(.+\)\(2 回\)$/);
    expect(await story.getByTestId('task-story-mismatch').count()).toBe(1);
    // 詰まった依頼の詳細は畳んである。失敗したツールの名前と回数、エラーの要旨
    const more = flow.first().getByTestId('task-flow-more');
    expect(await more.getAttribute('open')).toBeNull();
    await more.locator('summary').click();
    expect(await more.getByTestId('task-flow-stuck').first().innerText()).toMatch(/^詰まり: view 失敗\(.+\)×1。エラー: 「.*not found」$/);
    // LLM の判定: セッションの要約と成果(達成・質・手戻り)、理由。依頼ごとの判定の理由(note)
    expect(await flow.first().getByTestId('task-flow-judge').innerText()).toContain('LLM の判定: 達成・質 4 / 5・手戻り 1 / 5。');
    expect(await more.getByTestId('task-flow-why').innerText()).toContain('成果の判定の理由(LLM):');
    expect(await page.getByTestId('task-flow-verdict').first().textContent()).toContain('検査用の架空の判定');
    // 経過は「経過(稼働時間帯)」の名前で、申告があるので参考に下げる
    expect(await page.getByTestId('task-metric-work').locator('.fk').innerText()).toBe('経過(稼働時間帯)');
    expect(await page.getByTestId('task-metric-work').locator('.fn').innerText()).toContain('主は申告の実稼働時間');
    // 人の名前を出さない(送り先の人のフォルダの記録の無い集計でも、人の列そのものを持たない)
    const heads = await page.getByTestId('task-sessions').locator('thead th').allInnerTexts();
    expect(heads.some((h) => h === '人' || h.includes('人数') || h.includes('送った人'))).toBe(false);
    // 戻る: タスクのタブ(戻るリンク)と、そのタスクで絞り込んだ一覧
    expect(await page.locator('a.crumb').first().getAttribute('href')).toBe('../atlas.html#tab=tasks');
    expect(await page.getByTestId('task-list-link').getAttribute('href')).toBe('../atlas.html#task=Q-1&tab=list');
    await page.getByTestId('task-list-link').click();
    await page.locator('[data-tab-panel="list"]:not([hidden])').waitFor();
    await expect.poll(() => page.getByTestId('shown-count').innerText()).toBe('6');
    // 詳細ページの「戻る」で開いたときはタスクのタブ
    await page.goto(fileUrl(join(out, 'tasks', q1.page!)));
    await page.locator('a.crumb:visible').first().click();
    await page.locator('[data-tab-panel="tasks"]:not([hidden])').waitFor();
  });

  it('e. タスクの設定が無いレポートでも、タスクのタブは出て、設定の仕方を案内する(製品名は書かない)', async () => {
    expect(plain.tasks ?? null).toBeNull();
    await openTasks(join(outPlain, 'atlas.html'));
    const empty = page.getByTestId('tasks-empty-state');
    expect(await empty.innerText()).toContain('管理ツールから書き出したタスクの XML を設定すると、タスクごとの評価が出ます');
    expect(await empty.innerText()).toContain('管理ツールのタスクと工数(任意)');
    expect(await page.getByTestId('tasks-setup-link').getAttribute('href')).toBe('glossary.html#task-tool');
    expect(await page.getByTestId('task-summary').count()).toBe(0);
    expect(existsSync(join(outPlain, 'tasks'))).toBe(false);
    expect(await page.locator('.toc-secs a').allInnerTexts()).toEqual(['タスクの設定']);
    // 目次の木の節の数も、設定が無いときのタスクのタブに実際に出る節の数(設定の案内の 1 つ)
    expect(await page.getByTestId('toc-count-tasks').innerText()).toBe('1');
  });

  it('g. 前の版(22)の埋め込み: 採用率・合わなかった点・効果の列と詳細ページへのリンクを出さず、「そのまま 0」の偽の 0 も出さない', async () => {
    const html = await readFile(join(out, 'atlas.html'), 'utf8');
    const old = extractEmbedded<ReportData>(html);
    old.version = 22;
    for (const t of old.tasks!.items) {
      delete t.page;
      delete t.effect;
      if (t.verdicts) for (const k of ['asIs', 'adoptRate', 'byMismatch', 'mismatchDecided', 'topMismatch'] as const) delete t.verdicts[k];
    }
    delete old.tasks!.summary.effectMin;
    delete old.tasks!.summary.retentionMin;
    const p = join(out, 'atlas-v22.html');
    await writeFile(p, html.replace(/(<script type="application\/json" id="atlas-data">)[\s\S]*?(<\/script>)/, (_m, a: string, b: string) => `${a}${serializeForScript(old)}${b}`));
    await openTasks(p);
    const t = page.getByTestId('tasks-table');
    expect(await t.locator('[data-testid="task-adopt"], [data-testid="task-mismatch"], [data-testid="task-ratio"], [data-testid="task-cost"], [data-testid="task-kept"]').count()).toBe(0);
    expect(await t.innerText()).not.toContain('そのまま 0');
    expect(await t.locator('thead').innerText()).not.toContain('採用率');
    expect(await t.getByTestId('task-page-link').count()).toBe(0);
    // ほかの列はそのまま出る
    expect((await cell('Q-1', 'task-human').innerText()).split('\n')[0]).toBe(hoursText(row('Q-1').humanHours));
  });

  it('h. 申告の時間: 要約に 4 つの時間(人手: 申告・LLM の推定、AI: 申告・記録)、申告どうしの比と浮いた時間。表・tasks.csv・詳細ページ・効いているか にも出る', async () => {
    const rep = d.tasks!.summary.reported!;
    // 申告がそろった完了タスク 5 件(Q-6 は未完了で比べない)。いろいろな書き方を読み、読めない値は無し
    expect([rep.tasks, rep.withEstimate, rep.withActual]).toEqual([5, 5, 6]);
    expect(rep.estimateHours).toBeCloseTo(6 + 3 + 2 + 2.5 + 4, 9);
    expect(rep.actualHours).toBeCloseTo(1.5 + 1.5 + 2.5 + 1 + 2, 9);
    expect(rep.ratioWhy).toBeNull();
    expect(row('Q-6').reported).toEqual({ estimateHours: null, actualHours: 0.5, ratio: null, savedHours: null });
    await openTasks();
    const s = page.getByTestId('task-summary');
    expect(await s.getAttribute('data-reported')).toBe('on');
    expect(await s.getByTestId('task-summary-reported-human').innerText()).toBe(hoursText(rep.estimateHours));
    expect(await s.getByTestId('task-summary-reported-actual').innerText()).toBe(hoursText(rep.actualHours));
    expect(await s.getByTestId('task-summary-reported-n').innerText()).toBe('申告がそろった完了タスク 5 件');
    expect(await s.getByTestId('task-summary-reported-ratio').innerText()).toBe(plainRatioText(rep.ratio));
    expect(await s.getByTestId('task-summary-reported-saved').innerText()).toBe(savedHoursText(rep.savedHours));
    expect(await s.getByTestId('task-summary-reported-ratio-line').innerText()).toContain('推定人手工数(申告)÷ 実稼働時間(申告)');
    expect(await s.getByTestId('task-summary-ratio-line').innerText()).toContain('推定人手工数(LLM の推定)÷ AI の実働(記録)');
    // 人手の 2 つは、両方を出せる同じタスクで並べる(差を点数にしない)
    expect(rep.pairTasks).toBe(5);
    expect(await s.getByTestId('task-summary-pair-reported').innerText()).toBe(hoursText(rep.pairReportedHours));
    expect(await s.getByTestId('task-summary-pair-llm').innerText()).toBe(hoursText(rep.pairLlmHours));
    // 4 つの時間の並び(人手 2 つが先、AI 2 つが後)
    expect(await s.locator('.time-k').allInnerTexts()).toEqual(['人手でやった場合(申告)申告', '人手でやった場合(LLM の推定)推定', 'AI を使って終えるまで(申告)申告', 'AI が動いた時間(記録)']);
    // 表: 申告の列。Q-3 は実稼働の方が長い。Q-6 の推定人手工数は読めない値なので「申告なし」
    expect(await cell('Q-3', 'task-reported-human').innerText()).toBe(hoursText(2));
    expect(await cell('Q-3', 'task-reported-actual').innerText()).toBe(hoursText(2.5));
    expect(await first(cell('Q-3', 'task-reported-ratio'))).toBe(plainRatioText(0.8));
    expect(await cell('Q-3', 'task-reported-saved').innerText()).toBe(`浮いた ${savedHoursText(-0.5)}`);
    expect(await cell('Q-6', 'task-reported-human').innerText()).toBe('申告なし');
    expect(await first(cell('Q-6', 'task-reported-ratio'))).toBe('—');
    expect(await page.getByTestId('tasks-table').locator('thead').innerText()).toContain('経過(稼働時間帯)');
    // tasks.csv の最後の 4 列
    const lines = (await readFile(join(out, 'tables', 'tasks.csv'), 'utf8')).replace(/^\uFEFF/, '').trim().split(/\r?\n/).map((l) => l.split(','));
    expect(lines[0].slice(-4)).toEqual(['推定人手工数(申告・時間)', '実稼働時間(申告・時間)', '推定人手工数(申告)÷ 実稼働時間(申告)', '浮いた時間(申告・時間)']);
    expect(lines.find((l) => l[0] === 'Q-1')!.slice(-4)).toEqual(['6', '1.5', '4', '4.5']);
    expect(lines.find((l) => l[0] === 'Q-6')!.slice(-4)).toEqual(['', '0.5', '', '']);
    // 効いているか(タスク単位): 主役はタスクのタブの要約と同じ 2 × 2(人手: 申告 | LLM の推定、AI: 申告 | 記録)。値・言葉・札・比の行も同じ部品
    await openTasks();
    const ids = ['reported-human', 'human', 'reported-actual', 'ai', 'reported-n', 'human-range', 'reported-ratio', 'reported-saved', 'ratio', 'ratio-range'];
    const summary: Record<string, string> = {};
    for (const id of ids) summary[id] = await s.getByTestId(`task-summary-${id}`).innerText();
    const keys = await s.locator('.time-k').allInnerTexts();
    const ratioKeys = await s.locator('.ratio-k').allInnerTexts();
    await page.goto(fileUrl(join(out, 'atlas.html')));
    const e = page.getByTestId('effect');
    expect(await e.getAttribute('data-mode')).toBe('tasks');
    for (const id of ids) expect(await e.getByTestId(`effect-${id}`).innerText(), id).toBe(summary[id]);
    expect(summary['reported-human']).toBe(hoursText(rep.estimateHours));
    expect(summary['reported-actual']).toBe(hoursText(rep.actualHours));
    expect(await e.locator('.time-k').allInnerTexts()).toEqual(keys);
    expect(await e.locator('.ratio-k').allInnerTexts()).toEqual(ratioKeys);
    expect(ratioKeys).toEqual(['推定人手工数(申告)÷ 実稼働時間(申告)', '推定人手工数(LLM の推定)÷ AI の実働(記録)']);
    // 描き分け: 申告は塗らない薄墨の枠(2 本)、推定と記録は 1 本ずつ。2 × 2 の段(上が人手、下が AI)
    expect(await e.locator('[data-testid="effect-times"].four').count()).toBe(1);
    for (const [c, n] of [['.bar.dec', 2], ['.bar.est', 1], ['.bar.rec', 1]] as const) expect(await e.locator(`.times ${c}`).count(), c).toBe(n);
    const top = async (id: string): Promise<number> => (await e.getByTestId(id).boundingBox())!.y;
    expect(await top('effect-time-reported-human')).toBeCloseTo(await top('effect-time-human'), 0);
    expect(await top('effect-time-reported-actual')).toBeCloseTo(await top('effect-time-ai'), 0);
    expect(await top('effect-time-reported-actual')).toBeGreaterThan(await top('effect-time-reported-human'));
    expect(await e.getByTestId('effect-times-of').innerText()).toMatch(/^「推定」と「記録」は、比べられる完了タスク/);
    // 主役に移した申告の比は、右の列に重ねて出さない。人手の 2 つを同じタスクで並べる 1 行は「読み方」に
    expect(await e.getByTestId('effect-reported').count()).toBe(0);
    expect(await e.locator('.right').innerText()).not.toContain('申告');
    expect(await e.locator('.card [data-testid="effect-pair"]').count()).toBe(0);
    expect(await e.getByTestId('effect-explain').getByTestId('effect-pair-reported').textContent()).toBe(hoursText(rep.pairReportedHours));
    expect(await e.getByTestId('effect-reported-note').textContent()).toContain('「申告」の札の値は、作業者が管理ツールに入れた時間');
    // 1440×900 の最初の 1 画面に、枠の全部と「どこで効くか」の見出しが入る
    for (const sel of ['#effect .card', '#where-h']) {
      const box = (await page.locator(sel).first().boundingBox())!;
      expect(box.y + box.height, sel).toBeLessThanOrEqual(900);
    }
    // 詳細ページ: 同じ形(時間の組の 2 × 2、比の 2 行、右に費用・採用率・残存・経過の小さな欄)。値はそのタスクの表の値
    await page.goto(fileUrl(join(out, 'tasks', row('Q-1').page!)));
    const tp = page.getByTestId('task-summary');
    expect(await tp.getAttribute('data-reported')).toBe('on');
    expect(await tp.locator('.time-k').allInnerTexts()).toEqual(keys);
    expect(await tp.locator('.ratio-k').allInnerTexts()).toEqual(ratioKeys);
    expect(await tp.getByTestId('task-summary-reported-human').innerText()).toBe(hoursText(6));
    expect(await tp.getByTestId('task-summary-reported-actual').innerText()).toBe(hoursText(1.5));
    expect(await tp.getByTestId('task-summary-reported-ratio').innerText()).toBe(plainRatioText(4));
    expect(await page.getByTestId('task-reported-saved').innerText()).toBe(savedHoursText(4.5));
    for (const [c, n] of [['.bar.dec', 2], ['.bar.est', 1], ['.bar.rec', 1]] as const) expect(await tp.locator(`.times ${c}`).count(), c).toBe(n);
    expect(await tp.locator('.fact .fk').allInnerTexts()).toEqual(['AI の費用(定価換算の目安)', '採用率(LLM の判定)', 'AI の変更の残存(VCS の記録。まとまり)', '経過(稼働時間帯)']);
    // 申告が片方だけのタスク(Q-6 は推定人手工数が読めない値)は「申告なし」と、比の「—」と理由
    await page.goto(fileUrl(join(out, 'tasks', row('Q-6').page!)));
    expect(await page.getByTestId('task-summary-reported-human').innerText()).toBe('申告なし');
    expect(await page.getByTestId('task-summary-reported-ratio').innerText()).toBe('—');
    expect(await page.getByTestId('task-summary-reported-why').innerText()).toBe('2 つの申告がそろうと出ます');
    expect(await page.getByTestId('task-summary-ratio').innerText()).toBe('—');
    expect(await page.getByTestId('task-summary-ratio-why').innerText()).toBe(taskRatioWhyText(row('Q-6'), EFFORT_RATIO_MIN_SESSIONS));
  });

  it('i. 前の版(23)の埋め込みでは、申告の欄を出さない', async () => {
    const html = await readFile(join(out, 'atlas.html'), 'utf8');
    const old = extractEmbedded<ReportData>(html);
    old.version = 23;
    for (const t of old.tasks!.items) delete t.reported;
    delete old.tasks!.summary.reported;
    const p = join(out, 'atlas-v23.html');
    await writeFile(p, html.replace(/(<script type="application\/json" id="atlas-data">)[\s\S]*?(<\/script>)/, (_m, a: string, b: string) => `${a}${serializeForScript(old)}${b}`));
    await openTasks(p);
    expect(await page.getByTestId('task-summary').getAttribute('data-reported')).toBe('off');
    expect(await page.locator('[data-testid^="task-summary-reported"], [data-testid^="task-reported"]').count()).toBe(0);
    expect(await page.getByTestId('tasks-table').locator('thead').innerText()).not.toContain('申告');
    // 前と同じ 2 つの時間は出る
    expect(await page.getByTestId('task-summary').locator('.time-k').count()).toBe(2);
    await page.goto(fileUrl(p));
    expect(await page.getByTestId('effect-reported').count()).toBe(0);
  });

  it('f. 390px で、タスクのタブと詳細ページが横にはみ出さない', async () => {
    const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
      const over = (): Promise<boolean> => narrow.evaluate<boolean>('document.documentElement.scrollWidth > document.documentElement.clientWidth + 1');
      await narrow.goto(fileUrl(join(out, 'atlas.html')) + '#tab=tasks');
      await narrow.locator('[data-tab-panel="tasks"]:not([hidden])').waitFor();
      expect(await over()).toBe(false);
      // 概況の「効いているか」の 2 × 2 も、390px では時間を縦に積み、はみ出さない
      await narrow.goto(fileUrl(join(out, 'atlas.html')));
      await narrow.getByTestId('effect').waitFor();
      expect(await over()).toBe(false);
      const card = (await narrow.locator('#effect .card').boundingBox())!;
      for (const id of ['effect-time-reported-human', 'effect-time-human', 'effect-time-reported-actual', 'effect-time-ai']) {
        const b = (await narrow.getByTestId(id).boundingBox())!;
        expect(b.x + b.width, id).toBeLessThanOrEqual(card.x + card.width);
      }
      await narrow.goto(fileUrl(join(out, 'tasks', row('Q-1').page!)));
      await narrow.getByTestId('task-page').waitFor();
      expect(await over()).toBe(false);
    } finally {
      await narrow.close();
    }
  });
});
