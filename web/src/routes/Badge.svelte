<script lang="ts">
  let { r, contrast=false }: {contrast?:boolean;r:{line:string;rail:boolean;color:string}} = $props();
</script>
  <b aria-hidden="true" class={['line-badge', {rail:r.rail, combined:r.line.includes('/'), dark:r.rail ? ['C','E','K'].includes(r.line) : r.line === 'J' || contrast}]}
    style:--badge={r.color}>{r.line}</b>
