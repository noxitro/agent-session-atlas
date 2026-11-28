<script lang="ts">
  import type { Snippet } from 'svelte';

  // 説明の続き(「読み方」)。節の見出しの下には最初の 1 文だけを見せ、残りはここに畳む(見た目は base.css の details.explain)。
  // 見出しの行(.section-head.explained)の中に置くと、印は見出しの行の右に、中身は説明文の下に幅いっぱいで出る。inline は節の中に置くとき。
  // of は節の名前。同じ「読み方」の印がページに並ぶので、読み上げではどの節のものかを添える
  let { children, testid, of = '', inline = false }: { children: Snippet; testid?: string; of?: string; inline?: boolean } = $props();
</script>

<details class="explain" class:inline data-testid={testid}>
  <summary
    ><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false"
      ><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.4" /><path d="M8 7.2v4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /><circle cx="8" cy="4.9" r="0.95" fill="currentColor" /></svg
    >{#if of}<span class="sr-only">{of}の</span>{/if}読み方<svg class="chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false"
      ><path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" /></svg
    ></summary
  >
  <div class="explain-body">{@render children()}</div>
</details>
