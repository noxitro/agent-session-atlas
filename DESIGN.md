---
name: Copilot Session Atlas
description: セッションログの集計を、利用状況の分析ダッシュボードの定番の形で読ませるレポート
colors:
  page: "#f4f5f7"
  surface: "#ffffff"
  surface-2: "#f8f9fb"
  ink: "#12151a"
  ink-2: "#454c59"
  ink-3: "#636b78"
  rule: "#e4e7ec"
  rule-strong: "#cdd2da"
  control: "#868e9c"
  accent: "#1c5cab"
  accent-strong: "#164a8a"
  accent-wash: "#e9f1fc"
  on-accent: "#ffffff"
  select: "rgba(42, 120, 214, 0.12)"
  warn: "#8a4b00"
  warn-wash: "#fdf3e1"
  bad: "#a32a2a"
  bad-wash: "#fdecec"
  good: "#006300"
  good-wash: "#e7f6e7"
  s1: "#2a78d6"
  s2: "#eb6834"
  s3: "#1baf7a"
  s4: "#eda100"
  est-wash: "#fbdccf"
  missing: "#868e9c"
  grid: "#e8ebf0"
  axis: "#868e9c"
  scroll-shade: "rgba(18, 21, 26, 0.12)"
  page-dark: "#0e1014"
  surface-dark: "#171a1f"
  surface-2-dark: "#1d2127"
  ink-dark: "#eceef2"
  ink-2-dark: "#b8bec8"
  ink-3-dark: "#979eaa"
  rule-dark: "#2a2f37"
  rule-strong-dark: "#3b414b"
  control-dark: "#6f7785"
  accent-dark: "#6da7ec"
  accent-strong-dark: "#8dbbf1"
  accent-wash-dark: "#172438"
  on-accent-dark: "#0e1014"
  select-dark: "rgba(109, 167, 236, 0.16)"
  warn-dark: "#f0b25c"
  warn-wash-dark: "#2a2116"
  bad-dark: "#f08a8a"
  bad-wash-dark: "#2e1a1a"
  good-dark: "#4cc24c"
  good-wash-dark: "#15291a"
  s1-dark: "#3987e5"
  s2-dark: "#d95926"
  s3-dark: "#199e70"
  s4-dark: "#c98500"
  est-wash-dark: "#4a2a1c"
  missing-dark: "#666d79"
  grid-dark: "#252a31"
  axis-dark: "#666d79"
  scroll-shade-dark: "rgba(0, 0, 0, 0.55)"
typography:
  hero:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "3.25rem"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  metric:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.01em"
  field:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.25
  field-narrow:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.25
  h1:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 600
    lineHeight: 1.3
  h2:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.3
  subhead:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.3
  h3:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
  table:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.55
  note:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
  micro:
    fontFamily: "'Segoe UI', 'Yu Gothic UI', 'Hiragino Sans', 'Noto Sans JP', Meiryo, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1.45
  mono:
    fontFamily: "'Cascadia Mono', Consolas, 'BIZ UDGothic', ui-monospace, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.5
rounded:
  card: "12px"
  ctl: "8px"
  tag: "6px"
  bar: "4px"
  swatch: "3px"
  bar-sm: "2px"
spacing:
  gap-section: "32px"
  gap-grid: "16px"
  pad-card-y: "16px"
  pad-card-x: "20px"
  cell-y: "8px"
  cell-x: "12px"
  gutter: "24px"
  gutter-narrow: "12px"
  rail-gap: "32px"
components:
  button:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.table}"
    rounded: "{rounded.ctl}"
    padding: "4px 12px"
    height: "32px"
  button-hover:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.table}"
    rounded: "{rounded.ctl}"
    padding: "4px 12px"
    height: "32px"
  button-primary-hover:
    backgroundColor: "{colors.accent-strong}"
    textColor: "{colors.on-accent}"
  button-disabled:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-3}"
  segment:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-2}"
    typography: "{typography.note}"
    rounded: "{rounded.ctl}"
    padding: "3px 10px"
    height: "28px"
  segment-hover:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
  segment-pressed:
    backgroundColor: "{colors.accent-wash}"
    textColor: "{colors.accent}"
  select:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.table}"
    rounded: "{rounded.ctl}"
    padding: "3px 8px"
    height: "32px"
  tag:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-2}"
    typography: "{typography.note}"
    rounded: "{rounded.tag}"
    padding: "0 6px"
  tag-warn:
    backgroundColor: "{colors.warn-wash}"
    textColor: "{colors.warn}"
  chip:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-2}"
    typography: "{typography.note}"
    rounded: "{rounded.tag}"
    padding: "3px 8px"
  est-tag:
    textColor: "{colors.ink-2}"
    typography: "{typography.micro}"
    rounded: "{rounded.tag}"
    padding: "0 5px"
  fields:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.card}"
  field:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.field}"
    padding: "16px 20px"
  ledger-head:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-2}"
    typography: "{typography.note}"
    padding: "8px 12px"
  ledger-cell:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.table}"
    padding: "8px 12px"
  toc-link:
    textColor: "{colors.ink-2}"
    typography: "{typography.table}"
    rounded: "{rounded.ctl}"
    padding: "5px 10px"
    height: "32px"
  toc-link-hover:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
  toc-link-current:
    backgroundColor: "{colors.accent-wash}"
    textColor: "{colors.accent}"
  tab:
    textColor: "{colors.ink-2}"
    typography: "{typography.body}"
    padding: "0 14px"
    height: "40px"
  tab-current:
    textColor: "{colors.ink}"
  status-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink-2}"
    typography: "{typography.note}"
    rounded: "{rounded.card}"
    padding: "12px 14px"
  hero-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.hero}"
    rounded: "{rounded.card}"
    padding: "16px 24px"
  metric-card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.metric}"
    rounded: "{rounded.card}"
    padding: "14px 18px 12px"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "16px 20px"
  bar-recorded:
    backgroundColor: "{colors.s1}"
    rounded: "{rounded.bar}"
    height: "20px"
  bar-estimate:
    backgroundColor: "{colors.est-wash}"
    rounded: "{rounded.bar}"
    height: "20px"
  explain-summary:
    textColor: "{colors.accent}"
    typography: "{typography.note}"
    rounded: "{rounded.ctl}"
    padding: "0 8px"
    height: "28px"
  explain-summary-open:
    backgroundColor: "{colors.accent-wash}"
    textColor: "{colors.accent}"
  explain-body:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-2}"
    typography: "{typography.table}"
    rounded: "{rounded.ctl}"
    padding: "10px 14px"
  down-band:
    backgroundColor: "{colors.warn-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.table}"
    padding: "8px 16px"
  job-band:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.table}"
    rounded: "{rounded.card}"
    padding: "10px 16px"
  job-band-warn:
    backgroundColor: "{colors.warn-wash}"
    textColor: "{colors.ink}"
  dialog:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    rounded: "{rounded.card}"
    padding: "14px 20px 18px"
  dialog-head:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.h2}"
    padding: "12px 12px 12px 20px"
  callout-warn:
    backgroundColor: "{colors.warn-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.table}"
    rounded: "{rounded.ctl}"
    padding: "10px 12px"
  cell-bar:
    backgroundColor: "{colors.s1}"
    rounded: "{rounded.bar-sm}"
    height: "4px"
  month-bar:
    backgroundColor: "{colors.ink-3}"
    rounded: "{rounded.bar-sm}"
    height: "32px"
  month-bar-last:
    backgroundColor: "{colors.s1}"
---

# Design System: Copilot Session Atlas

この文書は、レポート(`out/atlas.html` と、詳細・用語などの静的ページ)の今の見た目を、コード(`packages/report/src/styles/base.css` と各部品の `<style>`、静的ページの CSS)から書き起こしたものです。値の正は上のフロントマター(とその元の CSS 変数)で、本文は使いどころの説明です。トークンの名前は CSS 変数から `--` を取ったもので、`-dark` が付くものはダーク配色のときの同じ役の値です。

以前の方針「記入済みの様式」(罫線の帳票・緑 1 色・直角・高密度)は、結論が読み取りにくいという読み手の指摘でやめました。

## Overview

**Creative North Star: "定番の分析ダッシュボード"**

利用状況の分析ダッシュボードとして読み慣れた形を、そのまま高い水準で作ります。独自の世界観は足しません。中立の灰の地に、白い面を 1px の枠線で区切って並べ、数字の大きさの段で「どれが結論か」を先に分からせます。

概況の先頭は、レポートを読む上長の 4 つの問い(効いているか → どこで効くか → 何が効くか → 信じてよいか)です。最初の 1 画面の主役は「効いているか」1 つで、「推定人手工数 ÷ AI の実働」の比を、管理ツールのタスクの記録が足りればタスク単位(比べられる完了タスクの合計どうし)、足りなければセッション単位で、この画面でいちばん大きな数字にし、推定と記録を同じ物差しの棒で並べます。棒の下に費用(定価換算の目安)の小さな欄を置きます。続く 3 つの問いは表で答え、その下に指標の 4 枚(規模と月ごとの動き)、プロジェクト上位と要点が続き、そこから絞り込み・内訳・根拠のセッションへ降ります。説明は見出しの下に 1 文だけ見せ、残りは「読み方」に畳みます。

読む人は、元のセッションを知らない相手のこともあります。だから、記録された値・推定の値・欠測を、どのグラフでも同じ描き分けで示し、色だけで区別させません。推定の比は、言い切らずに「約」と幅で出します。

**Key Characteristics:**

- 最初の 1 画面の主役は「効いているか」1 つ。主役の大きさの数字は 1 画面に 1 つだけ。続く 3 つの問い(どこで効くか・何が効くか・信じてよいか)は表で答える
- 数字の大きさの段(主役 → 指標 → 欄の値 → 本文 → 補足)で順位を付ける。書体は端末の UI 書体のまま
- 中立の灰の地に白い面。面は 1px の枠線で区切り、影は使わない。角は面 12px・部品 8px・札 6px
- 色は仕事ごとに 1 つ: 墨 = 文字と項目名、アクセントの青 = 押せるもの・今いる場所・焦点、状態色 = 注意と良否(印と言葉つき)、系列色 = グラフ
- 記録 = 濃い塗り、推定 = 淡い塗りと細い線と幅のひげと「推定」の札、欠測 = 灰の斜線
- 同じ量は、どこでも同じ書き方と母集団の言葉で出す(1 時間未満の時間は分・秒、主役の枠は「判定済み n セッション」と書く)
- 記録の無い値は「記録なし」「—」で、0 と区別する
- ライト・ダークの両方で同じ役割の色を持つ(自動・ライト・ダークを切り替えられる)

## Colors

青みのある中立の灰を土台に、仕事ごとに色を 1 つずつ割り当てます。括弧の中は「ライト / ダーク」の値です。

### Primary

- **アクセントの青**(`accent`。#1c5cab / #6da7ec): リンク、主ボタンの地、選ばれている切り替え・今いる目次の項目・効いている条件の印の文字、今いるタブの下線、キーボードの焦点の枠、「読み方」の印。
- **アクセントの濃い青**(`accent-strong`。#164a8a / #8dbbf1): 主ボタンにカーソルを載せたときの地。
- **アクセントの淡い地**(`accent-wash`。#e9f1fc / #172438): 選ばれている切り替え、今いる目次の項目、開いている「読み方」の印、絞り込み中の条件の数の印の地。
- **アクセントの上の字**(`on-accent`。#ffffff / #0e1014): 主ボタンの文字。ダークではアクセントが明るいので暗い字にします。
- **選択の地**(`select`。rgba(42, 120, 214, 0.12) / rgba(109, 167, 236, 0.16)): 絞り込み中の行、チェックした行の地。必ず「絞り込み中」の文字かチェックの印を伴います。

### Secondary

状態色です。どれも色だけでは出さず、印か言葉を添えます。

- **注意**(`warn`。#8a4b00 / #f0b25c)と**注意の淡い地**(`warn-wash`。#fdf3e1 / #2a2116): 注意の札、サーバが止まったときの帯、失敗・中止の処理の帯、該当なしの枠、但し書きの札の注意の印。今の画面で使う状態色はほとんどがこれです。
- **良い**(`good`。#006300 / #4cc24c)と**良いの淡い地**(`good-wash`。#e7f6e7 / #15291a): 取り込みが済んだ知らせの文と、差分の足した行。淡い地は変数だけがあり、まだ使っている所はありません。
- **悪い**(`bad`。#a32a2a / #f08a8a)と**悪いの淡い地**(`bad-wash`。#fdecec / #2e1a1a): 変数だけがあり、まだ使っている所はありません。使うときも印と言葉を添えます。

### Tertiary

グラフの色です。グラフと、その凡例・「推定」の札にだけ使います。

- **系列 1 の青**(`s1`。#2a78d6 / #3987e5): 記録された AI の値(AI の実働の棒、月ごとの棒の最後の月、月別推移)。
- **系列 2 の橙**(`s2`。#eb6834 / #d95926): 人手の推定の細い線・幅のひげ・「推定」の札の枠。濃い塗りとして使うのは、内訳の帯の区分だけです(割合の棒(失敗率など)は系列ではないので、淡墨で塗ります)。
- **系列 3 の緑**(`s3`。#1baf7a / #199e70)と**系列 4 の黄**(`s4`。#eda100 / #c98500): 内訳の帯(入力トークン記録の内訳、AI の変更の残存)の区分。
- **人手の推定の淡い塗り**(`est-wash`。#fbdccf / #4a2a1c): 推定の棒の地。面の地との差が小さいので、必ず `s2` の 1px の線で縁取ります。
- **欠測の灰**(`missing`。#868e9c / #666d79): 記録が無い分。必ず面の色の斜線を重ね(塗りだけで記録の棒と見分けさせない)、凡例でも言葉で示します。意味を持つ図形なので、面・地・沈んだ面のどの上でも 3:1 以上です(ライト 3.3 / 3.0 / 3.1、ダーク 3.4 / 3.6 / 3.1)。
- **目盛りの線**(`grid`。#e8ebf0 / #252a31)と**軸の線**(`axis`。#868e9c / #666d79): グラフの中だけ。軸(根元の線)は欠測と同じく 3:1 以上、目盛りの線は読まなくても値が分かる飾りなので、面から 1 段だけ離した淡い線にします(面の上で約 1.2:1)。どちらも地の青みの灰に合わせています。

### Neutral

- **地**(`page`。#f4f5f7 / #0e1014): ページの地。絞り込みの行と節の見出しは、面に載せずこの地の上に置きます。
- **面**(`surface`。#ffffff / #171a1f): 上の帯、カード、表、指標の格子、入力部品、ダイアログ。
- **沈んだ面**(`surface-2`。#f8f9fb / #1d2127): 表の見出し、札の地、押せる部品にカーソルを載せたときの地、「読み方」の開いた中身。
- **墨**(`ink`。#12151a / #eceef2): 本文、値、見出し、棒の横の値。
- **薄墨**(`ink-2`。#454c59 / #b8bec8): 項目名、説明文、札の文字、選ばれていない切り替えとタブの文字。
- **淡墨**(`ink-3`。#636b78 / #979eaa): 補足、「記録なし」「—」、無効な部品の文字。系列でない記録の棒もこの色で塗ります: タスクの所要(緑にすると良否に見えるため)、指標カードの月ごとの小さな棒の過去の月(欠測の灰と分けるため)、内訳の割合の棒(失敗率)。面の上で 4.5:1 以上(実測 5.4:1 / 6.5:1)。
- **枠線**(`rule`。#e4e7ec / #2a2f37): 面の外枠、表の行の下の線、面の中の区切り。
- **濃い枠線**(`rule-strong`。#cdd2da / #3b414b): ボタンと切り替えの枠、表の見出しの下、合計の行の上、畳んだ条件の行の上の破線。
- **入力部品の枠**(`control`。#868e9c / #6f7785): select・日付・テキスト欄の枠。面の上で 3:1 以上(実測 3.3:1 / 3.9:1)。グラフの塗りには使いません(欠測の灰と同じ値なので、記録の棒を欠測に見せないため)。
- **続きの手掛かり**(`scroll-shade`。rgba(18, 21, 26, 0.12) / rgba(0, 0, 0, 0.55)): 横に流せる表と目次の端のぼかしだけ。

### Named Rules

**アクセントは押せるものの規則。** アクセントの青は、押せるもの・今いる場所(選ばれている、効いている状態を含む)・焦点にだけ使います。押せないもの(項目名、見出し、値、飾りの線)には使いません。項目名は薄墨です。

**描き分けの規則。** 記録 = 濃い塗り。推定 = 淡い塗り(`est-wash`)+ 細い線(`s2`)+ 幅のひげ + 「推定」の札。欠測 = 灰(`missing`)の斜線。どのグラフでもこの 3 つを崩しません。色だけにせず、塗りの濃さ・線・斜線・言葉でも見分けられるようにします(ハイコントラスト表示では、記録は塗り、推定は破線の枠になります)。系列の色を文字に付けません。棒の横の値と凡例の文字は墨です。

**状態色は印と言葉つきの規則。** 注意・良い・悪いの色は、印か言葉と一緒に出します。良否を表さない量(割合の帯、タスクの所要)には、状態色にも系列色にも見えない墨か淡墨を使います。

## Typography

**Display Font:** Segoe UI(続いて Yu Gothic UI、Hiragino Sans、Noto Sans JP、Meiryo、system-ui)
**Body Font:** 同じ
**Label/Mono Font:** Cascadia Mono(続いて Consolas、BIZ UDGothic、ui-monospace)

**Character:** 読む端末に入っている UI 用の書体をそのまま使います。Web フォントは読み込みません(レポートは 1 つの HTML で、ネットワーク無しで開くため)。書体で個性を出さず、数字の大きさの段で順位を付けます。太さは 400 と 600 の 2 つが基本です。

### Hierarchy

- **主役**(`hero`。`--fs-hero` 3.25rem、600、行の高さ 1.1、字間 -0.02em): 「効いているか」の比。1 画面に 1 つだけ。左の列が狭いときは列の幅に合わせて縮みます(`min(var(--fs-hero), 20cqi)`)。
- **指標**(`metric`。`--fs-metric` 1.75rem、600、行の高さ 1.2、字間 -0.01em): 指標カードの値。比を出さないときの主役の枠の「—」「未判定」もこの大きさに落とします。
- **欄の値**(`field`。`--fs-field` 1.375rem、600、行の高さ 1.25): 指標の格子の値、サイドバーの件数、対比の棒が無いときの AI の実働。主役の枠の費用の欄と llm-wiki の答えの値は 1 段小さい 1.125rem・600(主役の数字の近くで、指標の段と張り合わないように)。720px 以下の格子では 1 段小さい 1.125rem(`field-narrow`)。
- **ページの題**(`h1`。1.25rem、600): 静的ページの題。レポートの上の帯の製品名は 1rem です。
- **節の見出し**(`h2`。`--fs-h2` 1rem、600、行の高さ 1.3): 「効いているか」「規模と推移」など。
- **節の中の小見出し**(`subhead` 0.9375rem・600 と `h3` 0.875rem・600): 内訳の節の小見出しと、要点の群の題。対比の棒の横の値も 0.9375rem・600 です。
- **本文**(`body`。`--fs-body` 0.875rem、400、行の高さ 1.55): 本文とタブ。
- **表**(`table`。`--fs-table` 0.8125rem): 表の中身、ボタン、select、目次、節の説明文(90 字ほどで折り返す)。
- **補足**(`note`。`--fs-note` 0.75rem): 項目名、表の見出し、札、補足、上の帯の 1 行。
- **小さな札**(`micro`。0.6875rem): 「推定」の札(600)、月ごとの棒の下の期間、条件の数の印。
- **等幅**(`mono`。0.75rem): ID、パス、コマンド、ログ。

### Named Rules

**主役は 1 つの規則。** 主役の大きさの数字は 1 画面に 1 つだけです。ほかの数字は指標か欄の値の段に置きます。空の値(「—」「未判定」)は主役の大きさで見せません。

**大きな単独の数字は等幅にしない規則。** 主役と指標の数字には等幅数字(`tabular-nums`)を使いません。等幅数字は、表の数値の列と、縦に揃えて読む列(棒の横の値、軸の目盛り、件数)だけです。

**文節で折る規則。** 見出しと説明文は日本語の文節で折り返します(`word-break: auto-phrase`、見出しは `text-wrap: balance`)。数と単位の間、表の数値と見出しは折り返しません。

## Layout

- **上の帯:** 面の地に下 1px の枠線。左に製品名(1rem)と、生成日時・記録期間・集計対象をまとめた 1 行(0.75rem、薄墨。項目の途中では折り返さない)を、製品名の右から続けて流します(製品名の下に別の行を立てない。判定を取り込んだときの長い文でも帯を 2 行に抑え、最初の 1 画面の主役と指標を押し下げないため)。行の高さは整数の px です(タブの帯の上端を整数の位置にするため)。右に操作のボタン(サーバから開いた画面だけ)、出所の札、配色の切り替え。上下の余白は 12px。
- **768px 以上:** 左に幅 13em のサイドバー(スクロールしても残る)、右に本文の 2 列。列の間は 32px、左右の余白は 24px、本文の最大幅は 1360px(全体は 1360px + 13em + 32px)。一覧タブだけは幅の上限を外します。
- **サイドバー:** いちばん上に件数の枠(面。「表示中」の件数を欄の値の大きさで、その下に集計対象の件数、絞り込み中なら条件の数の印、幅いっぱいの「解除」)。その下に目次(群の題と節)。
- **768px 未満:** サイドバーは出さず、上に貼り付いた 1 行の帯にします。先頭にタブ 3 つ(切り替えと同じ形。流れずに留まる)、続いて今のタブの節(横に流れる。高さ 36px)、右端に件数と「解除」。
- **絞り込みの行:** 面にせず、地の上に置きます。項目名(0.75rem、薄墨)を上に、その下に高さ 32px の入力部品。間は縦 8px・横 12px。使う頻度の低い条件は「その他の条件」に畳み、開いた行の上だけ破線で区切ります。
- **タブ:** 絞り込みの行の下。下 1px の枠線の上に、概況・内訳・一覧のリンクを並べます。720px 以下では 3 つを等分の幅にします。
- **概況の並び:** 主役の枠「効いているか」(タブのすぐ下。上の間を 12px に詰める)→ どこで効くか(工程ごとの表)→ 何が効くか(群の表)→ 信じてよいか(確かさの表)→ 規模と推移(指標カード 4 枚。間 16px。900px 以下は 2 列、480px 以下は 1 列)→ プロジェクト上位と要点(1200px 以上で横に 5 : 7、それより狭ければ縦)→ 根拠の節。1440×900 の最初の 1 画面に、主役の枠の全部と「どこで効くか」の見出しが入ります(指標の 4 枚は 1 画面目から外れてよい)。
- **節:** 節の間は 32px。見出しは左、見出しの横の操作は右、説明文は次の行に幅いっぱい。見出しの下に線は引きません(面の枠線が区切りになります)。見出しと中身の間は 12px。
- **面の中の切り替え:** 主役の枠は面の幅 700px 以上で左に数字・右に棒(700〜1000px は 1 : 1 で費用の欄は 2 つの列の下に幅いっぱい、1000px 以上は 4 : 8 で費用の欄は右の列の棒の下)、費用の欄は置き場の幅が 26em 未満で 1 列(縦の線をやめて上の線で区切る)、対比の棒は 640px 以上で「名前・棒・値」の 3 列(それより狭いと「名前・値」の行の下に棒、その下に補足)、要点は面の幅 620px 以上で 2 列。どれも画面の幅ではなく、面の幅で切り替えます(コンテナクエリ)。
- **狭い幅(720px 以下):** 左右の余白は 12px、指標の格子は 2 列。
- **表:** 列の多い表は、表だけを横にスクロールさせます。ページの幅は広げません。続きがある側の端にぼかしが出ます。
- **押す的:** 24px 以上(ボタンと入力部品 32px、切り替え 28px、タブ 40px、目次 32px。狭い幅の目次は 36px)。小さな字のリンク(小見出しの横の「用語の説明」、棒の名前の中のリンク)とチェック欄は、ラベルや inline-flex で 24px 以上の的にします。

### 動き

動きは 2 つだけです。曲線と長さは変数で持ちます: `--ease-out`(cubic-bezier(0.16, 1, 0.3, 1)。すぐ動き出して、ゆっくり止まる)、`--dur-bar`(240ms)、`--dur-fast`(150ms)、`--bar-move`(`width var(--dur-bar) var(--ease-out)`)。

- 絞り込みで棒の長さが変わるとき(`--bar-move`。月ごとの棒は高さ、ひげは位置と幅に同じ長さと曲線)。
- 開閉の山形の向き(`--dur-fast`)。

`prefers-reduced-motion: reduce` では、動きと移り変わりをすべて止めます。

## Elevation & Depth

影は使いません。面は 1px の枠線(`rule`)で区切り、重なりは地・面・沈んだ面の 3 段の明るさで表します。上に貼り付く帯(目次の帯、処理の帯、サーバ停止の帯)も、影ではなく枠線で地と分けます。

影に見えるものは 2 つだけで、どちらも「浮き」ではありません。

- 横に流せる表と目次の、端のぼかし(`scroll-shade`。続きがあることの手掛かり)
- ダイアログの後ろを暗くする幕(rgba(14, 16, 20, 0.45))

### Named Rules

**枠線か影かの規則。** 面の輪郭は 1px の枠線だけで描きます。枠線と影を重ねません(輪郭が二重に見えるため)。カード・ボタン・ダイアログ・貼り付いた帯のどれにも、浮かせる影を付けません。

## Shapes

角は 3 段です。面(カード、表、指標の格子、ダイアログ、件数の枠)は 12px(`--r-card`)、部品(ボタン、切り替え、入力部品、目次の項目、「読み方」)は 8px(`--r-ctl`)、札は 6px(`--r-tag`)。グラフの棒は根元を直角にして、値の側の端だけ 4px 丸めます(`bar`。変数 `--r-bar`。月ごとの小さな棒とセルの中の棒は細いので、値の側だけ 2px の `bar-sm`(`--r-bar-sm`))。凡例の色の印は 12px の四角で、角 3px(`swatch`。`--r-swatch`)です。部品ごとに数を直書きせず、この変数で指定します。

線は 1px の実線が基本で、役で色を分けます。面の外枠と面の中の区切りは `rule`、ボタンと切り替えの枠は `rule-strong`、入力部品の枠は `control`。破線は、畳んである条件の行の上にだけ使います。

表は縦の線を引かず、行の下の線だけで区切ります。指標の格子は、1 枚の面を欄の間の 1px の線で区切ります。どちらも、外枠と中の線が重なって二重にならないように作っています(最後の行の線を引かない、はみ出た線を外枠で切り落とす)。

キーボードの焦点は、アクセントの 2px の枠を 2px 離して出します(角で切り落とされる部品では内側に描きます)。

## Components

### Buttons

- **既定のボタン**(`button`): 面の地に墨の文字、`rule-strong` の 1px の枠、角 8px、高さ 32px 以上、余白 4px 12px。カーソルを載せると沈んだ面の地になり、枠が `control` の色になります(`button-hover`)。
- **主ボタン**(`button-primary`): アクセントの地に `on-accent` の太字。その場の主な操作に使います(処理が済んだ帯の「再読み込み」、ダイアログの保存やダウンロードなど)。カーソルを載せると濃い青(`button-primary-hover`)。
- **無効**(`button-disabled`): 枠が `rule`、文字が淡墨、太さは 400 に戻します。
- **切り替え**(`segment`。配色、グラフの値、直近 30 / 90 日): `rule-strong` の枠と角 8px でひとまとめにしたボタンの並び。中の仕切りは `rule` の 1px。選ばれているものは淡いアクセントの地にアクセントの太字(`segment-pressed`)で、`aria-pressed` も付けます。濃い塗りにはしません。

### Chips

- **札**(`tag`): 沈んだ面の地、`rule-strong` の枠、薄墨の文字、角 6px。出所や状態を短く書きます(「対象: …」「読むだけ」など)。長いパスは折り返します。
- **注意の札**(`tag-warn`): 注意の色の枠と文字、注意の淡い地。
- **但し書きの札**(`chip`): 主役の枠の下の但し書き(偏り、入れていない推定、中央値)。沈んだ面の地に `rule` の枠。注意のものだけ、注意の色の三角の印(SVG)と、読み上げ用の「注意:」を付けます。
- **「推定」の札**(`est-tag`): 推定の値の名前の横に必ず付ける小さな札。枠は `s2`、文字は薄墨(系列の色を字に付けない)。
- **条件の数の印:** 淡いアクセントの地にアクセントの太字の数字。効いている絞り込みの条件の数を示します。

### Cards / Containers

- **カード**(`card`): 面の地、`rule` の 1px の枠、角 12px、余白 16px 20px(`--pad-card`)。影は付けません。面の中をさらに分けるときは、カードを重ねずに 1px の線で区切ります。
- **指標の格子**(`.fields` / `.field`): 角 12px の 1 枚の面を、欄の間の 1px の線で区切った格子(既定 4 列、720px 以下 2 列)。欄の左上に薄墨の小さな項目名、その下に欄の値、その下に淡墨の補足。集計明細のように、同じ重さの値を多く並べる所で使います。
  - **欄の値は短い言葉にする:** 欄の値には数か短い言葉だけを置き、説明は補足に回します(詳細ページの残存の欄の「比べる版」は「7 日後の版」、比べた時点や日数は補足)。どうしても短くできない名前(判定の分類・モデル名など)だけ、1 段小さい字(`.field > .v.small`。0.875rem・600、どこでも折り返す)にします。「記録なし」「—」は欄の値の大きさのまま、色だけ淡墨にします。
  - **続く面との間:** 欄の格子の次に表・カード・別の格子が続くときは、間を 16px(`--gap-grid`)空けます(`.fields + .table-scroll` など。くっついて 1 枚の面に見えないように)。
- **節の見出し**(`.section-head`): 見出しの下に線は引きません。右上に「読み方」の印か、見出しの横の操作を置きます。

### Inputs / Fields

- **select・日付・テキスト欄**(`select`): 面の地、`control` の 1px の枠、角 8px、高さ 32px 以上。カーソルを載せると枠がアクセントの色になります。無効のときは文字が淡墨、枠が `rule` になり、理由を横に書きます。
- **項目名:** 入力部品の上に、薄墨の小さな字で置きます(`label` 要素でつなぐ)。
- **チェックボックス・ラジオ:** 印はアクセントの色(`accent-color`)。ラベルの字の上でも押せます。

### Navigation

- **目次のナビ**(768px 以上のサイドバー): 群の題(0.75rem・600・薄墨。タブへのリンクで、今のタブはアクセントの字)の下に、節の項目を縦に並べます。項目は高さ 32px・角 8px の行(`toc-link`)で、カーソルを載せると沈んだ面の地、今いる節は淡いアクセントの地にアクセントの太字(`toc-link-current`)と `aria-current`。
- **目次の帯**(768px 未満): 上に貼り付いた 1 行。今いる節はアクセントの太字と 2px の下線。
- **タブ**(`tab`): 高さ 40px、0.875rem・500・薄墨のリンク。今のタブは墨の太字とアクセントの 2px の下線(`tab-current`。地は付けません)で、`aria-current="page"`。カーソルを載せると墨の字に `rule-strong` の下線。URL で開ける画面なので、ARIA の tablist ではなくリンクにしています。
- **絞り込み中の行:** プロジェクト上位と表で、絞り込みに使っている行は名前を太字にし(表は `select` の地も付けます)、名前の下に「絞り込み中(もう一度押すと解除)」と書きます。

### 主役の枠(効いているか)

1 枚のカード(`hero-card`。余白 16px 24px 12px)に、左に主役の数字、右に対比の棒、棒の下に費用の欄を置きます。単位は 2 つで、管理ツールのタスクの記録があり、比べられる完了タスク・そのうち実働の記録がそろったタスク・そのタスクに数えるセッション(推定と実働の記録の両方があるもの。重ならない数)がどれも下限以上ならタスク単位、そうでなければセッション単位です(枠の `data-mode`)。セッション単位のときは、見出しの下に 1 文(タスクの XML の設定の案内か、比べられる完了タスクの件数・下限・理由。0.8125rem・薄墨)を置きます。

- **タスク単位:** 左は項目名「推定人手工数 ÷ AI の実働」(セッション単位と同じ言葉。用語の説明へのリンク)、主役の数字(「約」)、幅(0.875rem・600・薄墨。そろえられないときは同じ場所に淡墨の 0.75rem で「幅は出していません(理由)」)、どのタスクの比かの 1 文、推定人手 1 時間あたりの費用、限定の文、「タスクの値は集計したときのもので、上の絞り込みに従いません」(墨。畳まない)。右はセッション単位と同じ 2 本の棒(人手でやった場合 = 淡い塗りと線と「推定」の札と幅のひげ、AI の実働 = `s1`)と、その下に比に入れない参考の 1 行(0.75rem・薄墨。「参考: タスクの所要(開始〜完了の経過。待ち・並行を含み、工数ではない)」と墨の値。棒にはしない)、「比べられる完了タスク n 件 / 紐づいたタスク m 件」と「タスクごとの値 →」。
- **推定人手 1 時間あたりの費用**(`.hero-per`。どちらの単位でも左の列): 主役の数字の下、限定の文の前に、上の 1px の線で区切って、薄墨の 0.75rem の項目名と 1.125rem・600 の値を 1 行に、その下に淡墨の 0.75rem で母集団(比の母集団)と件数・下限。人件費の単価と比べる物差しなので、主役の近くに置きます。
- **費用の欄**(`.facts`。どちらの単位でも): 棒の下に上の 1px の線で区切り、欄の間は縦の 1px の線(カードを入れ子にしない)。欄は薄墨の小さな項目名・1.125rem・600 の値・淡墨の補足の 3 段で、「AI の費用(定価換算の目安)」(用語の説明へのリンク。値は「$123.45」、補足に「AIU の記録がある k / n セッション分」。k < n なら、その下に注意の三角と「記録が一部だけなので、実際より少なく出ます」を `warn` の色で)、タスク単位のときは別々の名前の 2 欄(「成果の扱い(LLM の判定): 直し・不採用の割合」と「AI の変更の残存(VCS の記録。まとまり)」。1 つの点数にせず、「品質」などの良し悪しの語で括らない)。下に淡墨の 1 行「費用は 1 AIU = 1 AI クレジット($0.01)とみなした目安です。…請求額ではありません」と、右端に「数字の確かさは 信じてよいか →」(0.8125rem のリンク)。値が出ないときは値の段に淡墨の「—」「記録なし」と、補足に件数と下限。
- **人で絞っているとき:** 見出しの下に墨の 1 文「人で絞っています。このレポートは人の評価には使いません(作業や設定の比べ方に使ってください)」(0.8125rem)。
- **左(セッション単位):** 薄墨の小さな項目名「推定人手工数 ÷ AI の実働」(用語の説明へのリンク)、主役の数字、その下に幅(0.875rem・600・薄墨)と、その下にどのセッションの比かの 1 文(「合計に入れた推定 n 件で比べています」など。0.8125rem・400・44 字ほどで折り返す。大きな数字だけを読む人が全体の比と受け取らないように)、限定の文(0.8125rem・薄墨・44 字ほどで折り返す)、判定の出所(各判定の記録から数えた出所ごとの件数。0.75rem・淡墨)。
- **右:** 「名前・棒・値」の行を 2 本。人手でやった場合 = 淡い橙の塗りに `s2` の細い線、幅のひげ(低い側から高い側までの細い横線と、両端の短い縦線)、名前の横に「推定」の札。AI の実働 = `s1` の濃い塗り。棒の高さは 20px、根元は直角で値の側だけ 4px 丸めます(`bar-recorded`・`bar-estimate`)。値は墨の 0.9375rem・600 で、横に淡墨の補足(人手は幅、AI の実働は「2 本とも、推定と実働の記録がある k セッションの合計」と母集団)。0 より大きい値は、どれだけ小さくても 2px は描きます。
- **時間の書き方:** 1 時間以上は「n 時間」、1 時間未満は表や指標と同じ分・秒(「9分」「8秒」)。同じ物差しで並べた相手が 1 時間以上なら、1 時間未満の値に時間を括弧で添えます(「9分(0.15 時間)」)。1 時間の境目は丸めた後の値で決めます(60 分に丸まる値は「1 時間」)。プロジェクト上位・タスクの組・「AI 投入量 vs 推定人手工数」の欄と表・詳細ページの対比の棒も同じ書き方です(比と並べる時間を、場所によって「37.1 時間」と「37時間6分」に書き分けない)。指標カードの実働時間は「表示中 n 件の合計」と書き、主役の枠(判定済みのセッションだけ)と母集団が違うことを言葉で分けます。
- **推定が覆う範囲:** 棒の下に、高さ 8px の細い帯(`rule` の地に `rule-strong` の枠、塗りは薄墨)と「判定済み n / m セッション」、続けて「実働では a / b 時間(x%)」(判定済みのセッションの実働 ÷ 表示中のセッションの実働。実働の記録が無いセッションはどちらにも入れない)。割合であって系列ではないので、青も橙も使いません。
- **タスクの組(前の版):** セッション単位の枠の下段に並べていたタスクの 3 本の棒は、タスク単位のときの主役の棒に上げ、その後タスクの所要を比に入れない参考の行に下げました(所要は待ち・並行を含む経過で、推定人手工数と次元が違うため)。セッション単位の枠にはタスクの棒を出しません。
- **推定が無いとき:** 主役の数字の場所に、指標の大きさの淡墨で「未判定」か「—」を出し、右には AI の実働の合計だけを出します。対比の棒は描きません。
- **動き:** 絞り込みで棒の長さが変わるときだけ、幅を `--bar-move` で動かします。`prefers-reduced-motion` では止めます。

**比は「約」と幅の規則。** 推定の比は「約 12 倍」のように「約」を付け、すぐ下に「幅 約 8〜20 倍」と幅を並べます(数字は架空の例)。10 以上は整数、10 未満は小数 1 桁までで、それより細かい桁は出しません。0.1 未満は「約 0 倍」とせず「0.1 倍未満」と書きます。比の分子と分母は同じセッション(合計に入れた推定と実働の記録の両方があるもの)で数え、比・比の幅・対比の棒と同じ行や同じ棒に、母集団の違う値(合計に入れた推定全体の合計など)を並べません。その件数が下限に届かなければ、比は出さずに「—」と、件数と下限を書いた 1 文を出します(下限は実行時に既存の定数で決まります。この文書に数字は固定しません)。限定の文(LLM の推定で実測ではないこと、削減量そのものではなく目安であること)は、数字のすぐ下に置きます。畳んだ先には送りません。

### 4 つの問いの残りの 3 節

- **どこで効くか**(`PhaseValue.svelte`): 判定があれば先に小見出し(`.sub-h`)と「普段の工程ごとの採用」の表(効果の信号)、無ければ先頭に判定の案内の 1 文(`.note`)。続いて小見出し「どこで動き、どこで詰まるか」と工程ごとの表(`table.ledger`)。実働の列は、値の右に淡墨の割合、値の下に全体に占める割合の細い棒(高さ 4px、`grid` の地に淡墨の塗り、値の側だけ角 2px。割合なので系列の色を使わない)。費用の列は「$12.34」と下に「記録あり n / m 依頼」(合計の行は「依頼に割り振れた分(記録のある n / m 依頼)」)。割合の列は値の下に分子 / 分母。表の下に、依頼に割り振れた費用とセッション全体の費用の違いの 1 文(`.note`)。最後に「詳しくは 工程と詰まり →」。
- **何が効くか**(`SettingValue.svelte`): 見出しの下に、llm-wiki の答えの面(1 枚の面を縦の 1px の線で「記録」と「LLM の見立て」の 2 欄に分ける。欄の作りは費用の欄と同じ 3 段で、値の段は大きな字の横に墨の 0.8125rem・600 の 1 文(記録の欄は差があるかの読み。差があれば墨の小さな四角の印つき。LLM の見立ての欄は分母「延べ n 件」))。続いて軸の切り替え(`.seg`。`aria-pressed`)と「工程」の select(項目名つき)とその下の状態の行(`role=status`。選んだ工程が 0 件になって「すべて」に戻したとき)、墨の 1 文「差は相関で、…群が多いと、偶然の差も出ます。…」と「比べる →」(畳まない)、群の表。表の列見出しは短く(全文は `title` と「読み方」)、群の名前の下に「比べる →」(押すと「比べる」の節をその条件で開く。A と B が同じになる組には出さない)。差の列は、幅が 0 をまたがなければ値の下に墨の小さな四角の印と「差あり(相関)」(0.6875rem・600。良否の色は付けない)。判断に使える列(手戻りなし・人手 ÷ 実働・採用率)の値が 1 つも出ない群は、実働・費用の平均が出ていても、表の下の `details`「件数が下限に届かない群 n 件」に同じ列の表で畳む(「使った / 使わなかった」の組は割らず、使った側に値が出ないときに組ごと畳む)。「使った / 使わなかった」の組は、使わなかった行の名前を淡墨にし、組の最後の行の下を `rule-strong` の線にして組を見せる。AI の変更の残存の列は置かず、照合してあれば表の下に「AI の変更の残存を条件で比べるには 比べる →」。
- **信じてよいか**(`TrustPanel.svelte`): 項目・値・補足の 3 列の表。タスク単位が主役のときは、先頭の行をタスクの母集団にする。良し悪しの色は付けず、下限に届かない・比を出していない・記録が一部だけのものだけ、注意の三角(SVG)と言葉を `warn` の色で添える(読み上げは「注意:」。AIU の記録が一部だけのときは値の段に)。

### 指標カードと月ごとの小さな棒

指標カード(`metric-card`。余白 14px 18px 12px)は 4 枚(セッション・実働時間・AI 使用量・摩擦)。上から、薄墨の項目名、指標の大きさの値、淡墨の補足 1 行、月ごとの小さな棒。棒はカードの下端にそろえます。

月ごとの小さな棒は、高さ 32px、棒の間 2px、根元に `axis` の 1px の線。直近 12 か月までで、過去の月は淡墨(`ink-3`。欠測の灰と違う、系列でない記録の色)、最後の月だけ `s1` の青。記録の無い月は棒を描かず、根元に灰の斜線の短い印(高さ 4px)を置いて 0 と分けます。月が 2 つ未満なら何も描きません。棒の下に期間を 0.6875rem の淡墨で書き、同じ値を「月別の値を表で見る」でも出します。記録期間の最後の日が月の途中なら、期間の横に「(11 月は 23 日まで)」と添え、表の最後の行にも同じ印を付けます(途中までの月の棒を、ほかの月と同じ長さの期間に見せない)。

### プロジェクト上位

1 枚のカードに上位 5 件を並べます。行は「名前(押すと絞り込むリンク)・値」の下に、高さ 8px の棒を置き、行の間は `rule` の 1px の線。判定があれば、推定(淡い塗りと線とひげ)と AI の実働(濃い青)の 2 本を、主役の枠と同じ母集団(推定と実働の記録の両方があるセッション)で全行同じ物差しに並べ、見出しの下に凡例(色の印 + 言葉 + 「推定」の札)を出します。判定が無ければ実働の 1 本だけです。値は墨の 0.75rem。下に「表で見る」と「すべてのプロジェクトを見る」。

### 表(`table.ledger`)

面の地に `rule` の外枠、角 12px。縦の線は引かず、行の下の 1px の線だけで区切ります。見出しは沈んだ面の地に薄墨の 0.75rem・600 で、下だけ `rule-strong`(`ledger-head`)。セルの余白は 8px 12px(`ledger-cell`)。数値の列は右寄せの等幅数字で折り返しません。合計の行は上に `rule-strong` の線。行にホバーの地は付けません(押せない行が押せるように見えるため)。列見出しを押すと並べ替えられ、今の並びは三角の印(SVG)と `aria-sort` で示します。印は並べている列にだけ出し、ほかの列は見出しにカーソルか焦点があるときだけ淡く出します。記録の無いセルは淡墨の「記録なし」です(指標の格子の欄の値の中では、値と同じ大きさで色だけ淡墨)。行の見出し(左端の名前)はふつうの太さ(400)で、ブラウザの既定の太字にしません。

- **群の見出し:** 2 段の見出しで列をまとめる見出し(「最初のトークンまで」など)は、群の幅から両端を 12px 空けた `rule-strong` の線を見出しの下に引き、群と群の間で線を切って範囲を見せます。群に入らない列の見出しは下の段にそろえます。
- **箱の中の表:** カードや箱の中に置く表は外枠を持ちません(`.table-scroll.bare`。枠の中に枠を入れて入れ子に見せない)。
- **貼り付く見出し:** 行の多い表(セッション一覧)は、表の枠の高さを画面の高さ(上の固定の帯を除く)までにして枠の中で縦にも流し、見出しを枠の上に貼り付けます(`.table-scroll.sticky-head`)。横に流す枠の中では、ページに貼り付けられないため。
- **セルの中の棒:** 列の多い表(プロジェクト別)では、並べ替えている数の列にだけ、値の下に高さ 4px の棒を添えます(`cell-bar`。全行で同じ物差し、値の側だけ角 2px。推定人手工数は淡い塗りと線)。日時・名前・割合の列では出しません。
- **詰めた表:** 列の多い表は、セルの左右の余白を 8px にし、値の下の補足を折り返して、1440px の画面で横に流さずに収めます。
- **表のすぐ下の小見出し**(`.sub-h`): 上の表との間を 28px 空けます(下は 8px)。前の表の続きに見えないように。

### 「読み方」(`details.explain`)

節の説明の続きを畳む部品です。印は見出しの行の右上に置く小さなボタン(`explain-summary`。丸に i の印と山形の印はどちらも SVG、アクセントの 0.75rem、高さ 28px、角 8px)。カーソルを載せると沈んだ面の地、開くと淡いアクセントの地になり、山形が上を向きます(150ms)。開いた中身は、説明文の下に幅いっぱいで出る、沈んだ面の地に `rule` の枠・角 8px の注記です(`explain-body`)。カードの中で開くときは、枠と角と地をやめ、上の細い線と字だけにします(カードの中のカードに見せない)。読み上げでは「〈節の名前〉の読み方」と読ませます。

各節の説明は、見出しの下に最初の 1 文だけを見せ、続き(数え方・列の読み方)をここに畳みます。比べ方・相関の但し書き(差がそのまま効果とは限らない、人の良し悪しの比較には使えない)と、記録の欠けで数えていないものの断りは、畳まずに見せます。

### 表ビュー(`details.tableview`)

グラフと同じ値を表で読むための畳み込みです。印はアクセントの 0.8125rem の文字と開閉の山形(閉じると右向き、開くと下向き。ブラウザの三角 ▶ は消す。`summary.disc`)で、カーソルを載せると下線。開くと、横に流せる枠に入った表が出ます。棒にカーソルを載せないと読めない値は、必ずここでも読めるようにします。

### 帯

- **サーバ停止の帯**(`down-band`): 本文の上に貼り付く 1 行。注意の淡い地に下 1px の注意の色の線、墨の文字。閲覧はそのままできることを文で書きます。
- **処理の帯**(`job-band`): 本文の上の、角 12px の面(`rule-strong` の枠)。実行中と完了は面の地で上に貼り付き、完了には主ボタンの「再読み込み」を出します。失敗と中止は注意の淡い地と注意の色の枠(`job-band-warn`)で、ログを開くので貼り付けません。状態は必ず文で書きます。

### アイコン(`Icon`)

字の記号(→ ↗ × ✓ ▶)の代わりに使う小さなインラインの SVG です。atlas.html は `Icon.svelte`、静的ページは Rust の `icons.rs` が同じ形を持ちます。どれも 1em の大きさ・線 1.5・`currentColor`・`aria-hidden`(`svg.icon`)で、意味は横の言葉か aria-label が持ちます。

- **右矢印**(`arrow-right`): 先へ進むリンクの言葉の後ろ(「すべてのプロジェクトを見る」など。`.trail` で 0.3em 空ける)。
- **別のウィンドウ**(`external`): 新しいタブ・別のウィンドウで開くリンク。読み上げ用の「(別のウィンドウで開きます)」を必ず添えます。
- **閉じる / 外す**(`close`): ダイアログの題の横の閉じる、条件を外す札。
- **済み**(`check`): 判定済みの印。横に「済み」の言葉を必ず置きます。
- **山形**(`chevron`): 開閉の印(「読み方」は下向き → 開くと上向き、表ビューなどの `summary.disc` は右向き → 開くと下向き)。
- **注意の三角**(`warn`): 注意の枠と、失敗・中止の処理の帯。

### ダイアログ(`dialog.dlg`)

判定する… / 設定… / 別のフォルダを開く… は同じ形です。角 12px の面(`dialog`。`rule-strong` の枠、影なし、後ろに幕)に、上から次の 3 段を置きます。

- **題の行**(`.dlg-head`): 題(1rem・600)と、右に印だけの閉じる(32px。読み上げは「閉じる」)。下 1px の線。本文を流しても見えたままです。
- **本文**(`.dlg-body`): 余白 14px 20px 18px。中だけが縦に流れ、端まで流しても後ろのページは動きません。
- **下の操作の行**(`.dlg-foot`): 右寄せ、上 1px の線。「閉じる」と、あればその場の主な操作。主ボタン(`.btn.primary`)は 1 つまでで、手順のあるダイアログ(判定)では、次に押すもの 1 つだけを主ボタンにします(作る → ダウンロード → 反映する)。

幅は 44rem まで(判定は 42rem)、480px 以下の画面では画面の幅 − 16px で、左右の余白を 16px に詰めます。初期の焦点は題の横の閉じるで、Esc でも閉じ、閉じたら開いたボタンへ焦点を戻します。手順の番号の丸い印は、判定の手順だけに使います。ファイルを選ぶ欄のボタンは `.btn` と同じ見た目にします(ブラウザの既定の灰のボタンにしない)。

### 注意の枠(`.callout.warn`)

ダイアログの中の注意(渡してよい相手か確かめる、共有の設定を書き換える)。注意の淡い地に注意の色の 1px の枠、角 8px、余白 10px 12px、墨の 0.8125rem の文に、左に注意の三角(注意の色)と、文の頭に注意の色の太字の「注意」を置きます(色だけに頼らない)。

### 詳細ページの指標カードと対比の棒

詳細ページ(`detail.css`)も、概況と同じ形の指標カード(`.metric`)と対比の棒(`.bars` / `.bar.est` / `.whisker`)を持ちます。値・色・角・描き分けは概況と同じ決まりに従います。

### 残っていること

- 指標カードと対比の棒の CSS が、概況(Svelte の部品)と詳細ページ(`detail.css`)の 2 か所にあります(同じ値を両方で直す必要があります)。
- 棒の長さの動きは `width` を動かしています(`transform` にはしていません)。
- 狭い幅では、上の固定の帯のタブと本文のタブが 2 組並びます(作りどおり)。

## Do's and Don'ts

### Do:

- **Do** 最初の 1 画面の主役を 1 つにする。主役の大きさ(`--fs-hero`)の数字は 1 画面に 1 つだけ。
- **Do** 色は CSS 変数(`--accent`、`--ink-2`、`--s1` など)で指定し、ライトとダークの両方で確かめる。
- **Do** 記録は濃い塗り、推定は淡い塗りと細い線と幅のひげと「推定」の札、欠測は灰の斜線で描く。
- **Do** 推定の比は「約」と幅で出し、限定の文を数字のすぐ下に置く。件数が下限に届かなければ「—」と理由を出す。
- **Do** 記録が無い値は「記録なし」か「—」にして、0 と区別する。
- **Do** 面は 1px の枠線で区切り、角は `--r-card`(12px)・`--r-ctl`(8px)・`--r-tag`(6px)から選ぶ。
- **Do** 説明は見出しの下に 1 文だけ見せ、続きは「読み方」に畳む。
- **Do** グラフと同じ値を表でも読めるようにする(「表で見る」)。
- **Do** 表の数値の列と、縦に揃えて読む列は、右寄せ・等幅数字・桁区切りにする。
- **Do** 押せるものは 24px 以上の的にし、キーボードで操作できるようにする。アイコンはインラインの SVG(`Icon` の 6 つの形)で描く。
- **Do** 同じ量は同じ書き方で出す(1 時間未満は分・秒)。母集団が違う値には、どのセッションの値かを言葉で添える。
- **Do** ダイアログは題の行・中だけ流れる本文・下の操作の行の形にし、主ボタンは 1 つまでにする。

### Don't:

- **Don't** 緑の罫線で欄を仕切る帳票の見た目に戻さない。角を直角にしない。
- **Don't** アクセントの青を、押せないもの(項目名、見出し、値、飾りの線)に使わない。項目名をアクセント色にしない。
- **Don't** 影を付けない。枠線と影を重ねない。
- **Don't** カードの中にカードを入れ子にしない。面の中の区切りは 1px の線にする。
- **Don't** 色付きの太い左線で、行やカードを目立たせない。
- **Don't** 表の行にホバーの地を付けない(押せない行が押せるように見えるため)。
- **Don't** 見出しの上に小さな札(英字の小見出しや分類の札)を載せない。
- **Don't** 字の記号や絵文字(→ ↗ × ✓ ▶)をアイコンの代わりにしない。
- **Don't** 記録の棒を欠測の灰で塗らない(欠測の灰は斜線と組にして、記録の無い所だけに使う)。
- **Don't** 系列の色を文字に付けない。グラフの系列色を、グラフと関係のない部品(ボタン・入力部品・面の枠線)に使わない。
- **Don't** 色だけで状態や系列を区別させない。
- **Don't** 主役と指標の大きな数字を等幅数字にしない。
- **Don't** 推定の比を、幅と限定の文なしで出さない。件数が下限に届かない比を出さない。
- **Don't** Web フォントや外部の画像を読み込まない(レポートは 1 つの HTML で、`file://` でも開く)。
- **Don't** 記録が無いことを空欄や 0 で隠さない。
