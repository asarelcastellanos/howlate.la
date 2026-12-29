// static/bus-stops.json, written by routes.py. Stops are ordered by name.
// x, y and n hold the difference from the stop before, in 1e-5 degrees for x and y.
export type PackedStops = {
  lines:string[]; served:number[][]; names:string[];
  x:number[]; y:number[]; n:number[]; s:number[];
};

// Finds the points inside a box by visiting only the grid cells the box touches.
// A cell of 0.01 degrees is about 1 km, so a street-level view touches a few dozen cells.
export function gridIndex(xs:ArrayLike<number>, ys:ArrayLike<number>, cell = 0.01) {
  const count = xs.length;
  let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
  for (let i=0;i<count;i++) {
    west = Math.min(west,xs[i]); east = Math.max(east,xs[i]);
    south = Math.min(south,ys[i]); north = Math.max(north,ys[i]);
  }
  const cols = count ? Math.floor((east-west)/cell)+1 : 0;
  const rows = count ? Math.floor((north-south)/cell)+1 : 0;
  const cellOf = (i:number)=>Math.floor((ys[i]-south)/cell)*cols+Math.floor((xs[i]-west)/cell);
  // starts[c] to starts[c+1] is the slice of items that falls in cell c.
  const starts = new Uint32Array(cols*rows+1);
  for (let i=0;i<count;i++) starts[cellOf(i)+1]++;
  for (let c=0;c<cols*rows;c++) starts[c+1] += starts[c];
  const items = new Uint32Array(count);
  const next = starts.slice(0,-1);
  for (let i=0;i<count;i++) items[next[cellOf(i)]++] = i;

  return (w:number, s:number, e:number, n:number, visit:(index:number)=>void)=>{
    if (!count || e<west || w>east || n<south || s>north) return;
    const firstCol = Math.max(0,Math.floor((w-west)/cell)), lastCol = Math.min(cols-1,Math.floor((e-west)/cell));
    const firstRow = Math.max(0,Math.floor((s-south)/cell)), lastRow = Math.min(rows-1,Math.floor((n-south)/cell));
    for (let row=firstRow;row<=lastRow;row++) {
      for (let k=starts[row*cols+firstCol];k<starts[row*cols+lastCol+1];k++) {
        const i = items[k];
        if (xs[i]>=w && xs[i]<=e && ys[i]>=s && ys[i]<=n) visit(i);
      }
    }
  };
}

export function unpackStops(data:PackedStops) {
  const count = data.x.length;
  const xs = new Float64Array(count), ys = new Float64Array(count);
  const names = new Uint32Array(count);
  let x = 0, y = 0, name = 0;
  for (let i=0;i<count;i++) {
    xs[i] = (x += data.x[i])/1e5;
    ys[i] = (y += data.y[i])/1e5;
    names[i] = name += data.n[i];
  }
  const groups = data.served.map(group=>group.map(line=>data.lines[line]));
  return {
    count,
    groups,
    // The index into groups for each stop.
    group:data.s,
    within:gridIndex(xs,ys),
    stop:(i:number)=>({point:[xs[i],ys[i]],name:data.names[names[i]],lines:groups[data.s[i]],rail:false}),
  };
}

// Two markers never overlap. The first one listed keeps its place, so stations go before bus stops.
export function thinMarkers<T extends {x:number,y:number,r:number}>(markers:T[]) {
  const cells=new Map<number,T[]>();
  // Far more columns than a screen has, so each cell gets its own number.
  const key=(col:number,row:number)=>row*65536+col;
  return markers.filter(marker=>{
    const {x,y,r}=marker;
    const col=Math.floor(x/24),row=Math.floor(y/24);
    for(let i=col-1;i<=col+1;i++) for(let j=row-1;j<=row+1;j++) {
      if(cells.get(key(i,j))?.some(p=>Math.hypot(p.x-x,p.y-y)<r+p.r)) return false;
    }
    const cell=cells.get(key(col,row));
    if (cell) cell.push(marker);
    else cells.set(key(col,row),[marker]);
    return true;
  });
}
