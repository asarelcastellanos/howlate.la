<script lang="ts">
  let { color, dark = false }: { color:string; dark?:boolean } = $props();
</script>

<rect x="-14" y="-38" width="28" height="76" rx="12" fill="white"/>
<rect x="-11" y="-35" width="22" height="70" rx="9" fill={color}/>
<rect x="-11" y="-2" width="22" height="4" opacity=".35"/>
<g fill={dark ? '#1c2025' : 'white'} opacity=".24">
  <rect x="-6" y="-18" width="12" height="12" rx="3"/>
  <rect x="-6" y="6" width="12" height="12" rx="3"/>
</g>
<rect x="-8" y="-31" width="16" height="9" rx="4"/>
<circle cx="-5.5" cy="-33" r="1.7" fill="white"/>
<circle cx="5.5" cy="-33" r="1.7" fill="white"/>
<rect x="-7" y="26" width="14" height="5" rx="2.5" opacity=".55"/>
