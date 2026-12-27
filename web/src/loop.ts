export type StopPause = {
  fraction: number;
  dwell: number;
};

export function buildLoopKeyframes(stops: StopPause[], reverse: boolean, travelSeconds: number) {
  const start = reverse ? 1 : 0;
  const end = reverse ? 0 : 1;
  const ordered = [...stops].sort((a, b) => reverse ? b.fraction - a.fraction : a.fraction - b.fraction);
  const waypoints = [start, ...ordered.map(s => s.fraction), end];
  const legWeights = waypoints.slice(1).map((pos, i) => Math.abs(pos - waypoints[i]) + 0.01);
  const weightSum = legWeights.reduce((a, b) => a + b, 0) || 1;
  const totalDwell = ordered.reduce((a, s) => a + s.dwell, 0);
  const totalDuration = travelSeconds + totalDwell;

  const keyframes: Keyframe[] = [];
  let t = 0;
  keyframes.push({
    offset: 0,
    offsetDistance: `${start * 100}%`,
  });
  for (let i = 0; i < ordered.length; i++) {
    t += travelSeconds * (legWeights[i] / weightSum);
    const dist = `${(ordered[i].fraction * 100).toFixed(3)}%`;
    keyframes.push({
      offset: t / totalDuration,
      offsetDistance: dist,
    });
    t += ordered[i].dwell;
    keyframes.push({
      offset: t / totalDuration,
      offsetDistance: dist,
    });
  }
  keyframes.push({
    offset: 1,
    offsetDistance: `${end * 100}%`,
  });
  return { keyframes, duration: totalDuration };
}
