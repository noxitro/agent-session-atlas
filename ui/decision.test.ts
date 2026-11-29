// 概況の 4 つの問い(効いているか・どこで効くか・何が効くか・信じてよいか)の出方(Playwright の Chromium。生成した atlas.html を file:// で開く)。
//  a. タスクの記録があり、比べられる完了タスクが下限以上: 主役はタスク単位(比べられる完了タスクの合計の 2 つの時間と、その下の推定人手工数 ÷ AI の実働の小さな行・幅・実働が短いときの注意・件数・所要の参考の行・絞り込みに従わない文)。費用はタスクの等分で、絞り込みで変わらない
//  b. タスクの記録が無い・判定あり・依頼ごとの判定あり・wiki を数えた: 主役はセッション単位と案内の 1 文。比の分母が短いときの注意は、効いているか・AI 投入量 vs 推定人手工数・群の表で同じ判定。普段の工程の表が先・工程ごとの表が後、wiki の答えと差の 1 文、群の表と軸・工程の切り替え、「比べる」へ A ≠ B の条件で移る
//  b2. 工程の選択が絞り込みで 0 件になったら「すべて」に戻る。人で絞ると人の評価に使わない旨の 1 文
//  c. 依頼ごとの判定が無い: 普段の工程の表と採用率の列を出さず、信じてよいかに「未判定」
//  d. wiki を数えていない: wiki の答えの代わりに理由の文、wiki の軸は理由の文
//  e. 未判定: 主役の組の人手は「未判定」(比の行なし)、費用の主の額は表示中のセッション全体の AIU、信じてよいかに注意の印
//  f. 1440×900 の最初の 1 画面に「効いているか」の枠の全部と「どこで効くか」の見出しが入る(タスクあり・なし)
// どの画面でもページ内の例外とコンソールのエラーが無いこと。数字はどれも架空の fixture
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { shotOnFailure } from './failure-shot.ts';
import { buildFixtureHome, FIXTURE_WIKIS, FIXTURES, ROOT, cliCommand } from '../e2e/fixture-home.ts';
import { extractEmbedded } from '../packages/report/src/lib/embed.ts';
import { costTally, usdText } from '../packages/report/src/lib/cost.ts';
import { SHORT_ACTIVE_CELL, SHORT_ACTIVE_TEXT, hoursRangeText, hoursText, ratioRangeText, ratioText, shortActive, shortRatio } from '../packages/report/src/lib/effort-ratio.ts';
import { aggregate } from '../packages/report/src/lib/aggregate.ts';
import { int } from '../packages/report/src/lib/format.ts';
import { mainPhaseOf } from '../packages/report/src/lib/main-phase.ts';
import { COMPARE_MIN_SESSIONS } from '../packages/report/src/lib/compare.ts';
import { diffVerdictText, settingTable, wikiAnswer } from '../packages/report/src/lib/setting-groups.ts';
import { comparableShare, taskEffectState, taskRatioScopeText } from '../packages/report/src/lib/task-effect.ts';
import { WIKI_NOT_COUNTED } from '../packages/report/src/lib/wiki.ts';
import type { ReportData } from '../packages/report/src/lib/types.ts';

const WORK = join(ROOT, 'out', 'ui-decision');
const fileUrl = (p: string): string => `file:///${p.replace(/\\/g, '/')}`;
const sid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

describe('概況の 4 つの問い', () => {
  const out = join(WORK, 'out');
  const outTasks = join(WORK, 'out-tasks');
  const outNoWiki = join(WORK, 'out-nowiki');
  const html = { unjudged: join(out, 'atlas-unjudged.html'), noVerdicts: join(out, 'atlas-noverdicts.html'), main: join(out, 'atlas.html'), tasks: join(outTasks, 'atlas.html'), noWiki: join(outNoWiki, 'atlas.html') };
  const data: Partial<Record<keyof typeof html, ReportData>> = {};
  let close: () => Promise<void>;
  let browser: Browser;
  let page: Page;
  const problems: string[] = [];

  function atlas(args: string[], env: NodeJS.ProcessEnv = {}): string {
    const r = spawnSync(...cliCommand(args), { cwd: ROOT, encoding: 'utf8', timeout: 300_000, env: { ...process.env, TZ: 'UTC', ...env } });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    return r.stdout;
  }

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true });
    await mkdir(WORK, { recursive: true });
    let home: string;
    ({ home, close } = await buildFixtureHome(join(WORK, 'home')));
    const sample = JSON.parse(await readFile(join(FIXTURES, 'judgments-sample.json'), 'utf8')) as { items: Record<string, unknown>[] };
    const judge = async (file: string, ids: string[], hours: (i: number) => number, confidence = 0.6): Promise<void> => {
      const items = ids.map((id, i) => ({ ...sample.items[0], sessionId: id, humanEffort: { hours: hours(i), low: hours(i) / 2, high: hours(i) * 2, confidence, rationale: '検査用の架空の値' } }));
      await writeFile(file, JSON.stringify({ ...sample, items }));
    };

    // 1) タスクの記録なし・wiki を数えた: 未判定 → 工数の判定 → 依頼ごとの判定
    atlas(['all', '--home', home, '--out', out, '--notes-dir', join(WORK, 'notes')]);
    await copyFile(html.main, html.unjudged);
    const base = extractEmbedded<ReportData>(await readFile(html.main, 'utf8'));
    const ids = base.sessions.filter((s) => !s.empty).map((s) => s.id);
    await judge(join(WORK, 'judgments-many.json'), ids, (i) => 2 + i);
    // メモ・タスクの置き場はいつも作業用の場所を指す(指さないとリポジトリ直下の atlas-notes/ に書く)
    atlas(['judge', 'import', join(WORK, 'judgments-many.json'), '--out', out, '--notes-dir', join(WORK, 'notes')]);
    await copyFile(html.main, html.noVerdicts);
    atlas(['turns', 'bundle', '--unjudged', '--out', out, '--notes-dir', join(WORK, 'notes')]);
    const m = JSON.parse(await readFile(join(out, 'turn-bundle', 'manifest.json'), 'utf8')) as { phases: string[]; chunks: { sessionId: string; turns: number[] }[] };
    const outcomes = ['as_is', 'fix_content', 'as_is', 'rejected', 'as_is'] as const;
    const items = m.chunks.flatMap((c) => c.turns.map((turn, i) => ({ sessionId: c.sessionId, turn, kind: 'task', outcome: outcomes[(turn + i) % outcomes.length], mismatch: outcomes[(turn + i) % outcomes.length] === 'as_is' ? null : 'requirement', phase: m.phases[turn % 2], confidence: 0.6, note: '検査用の架空の判定' })));
    await writeFile(join(WORK, 'turn-judgments.json'), JSON.stringify({ schemaVersion: 1, judge: { model: null }, items }));
    atlas(['turns', 'import', join(WORK, 'turn-judgments.json'), '--out', out, '--notes-dir', join(WORK, 'notes')]);

    // 2) wiki を数えていない集計(vault を指定しない設定)
    const noWikiCfg = join(WORK, 'atlas.config.nowiki.json');
    await writeFile(noWikiCfg, JSON.stringify({}));
    atlas(['all', '--home', home, '--out', outNoWiki, '--notes-dir', join(WORK, 'notes-nowiki')], { ATLAS_CONFIG: noWikiCfg });

    // 3) タスクの記録があり、比べられる完了タスクが下限以上: 完了日時(記録)のある 5 つの完了タスクと 1 つの未完了タスクに、手で紐づける。
    //    s08 は完了の Q-5 と未完了の Q-6 の 2 つに紐づける(費用と工数はタスクの数で等分し、比べられるのは Q-5 の半分だけ)
    const xml = join(WORK, 'export.xml');
    const task = (id: string, done: boolean): string => `<Task><Id>${id}</Id><Name>架空のタスク ${id}</Name><Status>${done ? 'Done' : 'Open'}</Status>${done ? '<ClosedDate>2026-11-20</ClosedDate>' : ''}</Task>`;
    await writeFile(xml, `<?xml version="1.0" encoding="UTF-8"?>\n<Export><Tasks>${['Q-1', 'Q-2', 'Q-3', 'Q-4', 'Q-5'].map((t) => task(t, true)).join('')}${task('Q-6', false)}</Tasks></Export>\n`);
    const tasksCfg = join(WORK, 'atlas.config.tasks.json');
    await writeFile(tasksCfg, JSON.stringify({ wikis: FIXTURE_WIKIS, tasks: { file: xml, doneAt: 'ClosedDate' } }));
    const notesTasks = join(WORK, 'notes-tasks');
    await mkdir(notesTasks, { recursive: true });
    const manual = (taskIds: string[]) => ({ taskIds, source: 'manual', reason: '検査用の手動の紐づけ', at: '2026-11-01T00:00:00.000Z' });
    const links = { [sid(1)]: manual(['Q-1']), [sid(2)]: manual(['Q-2']), [sid(3)]: manual(['Q-3']), [sid(4)]: manual(['Q-4']), [sid(5)]: manual(['Q-5']), [sid(8)]: manual(['Q-5', 'Q-6']) };
    await writeFile(join(notesTasks, 'task-links.json'), JSON.stringify({ version: 2, links }));
    atlas(['all', '--home', home, '--out', outTasks, '--notes-dir', notesTasks], { ATLAS_CONFIG: tasksCfg });
    await judge(join(WORK, 'judgments-tasks.json'), Object.keys(links), (i) => 10 + i * 5, 0.8);
    atlas(['judge', 'import', join(WORK, 'judgments-tasks.json'), '--out', outTasks, '--notes-dir', notesTasks], { ATLAS_CONFIG: tasksCfg });
    atlas(['build', '--out', outTasks, '--notes-dir', notesTasks], { ATLAS_CONFIG: tasksCfg });

    for (const k of Object.keys(html) as (keyof typeof html)[]) data[k] = extractEmbedded<ReportData>(await readFile(html[k], 'utf8'));
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
    });
  }, 900_000);
  afterAll(async () => {
    await browser?.close();
    await close?.();
  });
  beforeEach((ctx) => shotOnFailure(ctx, () => page));
  afterEach(() => {
    expect(problems.splice(0)).toEqual([]);
  });

  const effect = () => page.getByTestId('effect');
  const open = async (file: string, hash = ''): Promise<void> => {
    await page.goto(fileUrl(file) + hash);
    await effect().waitFor({ state: 'visible' });
  };
  /** 最初の 1 画面(1440×900)に、主役の枠の全部と「どこで効くか」の見出しが入る */
  async function firstViewport(): Promise<void> {
    await page.evaluate('window.scrollTo(0, 0)');
    for (const sel of ['#effect .card', '#where-h']) {
      const box = (await page.locator(sel).first().boundingBox())!;
      expect(box, sel).not.toBeNull();
      expect(box.y + box.height, sel).toBeLessThanOrEqual(900);
    }
  }

  it('a. タスク単位: 比べられる完了タスクが下限以上なら、主役はタスクの合計どうしの「推定人手工数 ÷ AI の実働」と幅。所要は参考の行。費用はタスクの等分で、絞り込みに従わない', async () => {
    const d = data.tasks!;
    const t = d.tasks!;
    expect(t.summary.included).toBeGreaterThanOrEqual(t.summary.ratioMin);
    const st = taskEffectState(t, d.sessions);
    expect(st.mode).toBe('tasks');
    if (st.mode !== 'tasks') throw new Error('タスク単位になっていません');
    await open(html.tasks);
    expect(await effect().getAttribute('data-mode')).toBe('tasks');
    // 主役はセッション単位と同じ物差し・同じ言葉(分子と分母の次元がそろった比)
    expect(await page.getByTestId('effect-ratio').innerText()).toBe(ratioText(st.ratio));
    expect(st.ratio).toBeCloseTo(st.hours / (st.activeMs / 3_600_000));
    if (st.base === st.included) {
      expect(st.hours).toBeCloseTo(t.summary.humanHours);
      expect(st.activeMs).toBeCloseTo(t.summary.aiActiveMs);
    }
    expect(await effect().locator('a.ratio-k').innerText()).toBe('推定人手工数 ÷ AI の実働');
    expect(await effect().locator('a.ratio-k').getAttribute('href')).toBe('glossary.html#human-vs-ai');
    // 主役の組: 2 つの時間は比と同じ母集団(実働の記録がそろった比べられる完了タスクの合計)
    expect(await page.getByTestId('effect-human').innerText()).toBe(hoursText(st.hours));
    expect(await page.getByTestId('effect-ai').innerText()).toBe(hoursText(st.activeMs / 3_600_000));
    if (st.low != null && st.high != null) expect(await page.getByTestId('effect-human-range').innerText()).toBe(`幅 ${hoursRangeText(st.low, st.high)}`);
    // 「約」と幅の作法(幅をそろえられなければ、その理由)
    if (st.range) expect(await page.getByTestId('effect-ratio-range').innerText()).toBe(ratioRangeText(st.range));
    else expect(await page.getByTestId('effect-ratio-range-why').innerText()).toContain('幅は出していません');
    expect(await page.getByTestId('effect-ratio-note').innerText()).toContain('削減量そのものではなく目安です');
    // この fixture は AI の実働が分で書く長さ: 比の行の横に注意の印と言葉(比は消さない)
    expect(shortActive(st.activeMs / 3_600_000)).toBe(true);
    expect(await page.getByTestId('effect-ratio-short').innerText()).toContain(SHORT_ACTIVE_TEXT);
    expect(await page.getByTestId('effect-ratio-short').locator('svg').count()).toBe(1);
    expect(await page.getByTestId('effect-ratio-line').getByTestId('effect-ratio-short').count()).toBe(1);
    // 注意を出すときは、比を倍率として読む手がかりの文(1 を超えるほど…)を出さない
    expect(await page.getByTestId('effect-ratio-hint').count()).toBe(0);
    // 2 つの時間の値の直下に、母集団の短い 1 行(人手と AI で同じ言葉)
    for (const id of ['effect-human-of', 'effect-ai-of']) expect(await page.getByTestId(id).innerText(), id).toBe(`比べられる完了タスク ${int(st.base)} 件分`);
    // タスクの所要は主役の組にも比にも入れない
    expect(await effect().locator('.times').innerText()).not.toContain(hoursText(t.summary.workMs / 3_600_000));
    expect(await page.getByTestId('effect-tasks-fixed').innerText()).toBe('タスクの値は集計したときのもので、上の絞り込みに従いません。');
    expect(await page.getByTestId('effect-ratio-scope').innerText()).toBe(taskRatioScopeText(st));
    // 主役の枠の中では「AI を使った場合の工数」と言わない(タスクの節の言葉と比はそのまま)
    expect(await effect().innerText()).not.toContain('AI を使った場合の工数');
    expect(await effect().innerText()).not.toContain('品質');
    // 2 つの時間の下の細い棒(推定・記録)。タスクの所要は棒にせず、比に入れない参考の行
    for (const c of ['.bar.est', '.bar.rec']) expect(await effect().locator(`.times ${c}`).count(), c).toBe(1);
    expect(await effect().locator('.bar.task').count()).toBe(0);
    expect(await page.getByTestId('effect-task-work').innerText()).toContain('タスクの所要(開始〜完了の経過。待ち・並行を含み、工数ではない)');
    expect(await page.getByTestId('cover-tasks-work').innerText()).toBe(hoursText(t.summary.workMs / 3_600_000));
    expect(await page.getByTestId('cover-tasks-included').innerText()).toBe(await page.getByTestId('tasks-included').innerText());
    expect(await page.getByTestId('effect-task-hint').count()).toBe(0);
    // タスクの節の比は所要で割ったもの(言葉と比はそのまま)。主役の枠からタスクの節へ辿れる
    expect(await page.getByTestId('tasks-ratio').innerText()).toBe(ratioText(t.summary.ratio));
    expect(await effect().locator('a[href="#tasks"]').count()).toBeGreaterThan(0);
    // 推定人手 1 時間あたりの費用は、右の列の費用の欄の隣(同じ欄の並び)
    expect(await effect().locator('.right [data-testid="effect-facts"] > [data-testid="effect-cost"] + [data-testid="effect-cost-per-hour"]').count()).toBe(1);
    expect(await effect().locator('.hero [data-testid="effect-cost-per-hour"]').count()).toBe(0);
    // 費用: 比べられる完了タスクに紐づいたセッションを、工数を数えるタスクの数で等分して足す(s08 は Q-5 と Q-6 に数えるので半分)
    const share = comparableShare(t);
    expect(share({ id: sid(8) })).toBe(0.5);
    const tally = costTally(d.sessions, share);
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe(tally.usd == null ? '記録なし' : usdText(tally.usd));
    expect(await page.getByTestId('effect-cost-scope').innerText()).toContain(`AIU の記録がある ${int(tally.withAiu)} / ${int(tally.sessions)} セッション分`);
    expect(await page.getByTestId('effect-cost-partial').count()).toBe(tally.withAiu < tally.sessions ? 1 : 0);
    expect(await page.getByTestId('effect-cost-note').innerText()).toContain('請求額ではありません');
    // 成果の扱い(LLM の判定)と AI の変更の残存(VCS の記録)は別々の名前の欄
    expect(await page.getByTestId('effect-quality-verdicts').innerText()).toContain('成果の扱い(LLM の判定)');
    expect(await page.getByTestId('effect-quality-verdicts').innerText()).toContain('依頼ごとの判定がありません');
    if (d.retention) {
      expect(await page.getByTestId('effect-quality-retention').innerText()).toContain('AI の変更の残存(VCS の記録');
      expect(await page.getByTestId('effect-quality-retention').innerText()).toContain('良し悪しではありません');
    }
    // 信じてよいか: 先頭の行がタスクの母集団(出所の数)。主役の枠からリンク
    expect(await page.getByTestId('trust-table').locator('tbody tr').first().getAttribute('data-testid')).toBe('trust-tasks');
    expect(await page.getByTestId('trust-tasks').innerText()).toContain('手動 6');
    expect(await page.getByTestId('trust-tasks').innerText()).toContain(`比べられる完了タスク ${int(t.summary.included)} / 紐づいたタスク ${int(t.summary.tasks)} 件`);
    // 比に入れるタスクに数える、推定と実働の記録の両方があるセッション(重ならない数)と下限
    expect(st.sessions).toBeGreaterThanOrEqual(st.sessionMin);
    expect(await page.getByTestId('trust-tasks-sessions').innerText()).toBe(`。比に入れるタスクに数えるセッション(推定と実働の記録の両方があるもの)${int(st.sessions)} 件(下限 ${int(st.sessionMin)} 件)`);
    expect(await page.getByTestId('effect-trust-link').getAttribute('href')).toBe('#trust');
    await firstViewport();
    // 絞り込んでもタスクの値と費用は変わらない
    const before = await page.getByTestId('effect-cost-usd').innerText();
    await page.goto(fileUrl(html.tasks) + `#project=${encodeURIComponent(d.sessions.find((s) => s.id === sid(2))!.project)}`);
    await expect.poll(() => page.getByTestId('shown-count').innerText()).not.toBe(int(d.sessions.filter((s) => !s.empty).length));
    expect(await page.getByTestId('effect-ratio').innerText()).toBe(ratioText(st.ratio));
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe(before);
  });

  it('b. セッション単位(タスクなし・判定あり): 案内の 1 文、工程ごとの表、普段の工程の表、wiki の答え、群の表の切り替え、「比べる」へ条件つきで', async () => {
    await open(html.main);
    expect(await effect().getAttribute('data-mode')).toBe('sessions');
    // 比の分母(AI の実働)が短い: 効いているかの比の行・AI 投入量 vs 推定人手工数の比の欄・何が効くかの群の表の比の列に、同じ判定で注意(比は消さない)
    const vis = data.main!.sessions.filter((s) => !s.empty);
    const o = aggregate(vis).overall;
    expect(shortRatio(o)).toBe(true);
    expect(await page.getByTestId('effect-ratio-short').innerText()).toContain(SHORT_ACTIVE_TEXT);
    expect(await page.getByTestId('effect-ratio-hint').count()).toBe(0);
    for (const id of ['effect-human-of', 'effect-ai-of']) expect(await page.getByTestId(id).innerText(), id).toBe(`推定のある ${int(o.ratioBase.sessions)} セッション分`);
    const jShort = page.getByTestId('judgments-ratio-short');
    expect(await jShort.innerText()).toContain(SHORT_ACTIVE_TEXT);
    expect(await jShort.locator('svg').count()).toBe(1);
    expect(await page.getByTestId('judgments-ratio').innerText()).toBe(ratioText(o.ratioBase.hours / (o.ratioBase.activeMs / 3_600_000)));
    // 注意を出すときは、欄の補足に「1 を超えるほど…」を出さない(効いているかと同じ決まり)
    expect(await page.getByTestId('judgments-ratio-hint').count()).toBe(0);
    // プロジェクトごとの行も同じ判定(比を出す行だけ)
    const projShort = aggregate(vis).byProject.filter((b) => b.judgedSessions > 0 && shortRatio(b)).length;
    expect(await page.getByTestId('judgments-row-short').count()).toBe(projShort);
    // 群の表(モデルと推論強度): 比を出し、分母が短い群に印と短い言葉。全文は title と読み上げで
    const groups = settingTable(vis, 'model').rows;
    const trs = page.getByTestId('what-table').locator('tbody tr');
    let marked = 0;
    for (let i = 0; i < (await trs.count()); i++) {
      const tr = trs.nth(i);
      const key = await tr.getAttribute('data-group');
      const g = groups.find((r) => r.key === key)!;
      expect(g, `群 ${i}`).toBeTruthy();
      const mark = tr.getByTestId('what-ratio-short');
      expect(await mark.count(), g.key).toBe(g.stats.ratioShort ? 1 : 0);
      expect(await tr.getByTestId('what-ratio').innerText(), g.key).toContain(ratioText(g.stats.ratio.ratio));
      if (g.stats.ratioShort) {
        marked++;
        // 見える言葉は短い言葉(読み上げは全文の側だけ)
        expect(await mark.locator('[aria-hidden="true"]:not(svg)').innerText()).toBe(SHORT_ACTIVE_CELL);
        expect(await mark.getAttribute('title')).toBe(SHORT_ACTIVE_TEXT);
        expect(await mark.locator('.sr-only').textContent()).toBe(`、注意: ${SHORT_ACTIVE_TEXT}`);
        expect(await mark.locator('svg').count()).toBe(1);
      }
    }
    // この fixture は群の比の分母も短い(注意が出る側の確かめ)
    expect(marked).toBeGreaterThan(0);
    expect(await page.getByTestId('effect-task-hint').innerText()).toContain('管理ツールのタスクの XML を設定すると、タスクごとの効果が出ます');
    expect(await page.getByTestId('effect-task-hint').locator('a').getAttribute('href')).toBe('glossary.html#task-tool');
    expect(await page.getByTestId('effect-quality-verdicts').count()).toBe(0);
    // 目次: 概況の先頭は 4 つの問い
    expect((await page.locator('.toc-group[aria-label="概況"] ol a').allInnerTexts()).slice(0, 5)).toEqual(['効いているか', 'どこで効くか', '何が効くか', '信じてよいか', '規模と推移']);
    // どこで効くか: 判定があれば、普段の工程ごとの採用(効果の信号)が先、ツールから決める工程の表が「どこで動き、どこで詰まるか」の小見出しで後
    const where = page.getByTestId('where-table');
    expect(await where.locator('tbody tr').count()).toBeGreaterThan(0);
    expect(await where.locator('thead th').allInnerTexts()).toEqual(['工程', '依頼', '実働(全体に占める割合)', 'AI の費用(目安)', '詰まりのあった依頼', '次の依頼で直し・差し戻し']);
    const usualTable = page.getByTestId('where-usual-table');
    expect(await usualTable.locator('tbody tr').count()).toBeGreaterThan(0);
    expect(await page.evaluate(`!!(document.querySelector('[data-testid="where-usual-table"]').compareDocumentPosition(document.querySelector('[data-testid="where-table"]')) & Node.DOCUMENT_POSITION_FOLLOWING)`)).toBe(true);
    expect(await page.locator('#where-flow-h').innerText()).toBe('どこで動き、どこで詰まるか');
    // 依頼に割り振れた費用と、セッション全体の費用の違いを 1 文で
    const costNote = await page.getByTestId('where-cost-note').innerText();
    expect(costNote).toContain('依頼に割り振れた分');
    expect(costNote).toContain('表示中のセッション全体の費用は');
    expect(costNote).toContain('セッション全体より少なく出ます');
    expect(await page.getByTestId('where-more').getAttribute('href')).toBe('#phases');
    // 何が効くか: wiki の答え(記録と LLM の見立てが別の欄)と、相関の 1 文(畳まない)
    expect(await page.getByTestId('what-wiki-record').innerText()).toContain('手戻りのないセッションの割合');
    expect(await page.getByTestId('what-wiki-llm').innerText()).toContain('LLM の見立て');
    // 大きな字の横に、差があるかの 1 文(差の幅から)と、LLM の見立ての分母(延べ n 件)・分からない・未判定の件数
    const verdict = page.getByTestId('what-wiki-verdict');
    const wa = wikiAnswer(data.main!.sessions.filter((s) => !s.empty), data.main!.wikiPageNames ?? []);
    expect(await verdict.getAttribute('data-verdict')).toBe(wa.verdict);
    expect(await verdict.innerText()).toBe(diffVerdictText(wa.verdict, COMPARE_MIN_SESSIONS));
    expect(await page.getByTestId('what-wiki-pages-n').innerText()).toMatch(/^延べ \d+ 件/);
    expect(await page.getByTestId('what-wiki-pages-other').innerText()).toMatch(/^分からない \d+・未判定 \d+ は分母に入れていません$/);
    const caution = await page.getByTestId('what-caution').innerText();
    expect(caution).toContain('差は相関で、条件(期間・作業の中身・人)の違いが原因とは限りません');
    expect(caution).toContain('群が多いと、偶然の差も出ます。セッションの大きさ(実働)の違いもそのまま差に出ます');
    const table = page.getByTestId('what-table');
    expect(await table.locator('thead th').allInnerTexts()).toContain('採用率(LLM)');
    // 残存の列は無い(群どうしで残存を並べない)。照合してあれば「比べる」へのリンク
    expect(await table.locator('thead th').allInnerTexts()).not.toContain('残存(記録)');
    if (data.main!.retention) expect(await page.getByTestId('what-retention-link').locator('a').getAttribute('href')).toBe('#compare');
    // 軸を切り替える(どの軸も表か理由の文。値が 1 つも出ない群は畳む)
    for (const a of ['wiki', 'skill', 'agent', 'mcp', 'model']) {
      await page.getByTestId(`what-axis-${a}`).click();
      expect(await page.getByTestId(`what-axis-${a}`).getAttribute('aria-pressed')).toBe('true');
      expect((await table.count()) + (await page.getByTestId('what-empty').count()), a).toBeGreaterThanOrEqual(1);
      const folded = page.getByTestId('what-folded');
      if (await folded.count()) expect(await folded.locator('summary').innerText()).toMatch(/^件数が下限に届かない群 \d+ 件$/);
    }
    // 工程で絞ると、主な工程がその工程のセッションだけで数える
    const opt = page.getByTestId('what-phase').locator('option').nth(1);
    const value = (await opt.getAttribute('value'))!;
    const label = await opt.innerText();
    await page.getByTestId('what-phase').selectOption(value);
    const n = Number(/(\d+)\)$/.exec(label)![1]);
    expect(await page.getByTestId('what-scope').innerText()).toContain(`${int(n)} セッション(主な工程が`);
    await page.getByTestId('what-phase').selectOption('');
    // 群の「比べる」: A と B が違う選び方で開く(そのモデルに強度が 2 つ以上なら推論強度どうし、1 つならモデルどうし)
    // 件数が下限に届かない群(畳んだ表)の「比べる」も同じ決まり。畳んであれば開いてから
    const folded = page.getByTestId('what-folded');
    if ((await folded.count()) && (await folded.getAttribute('open')) == null) await folded.locator('summary').click();
    const links = page.locator('#what tbody tr').filter({ has: page.getByTestId('what-compare') });
    const nLinks = await links.count();
    expect(nLinks).toBeGreaterThan(0);
    for (let i = 0; i < nLinks; i++) {
      const cmp = links.nth(i);
      const group = (await cmp.locator('th').innerText()).split('\n')[0];
      const [model, eff] = group.split(' · ');
      await cmp.getByTestId('what-compare').click();
      await expect.poll(() => page.locator('#compare .seg button[aria-pressed="true"]').innerText()).toMatch(/^(推論強度|モデル)$/);
      if ((await page.locator('#compare .seg button[aria-pressed="true"]').innerText()) === '推論強度') {
        expect(await page.getByTestId('compare-effort-model').locator('option:checked').innerText()).toContain(model);
        expect(await page.getByTestId('compare-effort-a').inputValue()).toBe(eff);
        expect(await page.getByTestId('compare-effort-b').inputValue()).not.toBe(eff);
      } else {
        expect(await page.getByTestId('compare-model-a').locator('option:checked').innerText()).toContain(model);
        expect(await page.getByTestId('compare-model-b').inputValue()).not.toBe(await page.getByTestId('compare-model-a').inputValue());
      }
      await page.evaluate('window.scrollTo(0, 0)');
    }
    // 信じてよいか
    expect(await page.getByTestId('trust-verdicts').innerText()).toContain('判定した依頼');
    expect(await page.getByTestId('trust-cover').innerText()).toContain('判定済み');
    expect(await page.getByTestId('trust-missing').locator('a').getAttribute('href')).toBe('#missing-legend');
    expect(await page.locator('#missing-legend').count()).toBe(1);
    expect(await page.getByTestId('trust-tasks').count()).toBe(0);
    await page.evaluate('window.scrollTo(0, 0)');
    await firstViewport();
  });

  it('b2. 「工程」を選んだ後、上の絞り込みでその工程が 0 件になったら「すべて」に戻し、状態の行で知らせる。人で絞ると人の評価に使わない旨の 1 文', async () => {
    await open(html.main);
    const shown = data.main!.sessions.filter((s) => !s.empty);
    const sel = page.getByTestId('what-phase');
    const value = (await sel.locator('option').nth(1).getAttribute('value'))!;
    const other = shown.find((s) => mainPhaseOf(s.turnRows) !== value)!;
    expect(other).toBeTruthy();
    await sel.selectOption(value);
    expect(await sel.inputValue()).toBe(value);
    expect(await page.getByTestId('what-phase-status').innerText()).toBe('');
    // その工程のセッションが無い絞り込み(選んだ 1 件)に変える
    await page.goto(fileUrl(html.main) + `#ids=${other.id}`);
    await expect.poll(() => page.getByTestId('shown-count').innerText()).toBe('1');
    await expect.poll(() => sel.inputValue()).toBe('');
    expect(await sel.locator('option:checked').innerText()).toMatch(/^すべて\(/);
    expect(await page.getByTestId('what-phase-status').innerText()).toContain('工程を「すべて」に戻しました');
    expect(await page.getByTestId('what-phase-status').getAttribute('role')).toBe('status');
    expect(await page.getByTestId('effect-person-note').count()).toBe(0);
    // 人で絞っているとき(この fixture に人の記録は無いので、URL で人を指す)
    await page.goto(fileUrl(html.main) + '#person=someone');
    await expect.poll(() => page.getByTestId('effect-person-note').count()).toBe(1);
    expect(await page.getByTestId('effect-person-note').innerText()).toBe('人で絞っています。このレポートは人の評価には使いません(作業や設定の比べ方に使ってください)。');
  });

  it('c. 依頼ごとの判定が無い: 普段の工程の表と採用率の列を出さず、案内と「未判定」', async () => {
    await open(html.noVerdicts);
    expect(await page.getByTestId('where-usual-table').count()).toBe(0);
    expect(await page.getByTestId('where-no-verdicts').innerText()).toContain('依頼ごとの採用(LLM の判定)はまだありません');
    expect(await page.getByTestId('what-table').locator('thead th').allInnerTexts()).not.toContain('採用率(LLM)');
    expect(await page.getByTestId('trust-verdicts').innerText()).toContain('未判定');
  });

  it('d. wiki を数えていない: wiki の答えの代わりに理由、wiki の軸も理由', async () => {
    await open(html.noWiki);
    expect(data.noWiki!.wikiVaults).toBe(0);
    expect(await page.getByTestId('what-wiki').count()).toBe(0);
    expect(await page.getByTestId('what-wiki-off').innerText()).toBe(WIKI_NOT_COUNTED);
    await page.getByTestId('what-axis-wiki').click();
    expect(await page.getByTestId('what-empty').innerText()).toBe(WIKI_NOT_COUNTED);
    expect(await page.getByTestId('what-table').count()).toBe(0);
  });

  it('e. 未判定: 主役は「未判定」、費用の主の額は表示中のセッション全体の AIU(未判定でも出る)、1 時間あたりは「—」、信じてよいかは未判定と注意の印', async () => {
    await open(html.unjudged);
    expect(await page.getByTestId('effect-human').innerText()).toBe('未判定');
    expect(await page.getByTestId('effect-ratio-line').count()).toBe(0);
    // AI の時間の直下の母集団は表示中の全セッション(規模と推移の実働時間と同じ)。人手の側は値が無いので行も無い
    expect(await page.getByTestId('effect-ai-of').innerText()).toBe('表示中の全セッション');
    expect(await page.getByTestId('effect-human-of').count()).toBe(0);
    expect(await page.getByTestId('judgments-ratio-short').count()).toBe(0);
    const tally = costTally(data.unjudged!.sessions.filter((s) => !s.empty));
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe(tally.usd == null ? '記録なし' : usdText(tally.usd));
    expect(await page.getByTestId('effect-cost-scope').innerText()).toBe(`表示中のセッション全体。AIU の記録がある ${int(tally.withAiu)} / ${int(tally.sessions)} セッション分${tally.premiumOnly > 0 ? `。premium request だけの ${int(tally.premiumOnly)} セッションは金額にしていません` : ''}`);
    // 記録が一部だけなら、注意の印と言葉(額の欄と、信じてよいかの AIU の行)
    const partial = tally.withAiu < tally.sessions;
    expect(await page.getByTestId('effect-cost-partial').count()).toBe(partial ? 1 : 0);
    if (partial) {
      expect(await page.getByTestId('effect-cost-partial').innerText()).toContain('記録が一部だけなので、実際より少なく出ます');
      expect(await page.getByTestId('trust-aiu-partial').locator('svg').count()).toBe(1);
    }
    expect(await page.getByTestId('effect-cost-per-hour-usd').innerText()).toBe('—');
    const cover = page.getByTestId('trust-cover');
    expect(await cover.innerText()).toContain('未判定');
    // 注意は印と言葉と warn の色(色だけにしない)
    const mark = cover.locator('.warn-mark');
    expect(await mark.locator('svg').count()).toBe(1);
    expect(await mark.innerText()).toContain('推定人手工数を使う値');
    await firstViewport();
  });
});
