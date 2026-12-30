<script lang="ts">
  let {color}:{color:string}=$props();
</script>
<rect x="-12" y="-27" width="24" height="54" rx="8" fill="white"/>
<rect x="-9" y="-24" width="18" height="48" rx="5.5" fill={color}/>
<rect x="-7" y="-20" width="14" height="8" rx="3"/>
<circle cx="-5.5" cy="-22" r="1.5" fill="white"/>
<circle cx="5.5" cy="-22" r="1.5" fill="white"/>
<rect x="-5.5" y="-6" width="11" height="14" rx="2.5" fill="white" opacity=".34"/>
<rect x="-6" y="16" width="12" height="4" rx="1.5" opacity=".32"/>
