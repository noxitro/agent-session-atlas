// 「効いているか」の枠(#effect .card)の中の文の行数を数える(画面の検査で共有する)。
// 主役の大きな値(.time-v)と読み上げだけの字(.sr-only)を除いた文字の行を、置き場(左の主役の列・右の列・最後の行)ごとに、
// 見た目の行(行の縦の中ほどの位置。6px より近いものは同じ行)で数える。横に並んだ 2 つの時間や 2 つの欄の同じ高さの行は 1 行に数える(読む人が目で追う行の数)
import type { Page } from 'playwright';

export function effectTextLines(page: Page): Promise<number> {
  return page.evaluate<number>(`(() => {
    const card = document.querySelector('#effect .card');
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    const mids = { hero: [], right: [], foot: [] };
    let n;
    while ((n = walker.nextNode())) {
      if (!n.textContent.trim()) continue;
      const el = n.parentElement;
      if (!el || el.closest('.time-v, .sr-only')) continue;
      const region = el.closest('.hero') ? 'hero' : el.closest('.right') ? 'right' : 'foot';
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const rect of r.getClientRects()) if (rect.width > 0 && rect.height > 0) mids[region].push(rect.top + rect.height / 2);
    }
    let lines = 0;
    for (const xs of Object.values(mids)) {
      xs.sort((a, b) => a - b);
      let last = -Infinity;
      for (const y of xs) {
        if (y - last >= 6) lines++;
        last = y;
      }
    }
    return lines;
  })()`);
}
