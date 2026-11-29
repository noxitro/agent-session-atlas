// 概況の 4 つの問い(効いているか・どこで効くか・何が効くか・信じてよいか)の出方(Playwright の Chromium。生成した atlas.html を file:// で開く)。
//  a. タスクの記録があり、比べられる完了タスクが下限以上: 主役はタスク単位(比・3 つの時間・件数・絞り込みに従わない文)。費用はタスクの等分で、絞り込みで変わらない
//  b. タスクの記録が無い・判定あり・依頼ごとの判定あり・wiki を数えた: 主役はセッション単位と案内の 1 文。工程ごとの表と普段の工程の表、wiki の答え、群の表と軸・工程の切り替え、「比べる」へ条件つきで移る
//  c. 依頼ごとの判定が無い: 普段の工程の表と採用率の列を出さず、信じてよいかに「未判定」
//  d. wiki を数えていない: wiki の答えの代わりに理由の文、wiki の軸は理由の文
//  e. 未判定: 主役は「未判定」、費用は母集団が無いので「記録なし」、信じてよいかに注意の印
//  f. 1440×900 の最初の 1 画面に「効いているか」の枠の全部と「どこで効くか」の見出しと表の頭が入る(タスクあり・なし)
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
import { ratioText } from '../packages/report/src/lib/effort-ratio.ts';
import { int } from '../packages/report/src/lib/format.ts';
import { comparableShare } from '../packages/report/src/lib/task-effect.ts';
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
  /** 最初の 1 画面(1440×900)に、主役の枠の全部と「どこで効くか」の見出しと表の頭が入る */
  async function firstViewport(): Promise<void> {
    await page.evaluate('window.scrollTo(0, 0)');
    for (const sel of ['#effect .card', '#where-h', '[data-testid="where-table"] thead']) {
      const box = (await page.locator(sel).boundingBox())!;
      expect(box, sel).not.toBeNull();
      expect(box.y + box.height, sel).toBeLessThanOrEqual(900);
    }
  }

  it('a. タスク単位: 比べられる完了タスクが下限以上なら、主役はタスクの比と 3 つの時間。費用はタスクの等分で、絞り込みに従わない', async () => {
    const d = data.tasks!;
    const t = d.tasks!;
    expect(t.summary.included).toBeGreaterThanOrEqual(t.summary.ratioMin);
    expect(t.summary.ratio).not.toBeNull();
    await open(html.tasks);
    expect(await effect().getAttribute('data-mode')).toBe('tasks');
    expect(await page.getByTestId('effect-ratio').innerText()).toBe(ratioText(t.summary.ratio));
    expect(await effect().locator('a.hero-k').innerText()).toBe('AI を使わなかった場合 ÷ AI を使った場合');
    // 幅を持たないので幅は出さず、限定の文と「絞り込みに従わない」を見える所に
    expect(await page.getByTestId('effect-ratio-range').count()).toBe(0);
    expect(await page.getByTestId('effect-ratio-note').innerText()).toContain('並行したタスクにはそれぞれ同じ時間が入ります');
    expect(await page.getByTestId('effect-tasks-fixed').innerText()).toBe('タスクの値は集計したときのもので、上の絞り込みに従いません。');
    expect(await page.getByTestId('effect-ratio-scope').innerText()).toBe(`比べられる完了タスク ${int(t.summary.included)} 件の合計どうしの比です(紐づいたタスク ${int(t.summary.tasks)} 件のうち)。`);
    // 3 本の棒(記録・推定・記録)。推定には「推定」の札と「幅の記録なし」
    const bars = page.getByTestId('effect-bars');
    for (const c of ['.bar.task', '.bar.est', '.bar.rec']) expect(await bars.locator(c).count(), c).toBe(1);
    expect(await page.getByTestId('cover-tasks-human-range').innerText()).toBe('幅の記録なし');
    expect(await page.getByTestId('cover-tasks-included').innerText()).toBe(await page.getByTestId('tasks-included').innerText());
    expect(await page.getByTestId('effect-task-hint').count()).toBe(0);
    // タスクの節の比も同じ書き方
    expect(await page.getByTestId('tasks-ratio').innerText()).toBe(ratioText(t.summary.ratio));
    // 費用: 比べられる完了タスクに紐づいたセッションを、工数を数えるタスクの数で等分して足す(s08 は Q-5 と Q-6 に数えるので半分)
    const share = comparableShare(t);
    expect(share({ id: sid(8) })).toBe(0.5);
    const tally = costTally(d.sessions, share);
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe(tally.usd == null ? '記録なし' : usdText(tally.usd));
    expect(await page.getByTestId('effect-cost-scope').innerText()).toContain(`AIU の記録あり ${int(tally.withAiu)} / ${int(tally.sessions)} セッション`);
    expect(await page.getByTestId('effect-cost-note').innerText()).toContain('請求額ではありません');
    // 品質は別の欄(判定が無ければその旨)。残存は照合したレポートだけ、良し悪しではないと書く
    expect(await page.getByTestId('effect-quality-verdicts').innerText()).toContain('依頼ごとの判定がありません');
    if (d.retention) expect(await page.getByTestId('effect-quality-retention').innerText()).toContain('良し悪しではありません');
    // 信じてよいか: タスクの紐づけの行(出所の数)
    expect(await page.getByTestId('trust-tasks').innerText()).toContain('手動 6');
    await firstViewport();
    // 絞り込んでもタスクの値と費用は変わらない
    const before = await page.getByTestId('effect-cost-usd').innerText();
    await page.goto(fileUrl(html.tasks) + `#project=${encodeURIComponent(d.sessions.find((s) => s.id === sid(2))!.project)}`);
    await expect.poll(() => page.getByTestId('shown-count').innerText()).not.toBe(int(d.sessions.filter((s) => !s.empty).length));
    expect(await page.getByTestId('effect-ratio').innerText()).toBe(ratioText(t.summary.ratio));
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe(before);
  });

  it('b. セッション単位(タスクなし・判定あり): 案内の 1 文、工程ごとの表、普段の工程の表、wiki の答え、群の表の切り替え、「比べる」へ条件つきで', async () => {
    await open(html.main);
    expect(await effect().getAttribute('data-mode')).toBe('sessions');
    expect(await page.getByTestId('effect-task-hint').innerText()).toContain('管理ツールのタスクの XML を設定すると、タスクごとの効果が出ます');
    expect(await page.getByTestId('effect-task-hint').locator('a').getAttribute('href')).toBe('glossary.html#task-tool');
    expect(await page.getByTestId('effect-quality-verdicts').count()).toBe(0);
    // 目次: 概況の先頭は 4 つの問い
    expect((await page.locator('.toc-group[aria-label="概況"] ol a').allInnerTexts()).slice(0, 5)).toEqual(['効いているか', 'どこで効くか', '何が効くか', '信じてよいか', '規模と推移']);
    // どこで効くか: 工程の行、合計の依頼の数、詳しい表へのリンク
    const where = page.getByTestId('where-table');
    expect(await where.locator('tbody tr').count()).toBeGreaterThan(0);
    expect(await where.locator('thead th').allInnerTexts()).toEqual(['工程', '依頼', '実働(全体に占める割合)', 'AI の費用(目安)', '詰まりのあった依頼', '次の依頼で直し・差し戻し']);
    expect(await page.getByTestId('where-usual-table').locator('tbody tr').count()).toBeGreaterThan(0);
    expect(await page.getByTestId('where-more').getAttribute('href')).toBe('#phases');
    // 何が効くか: wiki の答え(記録と LLM の見立てが別の欄)と、相関の 1 文(畳まない)
    expect(await page.getByTestId('what-wiki-record').innerText()).toContain('手戻りのないセッションの割合');
    expect(await page.getByTestId('what-wiki-llm').innerText()).toContain('LLM の見立て');
    expect(await page.getByTestId('what-caution').innerText()).toContain('差は相関で、条件(期間・作業の中身・人)の違いが原因とは限りません');
    const table = page.getByTestId('what-table');
    expect(await table.locator('thead th').allInnerTexts()).toContain('採用率(LLM)');
    // 軸を切り替える(どの軸も表か理由の文)
    for (const a of ['wiki', 'skill', 'agent', 'mcp', 'model']) {
      await page.getByTestId(`what-axis-${a}`).click();
      expect(await page.getByTestId(`what-axis-${a}`).getAttribute('aria-pressed')).toBe('true');
      expect((await table.count()) + (await page.getByTestId('what-empty').count()), a).toBe(1);
    }
    // 工程で絞ると、主な工程がその工程のセッションだけで数える
    const opt = page.getByTestId('what-phase').locator('option').nth(1);
    const value = (await opt.getAttribute('value'))!;
    const label = await opt.innerText();
    await page.getByTestId('what-phase').selectOption(value);
    const n = Number(/(\d+)\)$/.exec(label)![1]);
    expect(await page.getByTestId('what-scope').innerText()).toContain(`${int(n)} セッション(主な工程が`);
    await page.getByTestId('what-phase').selectOption('');
    // 群の「比べる」: 推論強度どうしで、その群のモデルと強度を A にして開く
    const cmp = table.locator('tbody tr').filter({ has: page.getByTestId('what-compare') }).first();
    const group = (await cmp.locator('th').innerText()).split('\n')[0];
    await cmp.getByTestId('what-compare').click();
    await expect.poll(() => page.locator('#compare .seg button[aria-pressed="true"]').innerText()).toBe('推論強度');
    const [model, eff] = group.split(' · ');
    expect(await page.getByTestId('compare-effort-model').locator('option:checked').innerText()).toContain(model);
    expect(await page.getByTestId('compare-effort-a').inputValue()).toBe(eff);
    // 信じてよいか
    expect(await page.getByTestId('trust-verdicts').innerText()).toContain('判定した依頼');
    expect(await page.getByTestId('trust-cover').innerText()).toContain('判定済み');
    expect(await page.getByTestId('trust-missing').locator('a').getAttribute('href')).toBe('#missing-legend');
    expect(await page.locator('#missing-legend').count()).toBe(1);
    expect(await page.getByTestId('trust-tasks').count()).toBe(0);
    await page.evaluate('window.scrollTo(0, 0)');
    await firstViewport();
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

  it('e. 未判定: 主役は「未判定」、費用の母集団が無いので「記録なし」、信じてよいかは未判定と注意の印', async () => {
    await open(html.unjudged);
    expect(await page.getByTestId('effect-ratio').innerText()).toBe('未判定');
    expect(await page.getByTestId('effect-cost-usd').innerText()).toBe('記録なし');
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
