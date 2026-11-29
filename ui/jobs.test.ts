// 画面の操作(Playwright の Chromium)。架空の fixture で atlas all → atlas serve(port 0)を立て、実際に押して確かめる。判定するのは外部の LLM で、このツールは LLM を呼ばない
//  e. 「集計し直す」→ 帯が実行中から完了に変わり、「再読み込み」で新しい集計(埋め込みの生成日時)が出て帯は消える
//  f. 「判定する…」のダイアログ: 判定の方法はチャットと ZIP の 2 つだけで、このツールの中で判定する方法・件数・モデル・費用は出さない
//  f1. 「チャットに貼る」: 作り直しに失敗したら、ダイアログに失敗・理由・ログが出て、前に作った添付ファイルはそのまま使える。閉じたらもう出ない
//  f1b. 「チャットに貼る」: 作るのを止めたら、止めたことと、使える添付ファイルがあるかが出る。この画面で動くのを見ていない処理は出ない
//  f2. 「チャットに貼る」: 添付ファイルを作り、保存のリンクと本文のコピーが働き、形の違う返答は理由を出して取り込まず、正しい返答を取り込んで反映できる
//  f2b. 判定するセッションの理由ごとの件数(未判定・版が古い・判定の後に続いた。版の記録なしは入れない)が出る。M365 Copilot の自動の判定は出ない
//  f2c. 「ZIP にまとめてエージェントに渡す」: ZIP を作って保存でき、results/ の結果のファイルをいくつか選んでまとめて取り込める。添付ファイルを作り直すと ZIP は消える
//  f2d. 結果を取り込むと「工程と詰まり」・一覧の「LLM の判定」の印・信じてよいかの「LLM の判定の版」・詳細ページの札に出る(判定を始めるボタンは無い)
//  g. 詳細ページの「記録を読む」「全文を作って読む」で本文が描かれ、記録に混ぜた script やイベント属性は実行されない
//  h. file:// で開いた atlas.html と詳細ページには操作が出ない
// どの画面でもページ内の例外とコンソールのエラーが無いこと。
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { shotOnFailure } from './failure-shot.ts';
import { buildFixtureHome, ROOT, cliCommand, startServer, type ServeHandle } from '../e2e/fixture-home.ts';

const WORK = join(ROOT, 'out', 'ui-jobs');
const EVIL = '\n\n<script>window.__pwned = 1</script>\n\n<img src=x onerror="window.__pwned = 2">\n\n[危ない](javascript:window.__pwned=3)\n';

describe('画面からの操作(Phase 14)', () => {
  const out = join(WORK, 'out');
  const notes = join(WORK, 'notes');
  const configPath = join(WORK, 'atlas.config.json');
  let close: () => Promise<void>;
  let server: ServeHandle;
  let browser: Browser;
  let page: Page;
  const problems: string[] = [];
  const jobPosts: string[] = [];

  beforeAll(async () => {
    await rm(WORK, { recursive: true, force: true });
    let home: string;
    ({ home, close } = await buildFixtureHome(join(WORK, 'home'), { phase11: true }));
    const r = spawnSync(...cliCommand(['all', '--home', home, '--out', out, '--notes-dir', notes]), { cwd: ROOT, encoding: 'utf8', timeout: 120_000 });
    expect(r.status, r.stderr).toBe(0);
    // 設定ファイルはテスト用の場所(リポジトリの atlas.config.json を読まない)。前の版で判定に使った judgeModel が残っていても読める
    await writeFile(configPath, JSON.stringify({ judgeModel: 'anthropic/claude-sonnet-5-5' }));
    server = await startServer({
      outDir: out,
      notesDir: notes,
      configPath,
      port: 0,
      open: false,
      idleMs: 600_000,
      firstHeartbeatMs: 600_000,
      jobs: { env: { ATLAS_COPILOT_HOME: home } },
    });
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(`console: ${m.text()}`);
    });
    page.on('request', (q) => {
      if (q.method() === 'POST' && /\/api\/jobs$/.test(q.url())) jobPosts.push(q.postData() ?? '');
    });
  });
  afterAll(async () => {
    await browser?.close();
    await server?.close('テスト終了');
    await close?.();
  });
  // 落ちたらその時点の画面を out/ui-failures/ に残す(CI は成果物として上げる)
  beforeEach((ctx) => shotOnFailure(ctx, () => page));
  afterEach(() => {
    // 次のテストに持ち越さない(1 つの失敗が後のテストを全部落とさないように)
    expect(problems.splice(0)).toEqual([]);
  });

  const generatedAt = (): Promise<string> => page.evaluate<string>("JSON.parse(document.getElementById('atlas-data').textContent).generatedAt");
  const band = () => page.getByTestId('job-band');

  it('e. 「集計し直す」で帯が完了に変わり、「再読み込み」で新しい集計が出る(自動では読み直さない)', async () => {
    await page.goto(server.url);
    const before = await generatedAt();
    await page.getByTestId('job-refresh').click();
    await page.getByTestId('job-reload').waitFor({ state: 'visible', timeout: 60_000 });
    await expect.poll(() => band().innerText()).toContain('新しい集計ができました');
    // 自動では読み直さない(埋め込みは古いまま)
    expect(await generatedAt()).toBe(before);
    await page.getByTestId('job-reload').click();
    await page.waitForLoadState('load');
    await expect.poll(async () => Date.parse(await generatedAt())).toBeGreaterThan(Date.parse(before));
    // 読み直した後は、この画面のデータより前の処理なので帯を出さない
    await page.waitForTimeout(300);
    expect(await band().getAttribute('data-state')).toBe('');
    expect(await band().isVisible()).toBe(false);
  });

  it('f. 判定のダイアログ: 判定の方法はチャットと ZIP の 2 つだけ(このツールの中で判定する方法・件数・モデル・費用は出さない)。開いて閉じても何も始めない', async () => {
    jobPosts.length = 0; // e. の集計し直しの分を数えない
    await page.goto(server.url);
    const dialog = page.getByTestId('judge-dialog');
    await page.getByTestId('job-judge').click();
    await dialog.waitFor({ state: 'visible' });
    // 初期フォーカスは表題の横の「閉じる」
    expect(await page.evaluate<string | undefined>('document.activeElement?.dataset.testid')).toBe('judge-close');
    expect(await page.getByTestId('judge-lead').innerText()).toContain('このツールは LLM を呼ばず');
    // 判定するもの: 判定(工数と依頼ごとの採用を 1 つに。タスクの設定が無いので「タスクの紐づけ」は出さない)
    expect(await dialog.locator('input[name="judge-target"]').evaluateAll((xs) => xs.map((x) => (x as unknown as { value: string }).value))).toEqual(['effort']);
    expect(await dialog.locator('label:has([data-testid="judge-target-effort"])').innerText()).toBe('判定(工数と依頼ごとの採用)');
    expect(await page.getByTestId('judge-target-tasks').count()).toBe(0);
    expect(await page.getByTestId('judge-target-turns').count()).toBe(0);
    for (const target of ['effort'] as const) {
      await page.getByTestId(`judge-target-${target}`).check();
      const methods = await dialog.locator('input[name="judge-method"]').evaluateAll((xs) => xs.map((x) => [(x as unknown as { value: string }).value, (x as unknown as { disabled: boolean }).disabled]));
      expect(methods).toEqual([
        ['chat', false],
        ['zip', false],
      ]);
      await page.getByTestId('chat-judge').waitFor({ state: 'visible' });
    }
    for (const gone of ['judge-method-tool', 'judge-limit', 'judge-run', 'judge-model', 'judge-cost', 'judge-cancel', 'judge-zip-off', 'job-task-link']) expect(await page.getByTestId(gone).count(), gone).toBe(0);
    const text = await dialog.innerText();
    for (const gone of ['このツールが判定する', 'AI クレジットを消費します', 'API の利用料がかかります', 'judgeModel', 'copilot -p', 'M365']) expect(text, gone).not.toContain(gone);
    // M365 Copilot の自動の判定は画面に出さない
    expect(await page.getByTestId('chat-m365').count()).toBe(0);
    await page.getByTestId('judge-target-effort').check();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    expect(jobPosts).toEqual([]);
    expect(existsSync(join(out, 'judgments.json'))).toBe(false);
  });

  const openChat = async (): Promise<void> => {
    await page.getByTestId('job-judge').click();
    await page.getByTestId('judge-dialog').waitFor({ state: 'visible' });
    await page.getByTestId('judge-method-chat').check();
    await page.getByTestId('chat-judge').waitFor({ state: 'visible' });
    // 主ボタンは開いた直後から、いつも 1 つ(次に押すもの)
    await expect.poll(() => page.getByTestId('judge-dialog').locator('.btn.primary:visible').count()).toBe(1);
  };

  it('f1. 「チャットに貼る」: 作り直しに失敗したら、ダイアログに失敗と理由とログを出す(裏の帯には出ない)。前に作った添付ファイルはそのまま使え、閉じたらもう出さない', async () => {
    const dialog = page.getByTestId('judge-dialog');
    const state = page.getByTestId('chat-bundle-state');
    const failed = page.getByTestId('chat-bundle-failed');
    await page.goto(server.url);
    await openChat();
    // 先に 1 度作る(ほかのテストが作ったものに頼らない)
    await expect.poll(() => page.getByTestId('chat-bundle').isEnabled()).toBe(true);
    await page.getByTestId('chat-bundle').click();
    await expect.poll(() => state.innerText(), { timeout: 60_000 }).toMatch(/判定するものだけ、\d+ セッション・パケット \d+ 個、\d+ ファイル/);
    const before = await state.innerText();
    const save = await page.getByTestId('chat-save').getAttribute('href');
    expect(await failed.count()).toBe(0);

    // 作る処理(子プロセス)だけが読むスナップショットの DB を壊して、失敗させる(画面とサーバは読まない。OS によらず失敗する)
    const db = join(out, 'snapshot', 'session-store.db');
    const aside = `${db}.aside`;
    let moved = false;
    try {
      if (existsSync(db)) {
        await rename(db, aside);
        moved = true;
      }
      await writeFile(db, 'データベースではない');
      await page.getByTestId('chat-bundle').click();
      await failed.waitFor({ state: 'visible', timeout: 60_000 });
      expect(await failed.getAttribute('role')).toBe('alert');
      const text = await failed.innerText();
      expect(text).toMatch(/添付ファイルを作れませんでした\(終了コード 1\)。/);
      expect(text).toContain('前に作った添付ファイルは、そのまま使えます');
      // 理由は処理が書いた文(先頭の「atlas: 失敗しました: 」は除く)
      const reason = await page.getByTestId('chat-bundle-reason').innerText();
      expect(reason).toMatch(/^理由: \S/);
      expect(reason).not.toContain('atlas: 失敗しました');
      // ログは 1 行でも開ける
      await failed.locator('summary').click();
      expect(await failed.locator('pre').innerText()).toContain('atlas: 失敗しました: ');
      // 前に作ったものが残っていて、作りかけは残らない。もう一度押せる
      await expect.poll(() => state.innerText()).toBe(before);
      expect(await page.getByTestId('chat-save').getAttribute('href')).toBe(save);
      expect(existsSync(join(out, 'bundle', save!.replace(/^bundle\//, '')))).toBe(true);
      expect(existsSync(join(out, 'bundle', '.next'))).toBe(false);
      expect(await page.getByTestId('chat-bundle').isEnabled()).toBe(true);
      await expect.poll(() => band().getAttribute('data-state')).toBe('');

      // 閉じて開き直したら、もう出さない(サーバの最後の処理は失敗のまま)
      await page.getByTestId('judge-close').click();
      await dialog.waitFor({ state: 'hidden' });
      await openChat();
      await expect.poll(() => state.innerText()).toBe(before);
      expect(await failed.count()).toBe(0);
      // 読み込み直した画面でも出さない(この画面で動くのを見ていない処理)
      await page.goto(server.url);
      await openChat();
      await expect.poll(() => state.innerText()).toBe(before);
      expect(await failed.count()).toBe(0);
    } finally {
      await rm(db, { force: true });
      if (moved) await rename(aside, db);
    }
  });

  it('f1b. 「チャットに貼る」: 作るのを止めたら、止めたことと、使える添付ファイルがあるかを出す', async () => {
    // 作る処理はすぐ終わって止める間が無いので、サーバの返事を差し替える(始めたら動いていて、次に読むと止められている。添付ファイルはまだ無い)
    const at = new Date().toISOString();
    const job = (st: 'running' | 'canceled') => ({ id: 'fake-canceled', kind: 'bundle', state: st, startedAt: at, endedAt: st === 'running' ? null : at, exitCode: null, log: st === 'running' ? [] : ['止めています…'], target: {} });
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route(/\/api\/jobs$/, (r) => (r.request().method() === 'POST' ? r.fulfill(json(job('running'))) : r.continue()));
    await page.route(/\/api\/jobs\/current$/, (r) => r.fulfill(json(job('canceled'))));
    await page.route(/\/api\/judge\/parts(\?|$)/, (r) => r.fulfill(json({ exists: false })));
    try {
      await page.goto(server.url);
      await openChat();
      const failed = page.getByTestId('chat-bundle-failed');
      await expect.poll(() => page.getByTestId('chat-bundle-state').innerText()).toContain('まだ作っていません');
      // サーバの最後の処理は「止められた」だが、この画面で動くのを見ていないので出さない
      await page.waitForTimeout(300);
      expect(await failed.count()).toBe(0);
      await page.getByTestId('chat-bundle').click();
      await failed.waitFor({ state: 'visible', timeout: 30_000 });
      const text = await failed.innerText();
      expect(text).toContain('添付ファイルの作成を止めました。使える添付ファイルはまだありません。もう一度作ってください。');
      expect(text).not.toContain('そのまま使えます');
      await failed.locator('summary').click();
      expect(await failed.locator('pre').innerText()).toBe('止めています…');
      expect(await page.getByTestId('chat-bundle').isEnabled()).toBe(true);
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });

  it('f2. 「チャットに貼る」: 添付ファイルを作り、返答を貼って取り込み、レポートに反映する', async () => {
    jobPosts.length = 0;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(server.url).origin });
    await page.goto(server.url);
    const judgedBefore = await page.evaluate<number>("JSON.parse(document.getElementById('atlas-data').textContent).judgments?.items ?? 0");
    const dialog = page.getByTestId('judge-dialog');
    await page.getByTestId('job-judge').click();
    await dialog.waitFor({ state: 'visible' });
    await page.getByTestId('judge-method-chat').check();
    await page.getByTestId('chat-judge').waitFor({ state: 'visible' });
    // チャットではクレジットの注意を出さない
    expect(await dialog.innerText()).not.toContain('AI クレジットを消費します');
    // 添付ファイルがもうある(f1 が作る)ので「作り直す」になる
    await expect.poll(() => page.getByTestId('chat-bundle').innerText()).toMatch(/^作り直す\(判定する \d+ 件。ファイルの番号が振り直されます\)$/);
    await page.getByTestId('chat-bundle').click();
    await expect.poll(() => page.getByTestId('chat-bundle-state').innerText(), { timeout: 60_000 }).toMatch(/判定するものだけ、\d+ セッション・パケット \d+ 個、\d+ ファイル/);
    expect(jobPosts.map((b) => JSON.parse(b))).toEqual([{ kind: 'bundle' }]);
    // 失敗の表示は出ていない
    expect(await page.getByTestId('chat-bundle-failed').count()).toBe(0);
    // 終わったことはダイアログの手順 1 が示すので、裏の帯には出さない(レポートは変わっていないので「再読み込み」も出さない)
    await expect.poll(() => band().getAttribute('data-state')).toBe('');
    expect(await page.getByTestId('job-reload').count()).toBe(0);

    const save = page.getByTestId('chat-save');
    expect(await save.getAttribute('download')).toBe('part-01.txt');
    expect(await save.getAttribute('href')).toBe('bundle/parts/part-01.md');
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    expect(download.suggestedFilename()).toBe('part-01.txt');
    await page.getByRole('button', { name: '本文をコピー' }).click();
    await expect.poll(() => page.getByText('part-01 の本文をコピーしました。').count()).toBe(1);
    const text = await page.evaluate<string>('navigator.clipboard.readText()');
    const ids = [...text.matchAll(/^# 評価パケット: セッション (\S+)$/gm)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);

    // 形の違う返答は何も取り込まず、どこが違うかを出す
    const reply = page.getByTestId('chat-reply');
    await reply.fill('```json\n{"items":[{"sessionId":"' + ids[0] + '","taskCategory":"nope"}]}\n```');
    await page.getByTestId('chat-import').click();
    await expect.poll(() => page.getByTestId('chat-import-error').innerText()).toContain('何も取り込んでいません');
    // 何件目のどのセッションの、どの欄かを出す
    expect(await page.getByTestId('chat-import-error').locator('li').first().innerText()).toContain(`1 件目(セッション ${ids[0]})の `);
    expect(await reply.getAttribute('aria-invalid')).toBe('true');
    // 取り込めなかった要求(400)はブラウザがコンソールに出す。想定どおりの 1 件だけ除く
    const expected = problems.findIndex((p) => /status of 400/.test(p));
    expect(expected).toBeGreaterThanOrEqual(0);
    problems.splice(expected, 1);

    const item = (id: string) => ({
      sessionId: id,
      taskCategory: 'bugfix',
      taskSummary: 'チャットで判定',
      humanEffort: { hours: 1.5, low: 1, high: 3, confidence: 0.4, rationale: '根拠' },
      aiOutcome: { completed: true, quality: 3, rework: 1, rationale: '成果' },
      instructionsEffect: { score: 0, evidence: '参照なし' },
      wikiEffect: { score: 0, evidence: '参照なし' },
      skillsAgentsEffect: { score: 0, evidence: '参照なし' },
    });
    // 返答を保存したファイルを選ぶと、中身が欄に入る(取り込むのは「取り込む」を押してから)
    const saved = JSON.stringify({ items: [item(ids[0])] });
    // ファイルを選ぶ欄のボタンは、ほかのボタン(.btn)と同じ形(ブラウザの既定の灰のボタンにしない)
    expect(await page.evaluate<string[]>(`(() => { const s = getComputedStyle(document.querySelector('[data-testid="chat-reply-file"]'), '::file-selector-button'); return [s.borderTopLeftRadius, s.minHeight]; })()`)).toEqual(['8px', '32px']);
    await page.getByTestId('chat-reply-file').setInputFiles({ name: 'judgments.json', mimeType: 'application/json', buffer: Buffer.from(saved) });
    await expect.poll(() => reply.inputValue()).toBe(saved);
    expect(await page.getByTestId('chat-reply-file-note').innerText()).toContain('judgments.json を読み込みました');
    expect(await page.getByTestId('chat-import-error').count()).toBe(0);
    await page.getByTestId('chat-reply-file').setInputFiles({ name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.from('  ') });
    await expect.poll(() => page.getByTestId('chat-reply-file-error').innerText()).toBe('empty.txt を読み込めませんでした: 中身が空です');
    expect(await reply.inputValue()).toBe(saved);

    // 返答は工数(sessions)と、そのファイルのパケットの依頼ごと(turns)の両方
    const bm = JSON.parse(await readFile(join(out, 'bundle', 'manifest.json'), 'utf8')) as { parts: { packets: string[] }[]; packets: { name: string; sessionId: string; turns: number[] }[] };
    const inPart = bm.parts[0].packets.map((n) => bm.packets.find((p) => p.name === n)!);
    const turnItems = inPart.flatMap((p) => p.turns.map((turn) => ({ sessionId: p.sessionId, turn, kind: 'task', outcome: 'as_is', mismatch: null, phase: '実装', confidence: 0.6, note: 'チャットで判定' })));
    await reply.fill(`判定しました。\n\`\`\`json\n${JSON.stringify({ judge: { model: null }, sessions: ids.map(item), turns: turnItems })}\n\`\`\``);
    await page.getByTestId('chat-import').click();
    await expect.poll(() => page.getByTestId('chat-import-result').innerText()).toBe(`工数 ${ids.length} 件・依頼 ${turnItems.length} 件を取り込みました。`);
    expect(await reply.inputValue()).toBe('');
    // 送信ボタンが無効になっても焦点は消えず、結果の文に移る
    expect(await page.evaluate<string | undefined>('document.activeElement?.dataset.testid')).toBe('chat-import-result');
    await expect.poll(() => page.getByTestId('chat-bundle-state').innerText()).toMatch(/取り込み済み 1 \//);
    // M365 Copilot の自動の判定の欄は出さない(サーバが Windows でも)
    expect(await page.getByTestId('chat-m365').count()).toBe(0);

    await page.getByTestId('chat-reflect').click();
    await dialog.waitFor({ state: 'hidden' });
    expect(jobPosts.map((b) => JSON.parse(b))).toEqual([{ kind: 'bundle' }, { kind: 'export' }]);
    await page.getByTestId('job-reload').waitFor({ state: 'visible', timeout: 60_000 });
    await page.getByTestId('job-reload').click();
    await page.waitForLoadState('load');
    await expect.poll(() => page.evaluate<number>("JSON.parse(document.getElementById('atlas-data').textContent).judgments?.items ?? 0")).toBe(judgedBefore + ids.length);
    // 選んだ方法はこのブラウザに覚える
    await page.getByTestId('job-judge').click();
    await page.getByTestId('chat-judge').waitFor({ state: 'visible' });
    // 初期フォーカスは表題の横の「閉じる」で、開いたときは本文の先頭から見える
    expect(await page.evaluate<string | undefined>('document.activeElement?.dataset.testid')).toBe('judge-close');
    expect(await page.getByTestId('judge-body').evaluate((d) => d.scrollTop)).toBe(0);
    // 本文だけが縦に流れ、下まで流しても題の行の「閉じる」と下の行の「閉じる」は画面の中に見えたまま(狭い幅でも)
    for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 700 }]) {
      await page.setViewportSize(size);
      await page.getByTestId('judge-body').evaluate((d) => (d.scrollTop = d.scrollHeight));
      for (const id of ['judge-close', 'chat-close']) {
        const box = (await page.getByTestId(id).boundingBox())!;
        expect(box.y, `${size.width} ${id}`).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height, `${size.width} ${id}`).toBeLessThanOrEqual(size.height);
        expect(Math.min(box.width, box.height), `${size.width} ${id}`).toBeGreaterThanOrEqual(24);
      }
      // ダイアログは画面の幅を越えない(横に流れない)
      const d = (await dialog.boundingBox())!;
      expect(d.x).toBeGreaterThanOrEqual(0);
      expect(d.x + d.width).toBeLessThanOrEqual(size.width);
      expect(await page.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(size.width);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    // 題の横の「閉じる」は印だけのボタン(名前は「閉じる」)。字の × は使わない
    expect(await page.getByTestId('judge-close').getAttribute('aria-label')).toBe('閉じる');
    expect(await page.getByTestId('judge-close').locator('svg.icon').count()).toBe(1);
    expect((await page.getByTestId('judge-close').innerText()).trim()).toBe('');
    // 主ボタンはいつも 1 つ(次に押すもの)
    expect(await dialog.locator('.btn.primary:visible').count()).toBe(1);
    // 「判定するもの」「判定の方法」の見出しは、上の間が見出しと選択肢の間より広い(前の選択肢の続きに見えない)
    const gaps = await page.evaluate<{ top: number; bottom: number }[]>(
      `[...document.querySelectorAll('[data-testid="judge-dialog"] fieldset.method')].map((f) => ({ top: parseFloat(getComputedStyle(f).marginTop), bottom: parseFloat(getComputedStyle(f.querySelector('legend')).marginBottom) }))`,
    );
    expect(gaps.length).toBe(2);
    for (const g of gaps) expect(g.top).toBeGreaterThan(g.bottom);
    await page.getByTestId('chat-close').click();
    await dialog.waitFor({ state: 'hidden' });
  });

  it('f2b. 判定するセッションの理由ごとの件数を出す(版の記録が無い前からの判定は入れず、件数を添える)', async () => {
    await page.goto(server.url);
    const dialog = page.getByTestId('judge-dialog');
    await openChat();
    const reasons = page.getByTestId('chat-reasons');
    await expect.poll(() => reasons.innerText()).toMatch(/^判定するのは、未判定 \d+ 件・版が古い 0 件・判定の後に続いた 0 件です。$/);
    expect(await page.getByTestId('chat-reasons-noversion').count()).toBe(0);
    await page.getByTestId('chat-close').click();
    await dialog.waitFor({ state: 'hidden' });
    // 版が古い・判定の後に続いた・版の記録なしがあるとき(サーバの答えを差し替える)
    const json = (body: unknown) => ({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route(/\/api\/jobs\/judge-preview(\?|$)/, (r) => r.fulfill(json({ eligible: 9, judged: 4, pending: 5, reasons: { unjudged: 1, stale: 2, continued: 2, noVersion: 3, current: 1 } })));
    try {
      await page.goto(server.url);
      await openChat();
      await expect.poll(() => reasons.innerText()).toBe('判定するのは、未判定 1 件・版が古い 2 件・判定の後に続いた 2 件です。判定が済んでいて版の記録が無い 3 件は入れません(判定し直すときは、コマンドでそのセッションだけの束を作ります)。');
      expect(await page.getByTestId('chat-bundle').innerText()).toMatch(/判定する 5 件/);
      await page.getByTestId('chat-close').click();
      await dialog.waitFor({ state: 'hidden' });
    } finally {
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }
  });

  it('f2c. 「ZIP にまとめてエージェントに渡す」: ZIP を作って保存でき、results/ の結果のファイルをいくつか選んでまとめて取り込める', async () => {
    jobPosts.length = 0;
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(server.url).origin });
    await page.goto(server.url);
    const dialog = page.getByTestId('judge-dialog');
    await page.getByTestId('job-judge').click();
    await dialog.waitFor({ state: 'visible' });
    await page.getByTestId('judge-target-effort').check();
    const zipMethod = page.getByTestId('judge-method-zip');
    expect(await zipMethod.isDisabled()).toBe(false);
    await zipMethod.check();
    await page.getByTestId('chat-judge').waitFor({ state: 'visible' });
    // 注意: 渡してよい相手かと、エージェントに許可しないもの。費用の注意は出さない(判定するのは渡した相手)
    expect(await page.getByTestId('chat-zip-caution').innerText()).toContain('シェルの実行と Web へのアクセスを許可せず');
    expect(await page.getByTestId('chat-zip-caution').innerText()).toContain('ファイルの書き込みを許可するのは、結果を書く results フォルダの中だけ');
    expect(await dialog.innerText()).not.toContain('AI クレジットを消費します');
    // 添付ファイルはあっても(f2)、ZIP はまだ作っていない。M365 の自動の判定とファイルの一覧は出さない
    await expect.poll(() => page.getByTestId('chat-bundle-state').innerText()).toBe('まだ作っていません。');
    expect(await page.getByTestId('chat-next').innerText()).toBe('先に ZIP を作ってください。');
    expect(await page.getByTestId('chat-zip-save').count()).toBe(0);
    expect(await page.getByTestId('chat-m365').count()).toBe(0);
    await expect.poll(() => page.getByTestId('chat-bundle').innerText()).toMatch(/^判定する \d+ 件で ZIP を作る$/);
    expect(await page.getByTestId('chat-zip-side').innerText()).toContain('添付ファイルも、同じ判定するセッションで作り直されます');
    await page.getByTestId('chat-bundle').click();
    await expect
      .poll(() => page.getByTestId('chat-bundle-state').innerText(), { timeout: 60_000 })
      .toMatch(/^作成済み: .+\(判定するものだけ、\d+ セッション・パケット \d+ 個、[\d.]+\s(KB|MB)\)。取り込み済み 0 \/ \d+ パケット。次の手順 2 へ進んでください。$/);
    expect(jobPosts.map((b) => JSON.parse(b))).toEqual([{ kind: 'bundle-zip' }]);
    expect(await page.getByTestId('chat-bundle-failed').count()).toBe(0);
    // 終わったことは手順 1 が示すので、裏の帯には出さない
    await expect.poll(() => band().getAttribute('data-state')).toBe('');

    // 保存のリンク。保存したものは ZIP。出力先の中の場所(フルパス)は出さない
    const save = page.getByTestId('chat-zip-save');
    expect([await save.getAttribute('href'), await save.getAttribute('download')]).toEqual(['bundle.zip', 'bundle.zip']);
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    expect(download.suggestedFilename()).toBe('bundle.zip');
    const zipBytes = await readFile(await download.path());
    expect(zipBytes.readUInt32LE(0)).toBe(0x04034b50);
    expect(zipBytes.equals(await readFile(join(out, 'bundle.zip')))).toBe(true);
    expect(await page.getByTestId('chat-judge').innerText()).not.toContain(join('ui-jobs', 'out'));
    // 依頼文は、結果を展開したフォルダの中のファイルに書かせる(ターミナルの返答を写すと、行の折り返しで JSON が壊れる)。書けない相手への頼み方は補足に出す
    const request = 'bundle フォルダの INSTRUCTIONS.md に従って判定し、パケットごとの結果を bundle フォルダの中の results フォルダに書いてください。';
    expect(await page.getByTestId('chat-request').innerText()).toBe(request);
    await page.getByRole('button', { name: '依頼文をコピー' }).click();
    await expect.poll(() => page.getByText('依頼文をコピーしました。').count()).toBe(1);
    expect(await page.evaluate<string>('navigator.clipboard.readText()')).toBe(request);
    expect(await page.getByTestId('chat-zip-file-hint').innerText()).toContain('「JSON を返してください」に変えて頼み');
    expect(await page.getByTestId('chat-zip-file-hint').innerText()).toContain('サブエージェント(atlas-judge)の定義');
    // GitHub Copilot CLI で動かす例(書き込みは results フォルダの中だけ。モデルは --model で選ぶ)
    await page.getByTestId('chat-copilot-example').locator('summary').click();
    const cmd = await page.getByTestId('chat-copilot-command').innerText();
    expect(cmd).toContain('--deny-tool shell --deny-tool url --allow-tool "write(results/**)" --model <モデル>');
    // ZIP の INSTRUCTIONS.md も、依頼文と同じ場所(フォルダの中の results/)に書かせる
    expect(await readFile(join(out, 'bundle', 'INSTRUCTIONS.md'), 'utf8')).toContain('`results/<名前>.json`');

    // 結果のファイルを選ぶ欄は、貼り付けの欄より先にある
    expect(await page.evaluate<boolean>("!!(document.getElementById('chat-reply-file').compareDocumentPosition(document.getElementById('chat-reply')) & Node.DOCUMENT_POSITION_FOLLOWING)")).toBe(true);
    const m = JSON.parse(await readFile(join(out, 'bundle', 'manifest.json'), 'utf8')) as { packetCount: number; packets: { name: string; sessionId: string; effort: boolean; turns: number[] }[] };
    expect(m.packetCount).toBeGreaterThan(1);
    // エージェントが results/ に書いた結果のつもりで、先頭の 2 パケット分のファイルを選ぶ
    const result = (p: (typeof m.packets)[number]) => ({
      name: `${p.name}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          sessions: p.effort ? [{ sessionId: p.sessionId, taskCategory: 'docs', taskSummary: 'エージェントが判定', humanEffort: { hours: 1, low: 0.5, high: 2, confidence: 0.4, rationale: '根拠' }, aiOutcome: { completed: true, quality: 3, rework: 1, rationale: '成果' }, instructionsEffect: { score: 0, evidence: '参照なし' }, wikiEffect: { score: 0, evidence: '参照なし' }, skillsAgentsEffect: { score: 0, evidence: '参照なし' } }] : [],
          turns: p.turns.map((turn) => ({ sessionId: p.sessionId, turn, kind: 'task', outcome: 'as_is', mismatch: null, phase: '実装', confidence: 0.6, note: 'エージェントが判定' })),
        }),
      ),
    });
    const two = m.packets.slice(0, 2);
    const twoTurns = two.reduce((a, p) => a + p.turns.length, 0);
    const reply = page.getByTestId('chat-reply');
    await page.getByTestId('chat-reply-file').setInputFiles(two.map(result));
    await expect.poll(() => page.getByTestId('chat-reply-file-note').innerText()).toContain('2 ファイルを読み込みました');
    // いくつか選んだときは欄に入れず、まとめて取り込む
    expect(await reply.inputValue()).toBe('');
    expect(await page.getByTestId('chat-import').innerText()).toBe('2 ファイルを取り込む');
    await page.getByTestId('chat-import').click();
    await expect.poll(() => page.getByTestId('chat-import-result').innerText()).toBe(`2 ファイルから工数 ${two.filter((p) => p.effort).length} 件・依頼 ${twoTurns} 件を取り込みました。`);
    // 取り込んだ後も、保存のリンクと進み具合が出ている
    await expect.poll(() => page.getByTestId('chat-bundle-state').innerText()).toContain(`取り込み済み 2 / ${m.packetCount} パケット。`);
    expect(await page.getByTestId('chat-zip-save').count()).toBe(1);

    // チャットの方法に切り替えると、作り直すと ZIP が消えることを知らせる。作り直すと ZIP は消える
    await page.getByTestId('judge-method-chat').check();
    await expect.poll(() => page.getByTestId('chat-zip-stale').count()).toBe(1);
    await expect.poll(() => page.getByTestId('chat-bundle').isEnabled()).toBe(true);
    await page.getByTestId('chat-bundle').click();
    // 作り直している間に ZIP の方法へ切り替えても、終わったら一覧を読み直して、消えた ZIP を出したままにしない
    await zipMethod.check();
    await expect.poll(() => existsSync(join(out, 'bundle.zip')), { timeout: 60_000 }).toBe(false);
    await expect.poll(() => page.getByTestId('chat-bundle-state').innerText(), { timeout: 60_000 }).toBe('まだ作っていません。');
    expect(await page.getByTestId('chat-zip-save').count()).toBe(0);
    // この画面で取り込んだ件数は、方法を切り替えても残る
    expect(await page.getByTestId('chat-reflect').innerText()).toBe(`レポートに反映する(この画面で ${two.filter((p) => p.effort).length + twoTurns} 件)`);
    await page.getByTestId('judge-method-chat').check();
    await expect.poll(() => page.getByTestId('chat-zip-stale').count()).toBe(0);
    // 後のテストのために、方法をチャットに戻しておく
    await page.getByTestId('judge-method-chat').check();
    await page.getByTestId('judge-close').click();
    await dialog.waitFor({ state: 'hidden' });
  });

  it('f2d. 結果を取り込むと「工程と詰まり」・一覧の印・信じてよいかの判定の版・詳細ページの札に出る(詳細ページに判定のボタンは無い)', async () => {
    jobPosts.length = 0;
    await page.goto(server.url);
    const dialog = page.getByTestId('judge-dialog');
    await page.getByTestId('job-judge').click();
    await dialog.waitFor({ state: 'visible' });
    await page.getByTestId('judge-method-zip').check();
    await page.getByTestId('chat-judge').waitFor({ state: 'visible' });
    await expect.poll(() => page.getByTestId('chat-bundle').isEnabled()).toBe(true);
    await page.getByTestId('chat-bundle').click();
    await expect.poll(() => page.getByTestId('chat-bundle-state').innerText(), { timeout: 60_000 }).toMatch(/^作成済み: /);
    const m = JSON.parse(await readFile(join(out, 'bundle', 'manifest.json'), 'utf8')) as { phases: string[]; packets: { name: string; sessionId: string; effort: boolean; turns: number[] }[] };
    expect(m.packets.length).toBeGreaterThan(0);
    // 残りの全部のパケットの結果。1 つおきに中身を直させた
    const phase = m.phases.includes('実装') ? '実装' : m.phases[0];
    let k = 0;
    const files = m.packets.map((p) => ({
      name: `${p.name}.json`,
      mimeType: 'application/json',
      buffer: Buffer.from(
        JSON.stringify({
          sessions: p.effort ? [{ sessionId: p.sessionId, taskCategory: 'feature', taskSummary: '残りを判定', humanEffort: { hours: 2, low: 1, high: 3, confidence: 0.6, rationale: '根拠' }, aiOutcome: { completed: true, quality: 4, rework: 0, rationale: '成果' }, instructionsEffect: { score: 0, evidence: '参照なし' }, wikiEffect: { score: 0, evidence: '参照なし' }, skillsAgentsEffect: { score: 0, evidence: '参照なし' } }] : [],
          turns: p.turns.map((turn) => (k++ % 2 === 0 ? { sessionId: p.sessionId, turn, kind: 'task', outcome: 'fix_content', mismatch: 'requirement', phase, confidence: 0.6, note: 'テスト用' } : { sessionId: p.sessionId, turn, kind: 'task', outcome: 'as_is', mismatch: null, phase, confidence: 0.8, note: 'テスト用' })),
        }),
      ),
    }));
    await page.getByTestId('chat-reply-file').setInputFiles(files);
    await expect.poll(() => page.getByTestId('chat-import').innerText()).toMatch(/取り込む$/);
    await page.getByTestId('chat-import').click();
    await expect.poll(() => page.getByTestId('chat-import-result').innerText()).toMatch(/工数 \d+ 件・依頼 \d+ 件を取り込みました。$/);
    await page.getByTestId('chat-reflect').click();
    await dialog.waitFor({ state: 'hidden' });
    expect(jobPosts.map((b) => JSON.parse(b))).toEqual([{ kind: 'bundle-zip' }, { kind: 'export' }]);
    await page.getByTestId('job-reload').waitFor({ state: 'visible', timeout: 60_000 });
    await page.getByTestId('job-reload').click();
    await page.waitForLoadState('load');
    const table = page.getByTestId('verdict-table');
    await table.waitFor({ state: 'visible' });
    expect(await table.locator('tbody th').first().innerText()).toBe(phase);
    expect(await page.getByTestId('mismatch-table').innerText()).toContain('意図・要件の取り違え');
    // 信じてよいか: 判定の版ごとのセッションの数(この画面で取り込んだものは今の版)
    const version = page.getByTestId('trust-judge-version');
    expect(await version.innerText()).toMatch(/今の版 [1-9]\d*・古い版 0・版の記録なし \d+ セッション/);
    expect(await page.getByTestId('trust-continued').innerText()).toBe('0');
    // 一覧の「LLM の判定」の印: 工数と依頼ごとをまとめて 1 つ。状態は文字で出す(色だけに頼らない)
    await page.goto(`${server.url}#tab=list`);
    const marks = page.locator('table.ledger [data-testid="judge-state"]');
    await expect.poll(() => marks.count()).toBeGreaterThan(0);
    const texts = await marks.allInnerTexts();
    for (const t of texts) expect(t.trim()).toMatch(/^LLM の判定 (済み|一部|古い)$/);
    expect(texts.some((t) => t.includes('済み'))).toBe(true);
    expect(texts.join('')).not.toContain('✓');
    expect(await marks.filter({ hasText: '済み' }).first().locator('svg.icon').count()).toBe(1);
    expect(await page.locator('table.ledger [data-testid="turn-judge-state"]').count()).toBe(0);
    // 詳細ページ: 判定の札は 1 つ(読むだけ)と、採用・合わなかった点・工程(普段)の列。判定を始めるボタンは無い
    const id = m.packets.find((p) => p.effort && p.turns.length > 0)!.sessionId;
    await page.goto(new URL(`sessions/${id}.html`, server.url).href);
    const turns = page.locator('table.turns');
    await turns.waitFor({ state: 'visible' });
    expect(await turns.locator('thead').innerText()).toMatch(/採用\(LLM\)\s*合わなかった点\s*工程\(普段\)/);
    expect(await turns.locator('tbody').innerText()).toMatch(/そのまま採用|中身を修正して採用/);
    expect(await page.getByTestId('judge-state').innerText()).toMatch(/^LLM の判定\s*済み$/);
    expect(await page.getByTestId('judge-state').locator('svg').count()).toBe(1);
    expect(await page.getByTestId('judge-state-effort').count()).toBe(0);
    expect(await page.getByTestId('judge-state-turns').count()).toBe(0);
    // 記録の表示の操作は出る(サーバから開いた詳細ページ)が、判定の操作は出ない
    await page.locator('.session-ops').waitFor({ state: 'visible' });
    expect(await page.getByTestId('detail-judge').count()).toBe(0);
    for (const gone of ['工数を判定する', '工数を判定し直す', '依頼ごとに判定する']) expect(await page.getByText(gone).count(), gone).toBe(0);
  });

  it('g. 詳細ページの「記録を読む」「全文を作って読む」で本文が描かれ、記録に混ぜた script は実行されない', async () => {
    // セッション一覧は一覧のタブ(ほかのタブの節は hidden で隠れていて押せない)
    await page.goto(`${server.url}#tab=list`);
    const link = page.locator('#sessions table.ledger tbody td.name a').first();
    const href = (await link.getAttribute('href'))!;
    const id = /sessions\/([^/]+)\.html$/.exec(href)![1];
    await appendFile(join(out, 'sessions', `${id}.md`), EVIL);
    await link.click();
    await page.waitForURL(`**/${href}`);

    // 記録は別のウィンドウで開き、詳細ページは残る(.md を直接開くリンクも同じ。保存のリンクはそのまま)
    expect(await page.locator('.rail-links a[href$=".md"]:not([download])').first().getAttribute('target')).toBe('_blank');
    expect(await page.locator('.rail-links a[download]').getAttribute('target')).toBeNull();
    const watch = (p: Page): Page => {
      p.on('pageerror', (e) => problems.push(`pageerror(別ウィンドウ): ${e.message}`));
      p.on('console', (m) => {
        if (m.type() === 'error') problems.push(`console(別ウィンドウ): ${m.text()}`);
      });
      return p;
    };
    const [view] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: '記録を読む' }).click()]);
    watch(view);
    await view.waitForURL(`**/view/${id}?kind=transcript`);
    const body = view.locator('#view-body');
    await body.waitFor({ state: 'visible' });
    expect(await view.locator('h1').innerText()).toMatch(/^セッション記録/);
    expect(await body.innerText()).toContain('<script>window.__pwned = 1</script>');
    expect(await body.locator('script, img').count()).toBe(0);
    expect(await body.locator('a[href^="javascript"]').count()).toBe(0);
    expect(await view.locator('.rail .toc a').count()).toBeGreaterThan(1);
    expect(await view.evaluate<number | undefined>('window.__pwned')).toBeUndefined();
    expect(await view.evaluate<boolean>('window.opener === null')).toBe(true);
    expect(page.url()).toContain(href);
    await view.close();

    // 全文: 押した時点で開いた空のウィンドウが、作り終わると全文記録の表示に移る
    const [fullView] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: '全文を作って読む' }).click()]);
    watch(fullView);
    await fullView.waitForURL(`**/view/${id}?kind=full`, { timeout: 60_000 });
    const fullBody = fullView.locator('#view-body');
    await fullBody.waitFor({ state: 'visible' });
    expect(await fullView.locator('h1').innerText()).toMatch(/全文記録/);
    expect(await fullBody.locator('script').count()).toBe(0);
    expect(await fullView.evaluate<boolean>('window.opener === null')).toBe(true);
    expect(existsSync(join(out, 'full', `${id}.md`))).toBe(true);
    expect(existsSync(join(out, 'coverage.json'))).toBe(false);
    expect(await fullView.evaluate<number | undefined>('window.__pwned')).toBeUndefined();
    // 元の詳細ページはそのままで、もう一度開くためのリンクが出る
    expect(page.url()).toContain(href);
    expect(await page.getByRole('link', { name: '全文記録を開く' }).getAttribute('target')).toBe('_blank');
    await fullView.close();
  });

  it('h. file:// で開いた atlas.html と詳細ページには操作が出ない', async () => {
    await page.goto(pathToFileURL(join(out, 'atlas.html')).href);
    await page.getByTestId('shown-count').waitFor({ state: 'visible' });
    expect(await page.getByTestId('job-refresh').count()).toBe(0);
    expect(await page.getByTestId('job-band').count()).toBe(0);
    const href = (await page.locator('table.ledger tbody td.name a').first().getAttribute('href'))!;
    await page.goto(pathToFileURL(join(out, href)).href);
    await page.locator('h1').waitFor({ state: 'visible' });
    await page.waitForTimeout(300);
    expect(await page.locator('.session-ops').count()).toBe(0);
    expect(await page.getByText('全文を作って読む').count()).toBe(0);
  });
});
