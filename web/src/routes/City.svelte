<script lang="ts">
  import basemap from '../dtla-basemap.svg';
  import { MAP_FRAME } from '../downtownMap';

  let { mobile = false, hidden = false, crop }: { mobile?: boolean; hidden?: boolean; crop?: string } = $props();
  const viewBox = $derived(
    mobile
      ? `${MAP_FRAME.mobileX} 0 ${MAP_FRAME.mobileWidth} ${Math.round(MAP_FRAME.mobileWidth * MAP_FRAME.mobileAspect)}`
      : `0 0 ${MAP_FRAME.desktopWidth} ${MAP_FRAME.desktopHeight}`,
  );
</script>

<!-- The street geometry is one cached file, drawn here by reference. It reaches the browser once
     and is in neither the page's HTML nor its scripts. -->
<svg class="city" aria-hidden="true" viewBox={crop ?? viewBox} preserveAspectRatio="xMidYMid slice" style:display={hidden ? 'none' : undefined}>
  <g class="streets">
    <rect x="-120" y="-160" width="1240" height="1140" fill="#f5f5f2"/>
    <use href="{basemap}#park" fill="#e2eee0"/>
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <use href="{basemap}#waterway" stroke="#f5f5f2" stroke-width="11"/>
      <use href="{basemap}#waterway" stroke="#c8dfee" stroke-width="7"/>
    </g>
    <use href="{basemap}#water" fill="#c8dfee"/>
    <!-- Draw casings before fills so bridge/surface joins stay completely seamless -->
    <g fill="none" stroke-linecap="round" stroke-linejoin="round">
      <use href="{basemap}#minor" stroke="#e6e8ea" stroke-width="1.35"/>
      <use href="{basemap}#major" stroke="#d7dbde" stroke-width="5.2"/>
      <use class="osm-major" href="{basemap}#major" stroke="#ffffff" stroke-width="3.4"/>
      <use href="{basemap}#ramp" stroke="#cfd4d8" stroke-width="4.4"/>
      <use href="{basemap}#ramp" stroke="#ffffff" stroke-width="2.6"/>
      <use href="{basemap}#motorway" stroke="#c7cdd2" stroke-width="8.2"/>
      <use href="{basemap}#bridgeMotorway" stroke="#c7cdd2" stroke-width="8.2"/>
      <use href="{basemap}#motorway" stroke="#ffffff" stroke-width="5.6"/>
      <use href="{basemap}#bridgeMotorway" stroke="#ffffff" stroke-width="5.6"/>
      <use href="{basemap}#motorway" stroke="#e3e6e8" stroke-width="1"/>
      <use href="{basemap}#bridgeMotorway" stroke="#e3e6e8" stroke-width="1"/>
      <!-- Surface-street overpasses (Olympic/6th/7th over I-110, 1st/4th/6th over LA River) sit above depressed freeways & river -->
      <use href="{basemap}#bridgeMajor" stroke="#d3d8dc" stroke-width="5.2"/>
      <use class="osm-major" href="{basemap}#bridgeMajor" stroke="#ffffff" stroke-width="3.4"/>
    </g>
  </g>
</svg>
