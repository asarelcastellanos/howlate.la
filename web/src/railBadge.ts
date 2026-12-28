import routes from './routes.json' with {type:'json'};

const colors=new Map(routes.filter(route=>route.rail).map(route=>[route.line,route.color]));

export function badgeInk(line:string) {
  return line==='A'?'#fff':'#000';
}

export function badge(ctx:CanvasRenderingContext2D,line:string,x:number,y:number) {
  ctx.beginPath();
  ctx.arc(x,y,9,0,2*Math.PI);
  ctx.fillStyle=colors.get(line)!;
  ctx.fill();
  ctx.strokeStyle='white';
  ctx.lineWidth=2;
  ctx.stroke();
  ctx.fillStyle=badgeInk(line);
  ctx.font='bold 12px system-ui';
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  ctx.fillText(line,x,y+.5);
}
