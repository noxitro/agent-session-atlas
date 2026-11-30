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
import { COST_PARTIAL_SHORT, costScopeShortText, costTally, usdText } from '../packages/report/src/lib/cost.ts';
import { SHORT_ACTIVE_CELL, SHORT_ACTIVE_TEXT, hoursRangeText, hoursText, ratioRangeText, ratioText, shortActive, shortRatio } from '../packages/report/src/lib/effort-ratio.ts';
import { aggregate } from '../packages/report/src/lib/aggregate.ts';
import { int, percent } from '../packages/report/src/lib/format.ts';
import { mainPhaseOf } from '../packages/report/src/lib/main-phase.ts';
import { COMPARE_MIN_SESSIONS } from '../packages/report/src/lib/compare.ts';
import { diffVerdictText, settingTable, wikiAnswer } from '../packages/report/src/lib/setting-groups.ts';
import { EFFECT_ESTIMATE_NOTE, comparableShare, effectTimesScopeText, taskEffectState } from '../packages/report/src/lib/task-effect.ts';
import { WIKI_NOT_COUNTED, wikiStateBrief } from '../packages/report/src/lib/wiki.ts';
import type { ReportData } from '../packages/report/src/lib/types.ts';
import { effectTextLines } from './effect-lines.ts';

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
    // 判定の束(工数と依頼ごと)から、依頼ごとの項目だけを返した形(工数は上で取り込んだもののまま)
    atlas(['bundle', '--unjudged', '--out', out, '--notes-dir', join(WORK, 'notes')]);
    const m = JSON.parse(await readFile(join(out, 'bundle', 'manifest.json'), 'utf8')) as { phases: string[]; packets: { sessionId: string; turns: number[] }[] };
    const outcomes = ['as_is', 'fix_content', 'as_is', 'rejected', 'as_is'] as const;
    const items = m.packets.flatMap((c) => c.turns.map((turn, i) => ({ sessionId: c.sessionId, turn, kind: 'task', outcome: outcomes[(turn + i) % outcomes.length], mismatch: outcomes[(turn + i) % outcomes.length] === 'as_is' ? null : 'requirement', phase: m.phases[turn % 2], confidence: 0.6, note: '検査用の架空の判定' })));
    await writeFile(join(WORK, 'turn-judgments.json'), JSON.stringify({ schemaVersion: 1, judge: { model: null }, items }));
    atlas(['judge', 'import', join(WORK, 'turn-judgments.json'), '--out', out, '--notes-dir', join(WORK, 'notes')]);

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
    // 枠の中に残す 3 点のうち 2 つ: 推定であること(札と共通の 1 行)と、何件の合計か(2 つの時間の下に 1 回だけ。値ごとに繰り返さない)
    const timesOf = page.getByTestId('effect-times-of');
    expect(await timesOf.innerText()).toBe(`${effectTimesScopeText({ base: 'tasks', n: st.base }, { shown: 0, included: st.included })}(絞り込みに従いません)。${EFFECT_ESTIMATE_NOTE}。`);
    expect(await page.getByTestId('effect-tasks-fixed').innerText()).toBe('(絞り込みに従いません)');
    for (const id of ['effect-human-of', 'effect-ai-of', 'effect-ratio-note', 'effect-ratio-scope', 'effect-task-count']) expect(await page.getByTestId(id).count(), id).toBe(0);
    // 限定の文の詳しい版と比の読み方は「読み方」に(畳んだ中)
    const explain = page.getByTestId('effect-explain');
    expect(await explain.textContent()).toContain('人が付き添った時間や確認の手間は AI の実働に含まれないため、削減量そのものではなく目安です');
    expect(await explain.textContent()).toContain('1 を超えるほど、人手より短い時間で済んだと推定されます');
    // この fixture は AI の実働が分で書く長さ: 比の行の横に注意の印と言葉(比は消さない)
    expect(shortActive(st.activeMs / 3_600_000)).toBe(true);
    expect(await page.getByTestId('effect-ratio-short').innerText()).toContain(SHORT_ACTIVE_TEXT);
    expect(await page.getByTestId('effect-ratio-short').locator('svg').count()).toBe(1);
    expect(await page.getByTestId('effect-ratio-line').getByTestId('effect-ratio-short').count()).toBe(1);
    // 比の読み方の文(1 を超えるほど…)は枠に出さない(「読み方」だけ)
    expect(await page.getByTestId('effect-ratio-hint').count()).toBe(0);
    expect(await effect().locator('.card').innerText()).not.toContain('1 を超えるほど');
    // タスクの所要は主役の組にも比にも入れない
    expect(await effect().locator('.times').innerText()).not.toContain(hoursText(t.summary.workMs / 3_600_000));
    // 比べたタスクの数(K と N)・紐づいたタスク・値が絞り込みに従わないことは「信じてよいか」のタスクの母集団の行に
    expect(await page.getByTestId('trust-tasks').innerText()).toContain('値は集計したときのもので、絞り込みに従いません');
    if (st.base < st.included) expect(await page.getByTestId('trust-tasks').innerText()).toContain(`比に入れたのは、実働の記録がある ${int(st.base)} 件`);
    // 主役の枠の中では「AI を使った場合の工数」と言わない(タスクの節の言葉と比はそのまま)
    expect(await effect().innerText()).not.toContain('AI を使った場合の工数');
    expect(await effect().innerText()).not.toContain('品質');
    // 2 つの時間の下の細い棒(推定・記録)。タスクの所要は棒にせず、比に入れない参考の行
    for (const c of ['.bar.est', '.bar.rec']) expect(await effect().locator(`.times ${c}`).count(), c).toBe(1);
    expect(await effect().locator('.bar.task').count()).toBe(0);
    // 参考のタスクの所要は枠から「読み方」へ(値と、工数ではないこと)。タスクの節にも同じ値
    expect(await effect().locator('.card [data-testid="effect-task-work"]').count()).toBe(0);
    expect(await explain.getByTestId('effect-task-work').textContent()).toContain('タスクの所要(最初のセッションの開始から完了を確認した時刻までの、稼働時間帯に入る時間)');
    expect(await explain.getByTestId('effect-task-work').textContent()).toContain('工数ではないので、比にも 2 つの時間にも入れていません');
    expect(await page.getByTestId('cover-tasks-work').textContent()).toBe(hoursText(t.summary.workMs / 3_600_000));
    expect(await page.getByTestId('trust-tasks-included').innerText()).toBe(await page.getByTestId('tasks-included').textContent());
    expect(await page.getByTestId('effect-task-hint').count()).toBe(0);
    // 所要で割った比はもう出さない。主役の枠からタスクのタブの表へ辿れる
    expect(await page.getByTestId('tasks-ratio').count()).toBe(0);
    expect(await effect().getByTestId('effect-tasks-link').getAttribute('href')).toBe('#tasks');
    // 推定人手 1 時間あたりの費用は、右の列の費用の欄の隣(同じ欄の並び)
    expect(await effect().locator('.right [data-testid="effect-facts"] > [data-testid="effect-cost"] + [data-testid="effect-cost-per-hour"]').count()).toBe(1);
    expect(await effect().locator('.hero [data-testid="effect-cost-per-hour"]').count()).toBe(0);
    // 費用: 比べられる完了タスクに紐づいたセッションを、工数を数えるタスクの数で等分して足す(s08 は Q-5 と Q-6 に数えるので半分)
    const share = comparableShare(t);
    expect(share({ id: sid(8) })).toBe(0.5);
    const tally = costTally(d.sessions, share);
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe(tally.usd == null ? '記録なし' : usdText(tally.usd));
    expect(await page.getByTestId('effect-cost-scope').innerText()).toBe(costScopeShortText(tally, int));
    // 母集団(比べられる完了タスクの分・等分)は本文に繰り返さず、「読み方」に 1 回だけ
    expect(await page.getByTestId('effect-explain').textContent()).toContain('比べられる完了タスクに紐づいたセッション(タスクの数で等分)');
    // 枠の中に残す 3 点の 3 つ目: 記録が一部だけなら、費用が少なく出ること(印と言葉)
    expect(await page.getByTestId('effect-cost-partial').count()).toBe(tally.withAiu < tally.sessions ? 1 : 0);
    // 見える言葉は短い注意(読み上げには「注意:」を前に付ける)
    if (tally.withAiu < tally.sessions) expect((await page.getByTestId('effect-cost-partial').innerText()).replace(/\s+/g, ' ')).toBe(`注意: ${COST_PARTIAL_SHORT}`);
    // 換算の前提(請求額ではない)と premium request だけのセッションは「信じてよいか」に
    expect(await page.getByTestId('effect-cost-note').count()).toBe(0);
    expect(await page.getByTestId('trust-cost').innerText()).toContain('請求額ではありません');
    if (tally.premiumOnly > 0) expect(await page.getByTestId('trust-aiu-premium').innerText()).toBe(`premium request だけの ${int(tally.premiumOnly)} セッションは金額にしていません`);
    // 1 時間あたりの費用は件数(か出さない理由)の短い 1 行。母集団の全文は「信じてよいか」の AIU の行
    expect(await page.getByTestId('effect-cost-per-hour-scope').innerText()).toMatch(/^推定と AIU の両方/);
    expect(await page.getByTestId('trust-per-hour').innerText()).toContain('推定人手 1 時間あたりの費用は、比の母集団(実働の記録がある比べられる完了タスク');
    // 成果の扱い(LLM の判定)と AI の変更の残存(VCS の記録)は別々の名前の欄(1 つの点数にしない旨は「読み方」)
    expect(await page.getByTestId('effect-quality-verdicts').innerText()).toContain('成果の扱い(LLM の判定)');
    expect(await page.getByTestId('effect-quality-verdicts').innerText()).toContain('依頼ごとの判定がありません');
    expect(await explain.getByTestId('effect-quality-note').textContent()).toContain('1 つの点数にしません');
    if (d.retention) {
      expect(await page.getByTestId('effect-quality-retention').innerText()).toContain('AI の変更の残存(VCS の記録');
      expect(await page.getByTestId('effect-quality-retention').innerText()).toContain('良し悪しではありません');
    }
    // 枠の中の文は短い行だけ(見出し・数字の近くの 3 点・費用・成果の扱いと残存・リンク)。前の版の 30 行ほどから減らした
    expect(await effectTextLines(page)).toBeLessThanOrEqual(16);
    expect(await effect().locator('.card .hero-src, .card .cover, .card .chips, .card .ref-line').count()).toBe(0);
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
    // 2 つの時間の下の共通の 1 行: 何件の合計か(表示中の何 % か)と推定であること
    expect(await page.getByTestId('effect-times-of').innerText()).toBe(`推定のある ${int(o.ratioBase.sessions)} セッション(表示中の ${percent(o.ratioBase.sessions, o.sessions)})の合計。${EFFECT_ESTIMATE_NOTE}。`);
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
    // タスクの XML の設定の案内は、見出しの下の 1 文から「読み方」へ(設定の仕方へのリンクも)
    expect(await page.getByTestId('effect-task-hint').count()).toBe(0);
    const toolHint = page.getByTestId('effect-explain').getByTestId('effect-task-tool-hint');
    expect(await toolHint.textContent()).toBe('管理ツールのタスクの XML を設定すると、タスクごとの効果が出ます(設定の仕方)。');
    expect(await toolHint.locator('a').getAttribute('href')).toBe('glossary.html#task-tool');
    expect(await page.getByTestId('effect-quality-verdicts').count()).toBe(0);
    // 目次: 概況の先頭は 4 つの問い
    expect((await page.locator('.toc-secs[aria-label="概況の節"] a').allInnerTexts()).slice(0, 5)).toEqual(['効いているか', 'どこで効くか', '何が効くか', '信じてよいか', '規模と推移']);
    // どこで効くか: 判定があれば、普段の工程ごとの採用(効果の信号)が先、ツールから決める工程の表が「どこで動き、どこで詰まるか」の小見出しで後
    const where = page.getByTestId('where-table');
    expect(await where.locator('tbody tr').count()).toBeGreaterThan(0);
    // 判定があれば、規則の工程ごとの採用率(LLM の判定)の列を後ろに足し、普段の工程とは別の分け方であることを表の下に書く
    expect(await where.locator('thead th').allInnerTexts()).toEqual(['工程', '依頼', '実働(全体に占める割合)', 'AI の費用(目安)', '詰まりのあった依頼', '次の依頼で直し・差し戻し', '採用率(LLM の判定)']);
    expect(await where.getByTestId('where-rule-adopt').count()).toBe(await where.locator('tbody tr').count());
    expect(await where.getByTestId('where-rule-adopt-total').innerText()).toMatch(/\d+ \/ \d+/);
    const ruleNote = await page.getByTestId('where-rule-note').innerText();
    expect(ruleNote).toContain('この表の工程(使ったツールから決めたもの)');
    expect(ruleNote).toContain('「普段の工程」(LLM が当てはめたもの)とは別の分け方');
    const usualTable = page.getByTestId('where-usual-table');
    expect(await usualTable.locator('tbody tr').count()).toBeGreaterThan(0);
    expect(await page.evaluate(`!!(document.querySelector('[data-testid="where-usual-table"]').compareDocumentPosition(document.querySelector('[data-testid="where-table"]')) & Node.DOCUMENT_POSITION_FOLLOWING)`)).toBe(true);
    expect(await page.locator('#where-flow-h').innerText()).toBe('どこで動き、どこで詰まるか');
    // 依頼に割り振れた費用がセッション全体より少なく出ることは、表の下の短い 1 文。金額と件数の内訳・理由は「読み方」
    const costNote = await page.getByTestId('where-cost-note').innerText();
    expect(costNote).toMatch(/^費用の合計は依頼に割り振れた分だけで、表示中のセッション全体\(\$[\d,.]+\)より少なく出ます。$/);
    const costDetail = await page.getByTestId('where-explain').getByTestId('where-cost-detail').textContent();
    expect(costDetail).toContain('表示中のセッション全体の費用は');
    expect(costDetail).toContain('セッション全体より少なく出ます');
    // 本文の表のセルの下は、分母と短い理由だけ(「判定できた作業 n」のような長い行は出さない)
    expect(await page.getByTestId('where-usual-table').innerText()).not.toContain('判定できた作業');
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
    // 差が相関であることは表の上に短く畳まずに。理由の続きは「読み方」
    const caution = await page.getByTestId('what-caution').innerText();
    expect(caution).toContain('差は相関で、原因とは限りません');
    const cautionDetail = await page.getByTestId('what-explain').getByTestId('what-caution-detail').textContent();
    expect(cautionDetail).toContain('差は相関で、条件(期間・作業の中身・人)の違いが原因とは限りません');
    expect(cautionDetail).toContain('群が多いと、偶然の差も出ます。セッションの大きさ(実働)の違いもそのまま差に出ます');
    // 群の表のセルの下には「記録 n」「premium だけ」「判定できた作業 n」を出さない(平均の母集団はセルの説明に)
    const whatText = await page.getByTestId('what-table').innerText();
    for (const t of ['記録 ', 'premium だけ', '判定できた作業']) expect(whatText, t).not.toContain(t);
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
    // 信じてよいか: 先頭の行は推定が覆う範囲(帯つき)。続けて 2 つの時間と比の母集団(枠から移したもの)
    expect(await page.getByTestId('trust-verdicts').innerText()).toContain('判定した依頼');
    expect(await page.getByTestId('trust-table').locator('tbody tr').first().getAttribute('data-testid')).toBe('trust-cover');
    expect(await page.getByTestId('trust-cover').innerText()).toContain('判定済み');
    expect(await page.getByTestId('trust-cover').locator('.band .band-fill').count()).toBe(1);
    expect(await page.getByTestId('trust-ratio-scope').innerText()).toMatch(/^表示中 [\d,]+ セッションのうち、/);
    expect(await page.getByTestId('trust-origin').locator('td').innerText()).toMatch(/^(判定: .+ \d+ 件|最後の判定: )/);
    expect(await effect().locator('.card').innerText()).not.toMatch(/判定: |最後の判定: /);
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
    // 数えていない理由の全文は集計明細に 1 回だけ。何が効くかは短い 1 文
    expect(await page.getByTestId('what-wiki-off').innerText()).toBe(wikiStateBrief('not-counted'));
    expect(await page.getByTestId('detail-wiki-off').innerText()).toBe(WIKI_NOT_COUNTED);
    await page.getByTestId('what-axis-wiki').click();
    expect(await page.getByTestId('what-empty').innerText()).toBe(wikiStateBrief('not-counted'));
    expect(await page.getByTestId('what-table').count()).toBe(0);
  });

  it('e. 未判定: 主役は「未判定」、費用の主の額は表示中のセッション全体の AIU(未判定でも出る)、1 時間あたりは「—」、信じてよいかは未判定と注意の印', async () => {
    await open(html.unjudged);
    expect(await page.getByTestId('effect-human').innerText()).toBe('未判定');
    expect(await page.getByTestId('effect-ratio-line').count()).toBe(0);
    // 2 つの時間の下の共通の 1 行は、AI の側について表示中の全セッションの合計(規模と推移の実働時間と同じ)。推定は無いので推定の文は付けない
    const vis = data.unjudged!.sessions.filter((s) => !s.empty);
    const ou = aggregate(vis).overall;
    expect(await page.getByTestId('effect-times-of').innerText()).toBe(`${effectTimesScopeText({ base: 'shown', n: ou.sessionsWithActive }, { shown: ou.sessions })}。`);
    expect(await page.getByTestId('effect-times-of').innerText()).toMatch(/^AI が動いた時間は、表示中の全 [\d,]+ セッションの合計/);
    expect(await page.getByTestId('effect-human-of').count()).toBe(0);
    expect(await page.getByTestId('judgments-ratio-short').count()).toBe(0);
    const tally = costTally(vis);
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe(tally.usd == null ? '記録なし' : usdText(tally.usd));
    expect(await page.getByTestId('effect-cost-scope').innerText()).toBe(costScopeShortText(tally, int));
    // premium request だけのセッションは「信じてよいか」の AIU の行に
    expect(await page.getByTestId('trust-aiu-premium').count()).toBe(tally.premiumOnly > 0 ? 1 : 0);
    // 記録が一部だけなら、注意の印と言葉(額の欄と、信じてよいかの AIU の行)
    const partial = tally.withAiu < tally.sessions;
    expect(await page.getByTestId('effect-cost-partial').count()).toBe(partial ? 1 : 0);
    if (partial) {
      expect((await page.getByTestId('effect-cost-partial').innerText()).replace(/\s+/g, ' ')).toBe(`注意: ${COST_PARTIAL_SHORT}`);
      expect(await page.getByTestId('effect-cost-partial').locator('svg').count()).toBe(1);
      expect(await page.getByTestId('trust-aiu-partial').locator('svg').count()).toBe(1);
    }
    // 未判定の枠の中の文: 理由・共通の 1 行・費用の 2 欄の補足・リンクだけ
    expect(await effectTextLines(page)).toBeLessThanOrEqual(10);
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
