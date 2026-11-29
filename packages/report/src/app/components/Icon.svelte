<script lang="ts" module>
  /** アイコンの名前。右矢印(リンクの先へ進む)・別のウィンドウ・閉じる / 外す・済み(横に「済み」の言葉を必ず置く)・開閉の山形・注意の三角・別のページ(目次の付録など、同じウィンドウで別のページを開くリンク) */
  export type IconName = 'arrow-right' | 'external' | 'close' | 'check' | 'chevron' | 'warn' | 'page';
</script>

<script lang="ts">
  // 字の記号(→ ↗ × ▶)の代わりに使う小さなアイコン(DESIGN.md の「字の記号をアイコンの代わりにしない」)。
  // どれも 1em の大きさ・線 1.5・currentColor で、読み上げには出さない(意味は隣の言葉か、ボタンの aria-label が持つ)。
  // 形は静的ページ(Rust の側)でも同じものを使う。見た目の大きさと揃え方は base.css の svg.icon
  let { name, class: cls = '' }: { name: IconName; class?: string } = $props();
</script>

<!-- 山形は「読み方」の印と同じ形(viewBox 10)。ほかは viewBox 12 -->
{#if name === 'chevron'}
  <svg class="icon chev {cls}" width="1em" height="1em" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M2 3.5 5 6.5 8 3.5" /></svg>
{:else if name === 'warn'}
  <svg class="icon {cls}" width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M8 1.8 15 14H1z" /><path d="M8 6.2v3.6" /><circle cx="8" cy="11.8" r="0.9" fill="currentColor" stroke="none" /></svg>
{:else}
  <svg class="icon {cls}" width="1em" height="1em" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"
    >{#if name === 'arrow-right'}<path d="M2 6h8M7 3l3 3-3 3" />{:else if name === 'external'}<path d="M5 2.5H2.5v7h7V7M7 2.5h2.5V5M9.5 2.5 5.5 6.5" />{:else if name === 'check'}<path d="M2.5 6.5 5 9l4.5-6" />{:else if name === 'page'}<path d="M3 1.5h4l2.5 2.5v6.5h-6.5zM7 1.5V4h2.5" />{:else}<path d="M3 3l6 6M9 3 3 9" />{/if}</svg
  >
{/if}
