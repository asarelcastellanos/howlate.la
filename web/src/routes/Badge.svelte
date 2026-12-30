<script lang="ts">
  import { badgeColor, darkBadgeInk } from '../badge';
  let { r }: {r:{line:string;rail:boolean;color:string}} = $props();
</script>
  <b aria-hidden="true" class={['line-badge', {rail:r.rail, combined:r.line.includes('/'), dark:darkBadgeInk(r.line)}]}
    style:--badge={badgeColor(r.color)}>{r.line}</b>
