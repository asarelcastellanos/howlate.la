// static/network.json, written by routes.py. Each route's paths list x and y in
// turn as integers, every value the difference from the point before.
type PackedRoute = { line:string; rail:boolean; color:string; places:number; paths:number[][] };

export function unpackNetwork(routes:PackedRoute[]) {
  return {
    type:'FeatureCollection' as const,
    features:routes.map(({places,paths,...properties})=>{
      // Parsing the power of ten keeps it exact, so each division returns the feed's own value.
      const scale = Number('1e'+places);
      const coordinates = paths.map(flat=>{
        const points:[number,number][] = [];
        let x = 0, y = 0;
        for (let i=0;i<flat.length;i+=2) {
          x += flat[i];
          y += flat[i+1];
          points.push([x/scale,y/scale]);
        }
        return points;
      });
      return {type:'Feature' as const,properties,geometry:{type:'MultiLineString' as const,coordinates}};
    }),
  };
}
