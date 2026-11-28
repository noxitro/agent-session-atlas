// 概況タブの最初の節(Playwright の Chromium。生成した atlas.html を file:// で開く)。
//  a. 未判定: 主役の枠は「未判定」と判定の案内、AI の実働の合計だけ(対比の棒は描かない)。指標の 4 枚の値と月ごとの棒
//  b. 判定済みが下限未満: 比は「—」と件数・下限の 1 文。AI 投入量 vs 推定人手工数の比も同じく「—」(同じページで食い違わない)
//  c. 判定済みが下限以上: 比を主役の数字に出し、AI 投入量 vs 推定人手工数の欄と同じ値。対比の棒の読み上げに 2 つの値と比
//  d. プロジェクト上位の名前でそのプロジェクトに絞り込み、もう一度押すと解除。判定済みの無いプロジェクトでは主役の枠がその旨を出す
//  e. 「読み方」は閉じていて、押すと開く。1440×900 の最初の 1 画面に主役の枠と指標の 4 枚が収まる
import { spawnSync } from 'node:child_process';
import { copyFile, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { shotOnFailure } from './failure-shot.ts';
import { buildFixtureHome, FIXTURES, ROOT, cliCommand } from '../e2e/fixture-home.ts';
import { extractEmbedded } from '../packages/report/src/lib/embed.ts';
import { isLowConfidence } from '../packages/report/src/lib/aggregate.ts';
import { EFFORT_RATIO_MIN_SESSIONS, ratioText } from '../packages/report/src/lib/effort-ratio.ts';
import { int } from '../packages/report/src/lib/format.ts';
import type { ReportData, SessionSummary } from '../packages/report/src/lib/types.ts';

const WORK = join(ROOT, 'out', 'ui-overview');

function atlas(args: string[]): void {
  const r = spawnSync(...cliCommand(args), { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
  expect(r.status, r.stdout + r.stderr).toBe(0);
}

const fileUrl = (p: string): string => `file:///${p.replace(/\\/g, '/')}`;

describe('概況の最初の節', () => {
  const out = join(WORK, 'out');
  const notes = join(WORK, 'notes');
  let close: () => Promise<void>;
  let browser: Browser;
  let page: Page;
  const problems: string[] = [];
  /** 判定の段階ごとの atlas.html(同じフォルダに置き、詳細ページへのリンクを保つ) */
  const html = { unjudged: join(out, 'atlas-unjudged.html'), few: join(out, 'atlas-few.html'), ratio: join(out, 'atlas.html') };
  const data: Partial<Record<keyof typeof html, ReportData>> = {};

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true });
    let home: string;
    ({ home, close } = await buildFixtureHome(join(WORK, 'home')));
    atlas(['all', '--home', home, '--out', out, '--notes-dir', notes]);
    await copyFile(join(out, 'atlas.html'), html.unjudged);
    // 手書きの判定(fixture。合計に入るのは下限より少ない)
    atlas(['judge', 'import', join(FIXTURES, 'judgments-sample.json'), '--out', out]);
    await copyFile(join(out, 'atlas.html'), html.few);
    // 下限を超える数の判定(架空の値。手書きの判定の形を借りて、空でないセッションに付ける)
    const few = extractEmbedded<ReportData>(await readFile(html.few, 'utf8'));
    const sample = JSON.parse(await readFile(join(FIXTURES, 'judgments-sample.json'), 'utf8')) as { items: Record<string, unknown>[] };
    const ids = few.sessions.filter((s) => !s.empty).map((s) => s.id);
    expect(ids.length).toBeGreaterThan(EFFORT_RATIO_MIN_SESSIONS);
    const items = ids.map((id, i) => ({ ...sample.items[0], sessionId: id, humanEffort: { hours: 2 + i, low: 1 + i, high: 4 + i, confidence: 0.6, rationale: '検査用の架空の値' } }));
    const file = join(WORK, 'judgments-many.json');
    await writeFile(file, JSON.stringify({ ...sample, items }));
    atlas(['judge', 'import', file, '--out', out]);
    for (const k of Object.keys(html) as (keyof typeof html)[]) data[k] = extractEmbedded<ReportData>(await readFile(html[k], 'utf8'));
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(`console: ${m.text()}`);
    });
  });
  afterAll(async () => {
    await browser?.close();
    await close?.();
  });
  beforeEach((ctx) => shotOnFailure(ctx, () => page));
  afterEach(() => {
    expect(problems.splice(0)).toEqual([]);
  });

  const effect = () => page.getByTestId('effect');
  const shown = async (): Promise<number> => Number((await page.getByTestId('shown-count').innerText()).replace(/,/g, ''));
  /** 既定の絞り込み(空のセッションを除く)で数えるセッション */
  const visible = (d: ReportData): SessionSummary[] => d.sessions.filter((s) => !s.empty);
  /** 合計に入る判定(確信度の低い推定を除く)のあるセッション */
  const counted = (xs: SessionSummary[]): SessionSummary[] => xs.filter((s) => s.judgment?.hours != null && !isLowConfidence(s.judgment));

  it('a. 未判定: 「未判定」と判定の案内、AI の実働の合計だけを出し、対比の棒は描かない。指標の 4 枚と月ごとの棒', async () => {
    await page.goto(fileUrl(html.unjudged));
    await effect().waitFor({ state: 'visible' });
    expect(await effect().getAttribute('data-state')).toBe('unjudged');
    expect(await page.getByTestId('effect-ratio').innerText()).toBe('未判定');
    expect(await page.getByTestId('effect-unjudged').innerText()).toContain('atlas.bat で開いた画面の「判定する…」から実行できます');
    expect(await page.getByTestId('effect-bars').count()).toBe(0);
    // 対比の棒が無いので、規模と推移の「実働時間」と同じ値と書き方
    expect(await page.getByTestId('effect-ai-total').innerText()).toBe(await page.getByTestId('metric-active').locator('.v').innerText());
    // 判定の節は出さない(目次にも無い)
    expect(await page.locator('#judgments').count()).toBe(0);
    // 指標の 4 枚: セッションの数は表示中の件数、依頼の回数、AIU の記録の件数
    const xs = visible(data.unjudged!);
    expect(await page.locator('#overview .metric').count()).toBe(4);
    expect(await page.getByTestId('metric-sessions').locator('.v').innerText()).toBe(int(xs.length));
    expect(await page.getByTestId('metric-sessions').locator('.n').innerText()).toBe(`依頼 ${int(xs.reduce((a, s) => a + s.turns, 0))} 回`);
    const aiu = xs.filter((s) => s.tokens.nanoAiu != null).length;
    expect(await page.getByTestId('metric-aiu').locator('.n').innerText()).toContain(`記録あり ${int(aiu)} / ${int(xs.length)} セッション`);
    expect(await page.getByTestId('metric-friction').locator('a[href="#exec"]').count()).toBe(1);
    // 月ごとの棒: 月が 2 つ以上あれば、まとまりに role=img と月の範囲・最大の読み上げ、棒ごとに title
    const months = [...new Set(xs.map((s) => (s.createdAt ?? s.updatedAt ?? '').slice(0, 7)).filter(Boolean))].sort();
    expect(months.length).toBeGreaterThanOrEqual(2);
    const plot = page.getByTestId('metric-sessions').locator('[role="img"]');
    expect(await plot.getAttribute('aria-label')).toMatch(new RegExp(`^月別のセッション数。${months[0]} から ${months[months.length - 1]}、最大は \\d{4}-\\d{2} の \\d+`));
    expect(await plot.locator('[title]').first().getAttribute('title')).toMatch(/^\d{4}-\d{2}: \d+$/);
  });

  it('b. 判定済みが下限未満: 比は「—」と件数・下限。AI 投入量 vs 推定人手工数の比も「—」', async () => {
    const n = counted(visible(data.few!)).length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(EFFORT_RATIO_MIN_SESSIONS);
    await page.goto(fileUrl(html.few));
    await effect().waitFor({ state: 'visible' });
    expect(await effect().getAttribute('data-state')).toBe('few');
    expect(await page.getByTestId('effect-ratio').innerText()).toBe('—');
    expect(await page.getByTestId('effect-ratio-why').innerText()).toBe(`判定済みが ${n} 件のため、比は出していません(下限 ${EFFORT_RATIO_MIN_SESSIONS} 件)。`);
    // 推定は棒で出す(人手の推定と幅、AI の実働)。比は出していないことを読み上げにも入れる
    const bars = page.getByTestId('effect-bars');
    expect(await bars.getAttribute('role')).toBe('img');
    expect(await bars.getAttribute('aria-label')).toContain('比は出していません');
    expect(await page.getByTestId('judgments-ratio').innerText()).toBe('—');
    // 推定が覆う範囲: 判定済み(確信度の低いものも含む)/ 表示中
    const judged = visible(data.few!).filter((s) => s.judgment?.hours != null).length;
    expect(await page.getByTestId('effect-cover').innerText()).toContain(`判定済み ${judged} / ${int(visible(data.few!).length)} セッション`);
    // 確信度の低い推定の札(fixture には 1 件ある)
    expect(await effect().getByTestId('effort-uncertain').innerText()).toMatch(/^確信度の低い推定 \d+ セッション/);
  });

  it('c. 判定済みが下限以上: 比を主役の数字に出し、AI 投入量 vs 推定人手工数の欄と同じ値。行ごとの比は下限未満なら「—」と注記', async () => {
    const xs = counted(visible(data.ratio!));
    expect(xs.length).toBeGreaterThanOrEqual(EFFORT_RATIO_MIN_SESSIONS);
    const human = xs.reduce((a, s) => a + s.judgment!.hours!, 0);
    const active = xs.reduce((a, s) => a + (s.activeMs ?? 0), 0) / 3_600_000;
    const expected = ratioText(human / active);
    await page.goto(fileUrl(html.ratio));
    await effect().waitFor({ state: 'visible' });
    expect(await effect().getAttribute('data-state')).toBe('ratio');
    expect(await page.getByTestId('effect-ratio').innerText()).toBe(expected);
    expect(await page.getByTestId('judgments-ratio').innerText()).toBe(expected);
    expect(await page.getByTestId('effect-bars').getAttribute('aria-label')).toContain(`推定人手工数 ÷ AI の実働は ${expected}`);
    // 主役の数字はこの画面でいちばん大きい字
    const sizes = await page.evaluate<{ t: string; s: number }[]>(
      `[...document.querySelectorAll('#main *')].filter((e) => e.offsetParent && e.childElementCount === 0 && e.textContent.trim()).map((e) => ({ t: e.dataset.testid ?? '', s: parseFloat(getComputedStyle(e).fontSize) }))`,
    );
    const max = Math.max(...sizes.map((x) => x.s));
    expect(sizes.filter((x) => x.s === max).map((x) => x.t)).toEqual(['effect-ratio']);
    expect(max).toBeGreaterThanOrEqual(48);
    // fixture のプロジェクトはどれも 1 セッション: 行の比は下限未満なので —
    const rows = await page.locator('#judgments table.ledger tbody tr td:nth-child(6)').allInnerTexts();
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows)).toEqual(new Set(['—']));
    expect(await page.getByTestId('judgments-ratio-few').innerText()).toContain(`${EFFORT_RATIO_MIN_SESSIONS} 件に届かない行`);
  });

  it('d. プロジェクト上位の名前で絞り込み、もう一度押すと解除。判定済みの無いプロジェクトでは主役の枠がその旨を出す', async () => {
    await page.goto(fileUrl(html.ratio));
    const top = page.getByTestId('top-projects');
    await top.waitFor({ state: 'visible' });
    expect(await top.getAttribute('data-mode')).toBe('effort');
    expect(await top.locator('.legend li').allInnerTexts()).toEqual(['人手でやった場合(LLM の推定)', 'AI の実働(記録)']);
    const picks = top.getByTestId('top-project-pick');
    expect(await picks.count()).toBe(5);
    const all = await shown();
    const first = picks.first();
    const key = (await first.getAttribute('title'))!;
    await first.click();
    await expect.poll(shown).toBe(visible(data.ratio!).filter((s) => s.project === key).length);
    expect(await top.locator('.row.current').getAttribute('data-project')).toBe(key);
    expect(await top.locator('.row.current').innerText()).toContain('絞り込み中(もう一度押すと解除)');
    await top.locator('.row.current').getByTestId('top-project-pick').click();
    await expect.poll(shown).toBe(all);
    // 判定済みの無いプロジェクト(未判定の段階の atlas.html では判定の無いセッション)
    const none = visible(data.few!).find((s) => s.judgment == null)!;
    await page.goto(fileUrl(html.few) + `#project=${encodeURIComponent(none.project)}`);
    await expect.poll(() => effect().getAttribute('data-state')).toBe('none-in-filter');
    expect(await page.getByTestId('effect-none').innerText()).toContain('この絞り込みには判定済みのセッションがありません');
    // 判定の無いプロジェクトだけなので、プロジェクト上位は実働時間の順(棒 1 本)
    expect(await top.getAttribute('data-mode')).toBe('active');
    expect(await top.locator('.legend').count()).toBe(0);
  });

  it('e. 「読み方」は閉じていて、押すと開く。1440×900 の最初の 1 画面に主役の枠と指標の 4 枚が収まる', async () => {
    await page.goto(fileUrl(html.ratio));
    await effect().waitFor({ state: 'visible' });
    for (const id of ['#effect', '#overview']) {
      const card = (await page.locator(id === '#effect' ? '#effect .card' : '#overview .metrics').boundingBox())!;
      expect(card.y + card.height, id).toBeLessThanOrEqual(900);
    }
    const ex = page.getByTestId('effect-explain');
    expect(await ex.getAttribute('open')).toBeNull();
    expect(await ex.locator('.explain-body').isVisible()).toBe(false);
    // 印は見出しの行の右(見出しと同じ高さ)
    const h = (await page.locator('#effect-h').boundingBox())!;
    const s = (await ex.locator('summary').boundingBox())!;
    expect(Math.abs(s.y + s.height / 2 - (h.y + h.height / 2))).toBeLessThan(4);
    expect(s.x).toBeGreaterThan(h.x + h.width);
    await ex.locator('summary').click();
    expect(await ex.getAttribute('open')).not.toBeNull();
    expect(await ex.locator('.explain-body').innerText()).toContain('未判定のセッションは両側の比較から除いています');
    // 開いた中身は見出しの下に幅いっぱい
    const body = (await ex.locator('.explain-body').boundingBox())!;
    expect(body.y).toBeGreaterThan(h.y + h.height);
    expect(body.width).toBeGreaterThan(600);
    await ex.locator('summary').click();
    expect(await ex.getAttribute('open')).toBeNull();
    // 残存の節は、評価ではないことを畳まずに見せる(この fixture に照合があれば)
    if (await page.locator('#retention').count()) expect(await page.locator('#retention .section-head > p').innerText()).toContain('採用の意図や良し悪しではありません');
  });
});
