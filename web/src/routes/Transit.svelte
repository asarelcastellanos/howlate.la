<script lang="ts">
  import { Pause, Play } from '@lucide/svelte';
  import { buildLoopKeyframes } from '../loop';
  import { BUS_POINTS, DTLA_STATIONS, MAP_FRAME, RAIL_POINTS } from '../downtownMap';

  import { busColor } from '../busColor';
  let { paused = $bindable(false), reduced, mobile, active = true }: { paused?: boolean; reduced: boolean; mobile: boolean; active?: boolean } = $props();

  let inView = $state(true);
  let width = $state(0);
  let height = $state(0);

  type Pt = [number, number];

  function offsetPolyline(pts: readonly Pt[], dist: number | ((index: number) => number)): Pt[] {
    if (pts.length < 2) return pts.map(([x, y]) => [x, y]);
    const getDist = typeof dist === 'function' ? dist : () => dist;
    return pts.map((p, i) => {
      const d = getDist(i);
      if (!d) return [p[0], p[1]];
      const a = pts[i - 1] ?? p;
      const b = pts[i + 1] ?? p;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      return [p[0] - (dy / len) * d, p[1] + (dx / len) * d];
    });
  }

  // Round every interior vertex with its own corner radius so hero bends stay wide
  // and geometric while real map tracks stay crisp along downtown streets.
  function roundedWithRadii(points: readonly Pt[], radii: readonly number[]): string {
    if (points.length < 2) return '';
    let d = `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}`;
    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const next = points[i + 1];
      const d1 = Math.hypot(prev[0] - curr[0], prev[1] - curr[1]);
      const d2 = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
      if (d1 < 0.01 || d2 < 0.01) continue;
      const r = radii[i] ?? 6;
      const trim = Math.min(r, d1 * 0.45, d2 * 0.45);
      const ax = curr[0] + ((prev[0] - curr[0]) * trim) / d1;
      const ay = curr[1] + ((prev[1] - curr[1]) * trim) / d1;
      const bx = curr[0] + ((next[0] - curr[0]) * trim) / d2;
      const by = curr[1] + ((next[1] - curr[1]) * trim) / d2;
      d += ` L${ax.toFixed(1)} ${ay.toFixed(1)} Q${curr[0].toFixed(1)} ${curr[1].toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
    }
    const last = points[points.length - 1];
    return d + ` L${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
  }

  function rounded(points: readonly Pt[], radius: number): string {
    return roundedWithRadii(points, points.map(() => radius));
  }

  // Smooth real-world track polylines with subtle corner rounding so bends look crisp.
  function smoothTrack(points: readonly Pt[], cornerRadius = 6): string {
    return rounded(points, cornerRadius);
  }

  // Exact polyline path for real OSM streets (no corner cutting so buses stay dead-center).
  function polylinePath(points: readonly Pt[]): string {
    if (points.length < 2) return '';
    return `M${points[0][0].toFixed(1)} ${points[0][1].toFixed(1)}` +
      points.slice(1).map(([px, py]) => ` L${px.toFixed(1)} ${py.toFixed(1)}`).join('');
  }

  function paths(w: number, h: number, small: boolean) {
    if (!w || !h) return [];
    const x = (n: number) => (n * w) / 1000;
    const y = (n: number) => (n * h) / 680;
    const vbX = small ? MAP_FRAME.mobileX : 0;
    const vbW = small ? MAP_FRAME.mobileWidth : MAP_FRAME.desktopWidth;
    const s = w / vbW;
    const mapPt = ([mx, my]: readonly [number, number]): Pt => [(mx - vbX) * s, h + my * s];
    const lane = small ? 3.5 : 4.2;

    // Real map tracks projected to exact screen pixels.
    // On desktop, trim the invisible southern tail below the 580px frame so A & E cruise at the
    // same calm speed as B & D instead of racing across offscreen track.
    const yLimit = small ? 960 : 620;
    const rawBD = RAIL_POINTS.BD.map(mapPt);
    const trimmedA: readonly (readonly [number, number])[] = small
      ? RAIL_POINTS.A
      : RAIL_POINTS.A.filter(([, my], idx, arr) => my <= yLimit || (idx > 0 && arr[idx - 1][1] <= yLimit));
    const trimmedE: readonly (readonly [number, number])[] = small
      ? RAIL_POINTS.E
      : RAIL_POINTS.E.filter(([, my], idx, arr) => my <= yLimit || (idx + 1 < arr.length && arr[idx + 1][1] <= yLimit));
    const rawA = trimmedA.map(mapPt);
    const rawE = trimmedE.map(mapPt);

    // Parallel offsets for shared Downtown corridors:
    // - B (Red) & D (Purple) both travel W->E through DTLA and converge cleanly into Union Station
    //   from the northwest so neither crosses east of the A Line.
    // - A (Blue) is solo north of Little Tokyo (centered dead-on Union Station) and offsets +lane
    //   along the shared Regional Connector; E (Gold) travels S->N so +lane offsets it to the opposite side
    //   and eases back to center east of Little Tokyo across the LA River.
    const bdLast = rawBD.length - 1;
    const unionScreen = rawBD[bdLast];
    const bdTaper = (i: number) => {
      const rem = bdLast - i;
      if (rem <= 0) return 0;
      if (rem === 1) return 0.55;
      if (rem === 2) return 0.85;
      return 1;
    };
    const mapB = offsetPolyline(rawBD, (i) => lane * bdTaper(i));
    const mapD = offsetPolyline(rawBD, (i) => -lane * bdTaper(i));
    mapB[bdLast] = [unionScreen[0], unionScreen[1]];
    mapD[bdLast] = [unionScreen[0], unionScreen[1]];

    const ltStop = DTLA_STATIONS.find((item) => item.label === 'Little Tokyo')!;
    const nearestToStop = (pts: readonly (readonly [number, number])[]) => {
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < pts.length; i++) {
        const d = Math.hypot(pts[i][0] - ltStop.x, pts[i][1] - ltStop.y);
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    };
    const aSplitIdx = nearestToStop(trimmedA);
    const mapA = offsetPolyline(rawA, (i) => {
      if (i <= aSplitIdx - 3) return 0;
      if (i >= aSplitIdx) return lane;
      return (lane * (i - (aSplitIdx - 3))) / 3;
    });
    const eSplitIdx = nearestToStop(trimmedE);
    const mapE = offsetPolyline(rawE, (i) => {
      if (i <= eSplitIdx) return lane;
      if (i >= eSplitIdx + 3) return 0;
      return (lane * (eSplitIdx + 3 - i)) / 3;
    });

    // Join hero lines tangentially into the real LA rail approaches (one single continuous path per line!).
    // B (outer/left) enters from left edge; D (inner/right) enters from top — zero crossover!
    const bdEntry = mapPt([136.6, 18.8]);
    const bdNext = mapPt([212.1, 80.7]);
    const bdSlope = (bdNext[1] - bdEntry[1]) / (bdNext[0] - bdEntry[0]);
    const bdTailIndex = RAIL_POINTS.BD.findIndex(([, my]) => my >= 18.5);
    const bdTailB = mapB.slice(Math.max(1, bdTailIndex));
    const bdTailD = mapD.slice(Math.max(1, bdTailIndex));

    const heroCornerX = mapPt([100, 0])[0];
    const heroCornerY = bdEntry[1] + bdSlope * (heroCornerX - bdEntry[0]);
    const bCornerX = heroCornerX - lane * 0.72;
    const bCornerY = heroCornerY + lane * 0.72;
    const dCornerX = heroCornerX + lane * 0.72;
    const dCornerY = heroCornerY - lane * 0.72;

    const heroB: Pt[] = small
      ? [[-35, y(142)], [bCornerX, y(142)], [bCornerX, bCornerY]]
      : [[-35, y(128)], [bCornerX, y(128)], [bCornerX, bCornerY]];
    const heroD: Pt[] = small
      ? [[-35, y(68)], [dCornerX, y(68)], [dCornerX, dCornerY]]
      : [[x(178), -35], [x(178), y(92)], [dCornerX, y(192)], [dCornerX, dCornerY]];

    const fullB = [...heroB, ...bdTailB];
    const fullD = [...heroD, ...bdTailD];

    // A Line: real track enters vertically at x=874 from Chinatown into Union Station!
    const aEntryX = mapA[0][0];
    const heroA: Pt[] = small
      ? [[w + 35, y(88)], [aEntryX, y(88)], [aEntryX, mapA[0][1] - 18]]
      : [[w + 35, y(108)], [x(925), y(108)], [aEntryX, y(214)], [aEntryX, mapA[0][1] - 24]];
    const fullA = [...heroA, ...mapA];

    // Join hero segments (larger corner radius) smoothly to real track (clean rounded bends).
    function joinHeroAndTrack(heroPts: readonly Pt[], trackPts: readonly Pt[], heroR: number): string {
      const combined = [...heroPts, ...trackPts];
      const trackR = small ? 6 : 11;
      const radii = combined.map((_, idx) => (idx < heroPts.length ? heroR : trackR));
      return roundedWithRadii(combined, radii);
    }

    const rHero = small ? 28 : 44;
    const dB = joinHeroAndTrack(heroB, bdTailB, rHero);
    const dD = joinHeroAndTrack(heroD, bdTailD, rHero);
    const dA = joinHeroAndTrack(heroA, mapA, small ? 28 : 50);
    const dE = smoothTrack(mapE, small ? 6 : 11);

    const stopPt = (label: string) => {
      const st = DTLA_STATIONS.find((item) => item.label === label)!;
      return mapPt([st.x, st.y]);
    };

    const heroStopsB: Pt[] = small ? [] : [[x(52), y(128)], [bCornerX, y(350)]];
    const heroStopsD: Pt[] = small ? [] : [[dCornerX, y(265)], [dCornerX, y(430)]];
    const heroStopsA: Pt[] = small ? [] : [[x(958), y(108)], [aEntryX, y(350)]];

    const bdStops: Pt[] = [
      stopPt('Westlake'),
      stopPt('7th St / Metro Center'),
      stopPt('Pershing Sq'),
      stopPt('Civic Center'),
      stopPt('Union Station'),
    ];
    const aStops: Pt[] = [
      ...heroStopsA,
      stopPt('Union Station'),
      stopPt('Little Tokyo'),
      stopPt('Historic Broadway'),
      stopPt('Grand Ave Arts'),
      stopPt('7th St / Metro Center'),
      stopPt('Pico'),
    ];
    const eStops: Pt[] = [
      stopPt('Pico'),
      stopPt('7th St / Metro Center'),
      stopPt('Grand Ave Arts'),
      stopPt('Historic Broadway'),
      stopPt('Little Tokyo'),
    ];

    function train(
      line: string,
      color: string,
      d: string,
      points: Pt[],
      phase: number,
      seconds: number,
      roundTrip = false,
      heroConnected = true,
    ) {
      return { line, color, d, points, phase, seconds, rail: true, roundTrip, heroConnected, city: false };
    }

    function heroBus(d: string, phase: number) {
      return {
        line: '16',
        d,
        seconds: small ? 26 : 30,
        phase,
        color: '#d9dcde',
        rail: false,
        roundTrip: false,
        heroConnected: true,
        city: false,
        points: [] as Pt[],
      };
    }

    const cityBuses = BUS_POINTS.map((entry, idx) => {
      const pts = entry.points.map(mapPt);
      return {
        line: entry.line,
        d: polylinePath(pts),
        seconds: idx === 0 ? (small ? 16 : 32) : (small ? 15 : 30),
        phase: idx === 0 ? 0.18 : 0.62,
        color: '#ffffff',
        rail: false,
        roundTrip: false,
        heroConnected: false,
        city: true,
        points: [] as Pt[],
      };
    });

    const heroBuses = small
      ? [heroBus(rounded([[w + 30, y(320)], [x(640), y(320)], [x(475), y(560)], [-30, y(560)]], 24), 0.3)]
      : [
          heroBus(rounded([[-35, y(570)], [x(58), y(570)], [x(172), y(430)], [x(172), y(295)], [-35, y(295)]], 38), 0.23),
          heroBus(rounded([[x(944), -35], [x(944), y(285)], [x(912), y(365)], [x(912), y(540)], [w + 35, y(540)]], 38), 0.48),
        ];

    return [
      ...cityBuses,
      train('E', '#fdb913', dE, eStops, 0.35, small ? 24 : 26, false, false),
      train('D', '#a05da5', dD, [...heroStopsD, ...bdStops], 0.32, small ? 26 : 34, true, true),
      train('B', '#eb131b', dB, [...heroStopsB, ...bdStops], 0.08, small ? 26 : 34, true, true),
      train('A', '#0072bc', dA, aStops, 0.14, small ? 34 : 44, false, true),
      ...heroBuses,
    ];
  }

  let mapHeight = $derived(
    width ? width * (mobile ? MAP_FRAME.mobileAspect : MAP_FRAME.desktopHeight / MAP_FRAME.desktopWidth) : 0,
  );
  let routes = $derived(paths(width, height, mobile));

  let stations = $derived.by(() => {
    if (!width || !height) return [];
    const vbX = mobile ? MAP_FRAME.mobileX : 0;
    const vbW = mobile ? MAP_FRAME.mobileWidth : MAP_FRAME.desktopWidth;
    const s = width / vbW;
    return DTLA_STATIONS.map((st) => ({
      ...st,
      sx: (st.x - vbX) * s,
      sy: height + st.y * s,
      showLabel: !mobile,
    }));
  });

  function watch(node: HTMLElement) {
    const watcher = new IntersectionObserver(([entry]) => inView = entry.isIntersecting);
    watcher.observe(node);
    return () => watcher.disconnect();
  }

  function ride(route: ReturnType<typeof paths>[number], shift: number) {
    return (node: SVGGElement) => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', route.d);
      const length = path.getTotalLength();
      const samples = route.rail
        ? Array.from({ length: Math.ceil(length / 5) }, (_, i) => path.getPointAtLength(i * 5))
        : [];
      const stops = route.points.map(([px, py]) => {
        let distance = Infinity;
        let fraction = 0;
        for (const [n, p] of samples.entries()) {
          const delta = Math.hypot(p.x - px, p.y - py);
          if (delta < distance) {
            distance = delta;
            fraction = (n * 5) / length;
          }
        }
        return { fraction, dwell: 1.15 };
      });

      let keyframes: Keyframe[];
      let duration: number;

      if (route.city) {
        // Calm city bus with two gentle stop pauses and smooth fade-in/out at corridor ends.
        const busStops = [
          { fraction: 0.34, dwell: 1.4 },
          { fraction: 0.68, dwell: 1.4 },
        ];
        const loop = buildLoopKeyframes(busStops, false, route.seconds);
        keyframes = loop.keyframes;
        duration = loop.duration;
      } else if (route.roundTrip) {
        // Inbound from hero -> Union Station (terminus dwell) -> outbound back up into the hero.
        const forward = buildLoopKeyframes(stops, false, route.seconds);
        const backward = buildLoopKeyframes(stops.slice(0, -1), true, route.seconds);
        const turnDwell = 1.8;
        duration = forward.duration + turnDwell + backward.duration;
        keyframes = [
          ...forward.keyframes.map((f) => ({
            ...f,
            offset: (Number(f.offset) * forward.duration) / duration,
          })),
          {
            offset: (forward.duration + turnDwell) / duration,
            offsetDistance: '100%',
          },
          ...backward.keyframes.slice(1).map((f) => ({
            ...f,
            offset: (forward.duration + turnDwell + Number(f.offset) * backward.duration) / duration,
          })),
        ];
      } else {
        const loop = buildLoopKeyframes(stops, false, route.seconds);
        keyframes = loop.keyframes;
        duration = loop.duration;
      }

      // Sample a vehicle-length chord along each leg with smoothstep speed easing and continuous
      // angle unwrapping so buses and trains turn smoothly without ever twitching at vertices.
      const half = route.rail ? 26 : 16;
      const smoothFrames: Keyframe[] = [];
      let angle: number | null = null;
      const chordAngle = (fractionPct: number) => {
        const dist = (length * fractionPct) / 100;
        const p = path.getPointAtLength(Math.max(0, dist - half));
        const q = path.getPointAtLength(Math.min(length, dist + half));
        const target = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
        if (angle === null) angle = target;
        else angle += target - angle - 360 * Math.round((target - angle) / 360);
        return angle;
      };
      const cityOpacity = (fracPct: number) => {
        if (!route.city) return undefined;
        if (fracPct < 7) return fracPct / 7;
        if (fracPct > 93) return (100 - fracPct) / 7;
        return 1;
      };

      for (let i = 1; i < keyframes.length; i++) {
        const a = keyframes[i - 1];
        const b = keyframes[i];
        const from = parseFloat(String(a.offsetDistance));
        const to = parseFloat(String(b.offsetDistance));
        const oA = Number(a.offset);
        const oB = Number(b.offset);
        const spanPx = (Math.abs(to - from) * length) / 100;
        const isDwell = spanPx < 0.05;
        const steps = isDwell ? 1 : Math.max(4, Math.ceil(spanPx / 18));
        for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
          const u = j / steps;
          // Ease smoothly into and out of dwells; stay linear at open corridor ends.
          const easeIn = i > 1;
          const easeOut = i < keyframes.length - 1;
          const eased = isDwell
            ? u
            : easeIn && easeOut
              ? u * u * (3 - 2 * u)
              : easeIn
                ? u * u * (2 - u)
                : easeOut
                  ? u * (2 - u) * (0.5 + 0.5 * u)
                  : u;
          const frac = from + (to - from) * eased;
          const deg = chordAngle(frac);
          const frame: Keyframe = {
            offset: oA + (oB - oA) * u,
            offsetDistance: `${frac.toFixed(3)}%`,
            offsetRotate: `${deg.toFixed(2)}deg`,
          };
          const op = cityOpacity(frac);
          if (op !== undefined) frame.opacity = op;
          smoothFrames.push(frame);
        }
      }

      const movement = node.animate(smoothFrames, {
        duration: duration * 1000,
        iterations: Infinity,
        delay: -duration * (route.phase + shift) * 1000,
      });
      // Scrolled out of view or covered by the full map, the vehicles hold their place.
      $effect(() => {
        if (paused || reduced || !inView || !active) movement.pause();
        else movement.play();
      });
      return () => movement.cancel();
    };
  }
</script>

<div class={['art', { paused }]} bind:clientWidth={width} bind:clientHeight={height}>
  <!-- The drawing runs past this box onto the map below. This covers all of it for the visibility check. -->
  <div class="extent" style:height={height + mapHeight + 'px'} {@attach watch}></div>
  <svg aria-hidden="true">
    <defs>
      <clipPath id="transit-bounds">
        <rect x="-40" y="-40" width={width + 80} height={height + mapHeight + 40} rx="18" ry="18"/>
      </clipPath>
    </defs>
    <g clip-path="url(#transit-bounds)">
    {#each routes as route, i}
      {#if !route.city}
        <path
          d={route.d}
          stroke="var(--paper)"
          fill="none"
          stroke-width={route.rail ? (mobile ? 8.5 : 10) : 0}
          stroke-linecap="round"
          stroke-linejoin="round"
          pathLength="1"
          style:animation-delay={(i - 2) * 90 + 'ms'}
        />
        <path
          d={route.d}
          stroke={route.color}
          fill="none"
          stroke-width={route.rail ? (mobile ? 4.8 : 5.6) : 2}
          stroke-linecap="round"
          stroke-linejoin="round"
          pathLength="1"
          style:animation-delay={(i - 2) * 90 + 'ms'}
        />
      {/if}
    {/each}
    {#each routes as route}
      {#each route.points as [cx, cy]}
        {#if cy < height}
          <circle {cx} {cy} r="6.5" fill="white" stroke="#1c2025" stroke-width="2"/>
        {/if}
      {/each}
    {/each}
    {#each stations as stop}
      <g transform={`translate(${stop.sx.toFixed(1)} ${stop.sy.toFixed(1)})`}>
        <circle
          r={stop.hub ? (mobile ? 8.5 : 11) : (mobile ? 5.5 : 7)}
          fill="white"
          stroke="#22272b"
          stroke-width={stop.hub ? (mobile ? 3 : 3.6) : (mobile ? 2.2 : 2.6)}
        />
        {#if stop.showLabel}
          <text
            x={stop.dx}
            y={stop.dy}
            text-anchor={stop.dx < 0 ? 'end' : stop.dx > 0 ? 'start' : 'middle'}
          >{stop.label}</text>
        {/if}
      </g>
    {/each}
    {#each routes as route}
      {#each route.rail && !mobile && route.line === 'A' ? [0, 0.5] : [0] as shift}
        <g
          class="vehicle"
          data-city-bus={route.city ? route.line : undefined}
          {@attach ride(route, shift)}
          style:offset-path={`path("${route.d}")`}
        >
          <g transform={`scale(${mobile ? 0.44 : 0.54}) rotate(90)`} fill="#1c2025">
            {#if route.rail}
              <rect x="-14" y="-38" width="28" height="76" rx="12" fill="white"/>
              <rect x="-11" y="-35" width="22" height="70" rx="9" fill={route.color}/>
              <rect x="-11" y="-2" width="22" height="4" opacity=".35"/>
              <g fill={route.line === 'E' ? '#1c2025' : 'white'} opacity=".24">
                <rect x="-6" y="-18" width="12" height="12" rx="3"/>
                <rect x="-6" y="6" width="12" height="12" rx="3"/>
              </g>
              <rect x="-8" y="-31" width="16" height="9" rx="4"/>
              <circle cx="-5.5" cy="-33" r="1.7" fill="white"/>
              <circle cx="5.5" cy="-33" r="1.7" fill="white"/>
              <rect x="-7" y="26" width="14" height="5" rx="2.5" opacity=".55"/>
            {:else}
              <rect x="-12" y="-27" width="24" height="54" rx="8" fill="white"/>
              <rect x="-9" y="-24" width="18" height="48" rx="5.5" fill={busColor(route.line)}/>
              <rect x="-7" y="-20" width="14" height="8" rx="3"/>
              <circle cx="-5.5" cy="-22" r="1.5" fill="white"/>
              <circle cx="5.5" cy="-22" r="1.5" fill="white"/>
              <rect x="-5.5" y="-6" width="11" height="14" rx="2.5" fill="white" opacity=".34"/>
              <rect x="-6" y="16" width="12" height="4" rx="1.5" opacity=".32"/>
            {/if}
          </g>
        </g>
      {/each}
    {/each}
    </g>
  </svg>
  {#if !reduced}
    <button aria-label={paused ? 'Resume transit animation and line carousel' : 'Pause transit animation and line carousel'} onclick={() => (paused = !paused)}>
      {#if paused}<Play size={16}/>{:else}<Pause size={16}/>{/if}
    </button>
  {/if}
</div>

<style>
  .art { position:absolute; inset:0; pointer-events:none; z-index:1 }
  .extent { position:absolute; top:0; left:0; width:100%; visibility:hidden }
  svg { width:100%; height:100%; display:block; overflow:visible }
  text { font-size:13px; font-weight:700; fill:#353b41; stroke:var(--paper); stroke-width:4.5; paint-order:stroke }
  button { position:absolute; right:4vw; bottom:12px; pointer-events:auto; background:var(--paper); border:1px solid #cdd1d5; border-radius:50%; width:36px; height:36px; display:grid; place-items:center }
  .vehicle { offset-anchor:0 0 }
  svg > g > path { stroke-dasharray:1; animation:draw 1.25s ease-out backwards }
  @media(prefers-reduced-motion:no-preference) {
    svg > g > circle,.vehicle { animation:arrive .4s .66s backwards }
    .paused .vehicle,.paused circle { animation-play-state:paused }
  }
  @keyframes arrive { from { opacity:0 } }
  @media(prefers-reduced-motion:no-preference) { svg > g > g:not(.vehicle) { animation:arrive .4s 1s backwards } }
  .paused svg > g > path { animation-play-state:paused }
  @keyframes draw { from { stroke-dashoffset:1 } }
  @media(prefers-reduced-motion:reduce) {
    svg > g > path { animation:none }
  }
  @media(max-width:1000px) {
    .art { top:auto; height:min(39vw,220px) }
    button { right:auto; left:50%; transform:translateX(-50%); top:10px; bottom:auto }
  }
</style>
