// network.json holds timetable shapes. The optional street graph keeps the
// same trip order so the direction IDs remain valid on matched geometry.
type PackedRoute = { line:string; rail:boolean; color:string; places:number; paths:number[][] };
type Point = [number,number];
export type VehicleNetwork = {
  paths:Map<string,number[][][]>;
  scheduled:Map<number[][],number[][]>;
};
type Alignment = { arcs:number[][]; paths:Record<string,number[][]> };

function decode(flat:number[],scale:number) {
  const points:Point[]=[];
  let x=0,y=0;
  for (let i=0;i<flat.length;i+=2) {
    x+=flat[i];
    y+=flat[i+1];
    points.push([x/scale,y/scale]);
  }
  return points;
}

export function unpackNetwork(routes:PackedRoute[]) {
  return {
    type:'FeatureCollection' as const,
    features:routes.map(({places,paths,...properties})=>{
      const scale=Number('1e'+places);
      const coordinates=paths.map(path=>decode(path,scale));
      return {type:'Feature' as const,properties,geometry:{type:'MultiLineString' as const,coordinates}};
    }),
  };
}

export function mapNetwork(routes:PackedRoute[],alignment?:Alignment) {
  const data=unpackNetwork(routes);
  const paths=new Map<string,Point[][]>();
  const scheduled=new Map<number[][],number[][]>();
  const arcs=alignment?.arcs.map(flat=>decode(flat,1e7));
  for (const feature of data.features) {
    const {line}=feature.properties;
    const trips=alignment?.paths[line];
    if (!arcs || !trips || trips.length!==feature.geometry.coordinates.length) {
      paths.set(line,feature.geometry.coordinates);
      continue;
    }
    // A negative reference traverses the same street in reverse. MapLibre
    // needs each segment only once per line, while motion needs ordered trips.
    const used=new Set<number>();
    paths.set(line,trips.map((trip,index)=>{
      const points:Point[]=[];
      for (const ref of trip) {
        const index=Math.abs(ref)-1;
        const arc=arcs[index];
        used.add(index);
        for (let i=points.length ? 1 : 0;i<arc.length;i++) {
          points.push(arc[ref>0 ? i : arc.length-1-i]);
        }
      }
      scheduled.set(points,feature.geometry.coordinates[index]);
      return points;
    }));
    feature.geometry.coordinates=Array.from(used,i=>arcs[i]);
  }
  return {data,paths,scheduled};
}
