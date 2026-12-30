export type Delay = { med:number; p90:number; pct5:number };
export type Score = Delay & { ontime:number };
export type Stop = { name:string; id:string; lat:number; lon:number; n:number; all:Score; cells:(Delay & {d:string;n:number})[] };
export type Hour = Score & {h:number;n:number};
export type Direction = {id:number;to:string;n:number;sched:number;all:Score & {est:number};stops:Stop[];profile:Hour[]};
export type Report = {label:string;first_day:string;last_day:string;directions:Direction[]};

export const count = (n:number) => n.toLocaleString('en-US');
export const pct = (n:number) => n.toFixed(1)+'%';
export const shares = (s:Score) => [Math.max(0,100-s.ontime-s.pct5),s.ontime,s.pct5];
export const days = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split(' ');
export const hour = (h:number) => (h%12||12)+(h%24<12?' am':' pm');
export const when = (h:number) => days[Math.floor(h/24)]+' at '+hour(h);
export const date = (s:string) => new Date(s+'T12:00Z').toLocaleDateString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric'});
export const statement = (s:Score) => pct(s.ontime)+' of timed arrivals were on time.';
export const delay = (s:number) => {
  const a=Math.abs(s);
  if(a<30) return 'right around the schedule';
  const m=Math.round(a/60);
  return 'about '+m+(m===1?' minute ':' minutes ')+(s<0?'early':'late');
};
export const minimum = 500;
export const stopMinimum = 100;


export const labels=['early','on time','late'];
export function focus(score:Score){
  const values=shares(score);
  const index=values.indexOf(Math.max(...values));
  return {value:pct(values[index]),label:labels[index],sentence:'of timed arrivals were '+labels[index]+'.',
    rest:values.map((x,i)=>pct(x)+' '+labels[i]).filter((_,i)=>i!==index).join(', ')};
}
export function timing(cell:Delay){
  let limit='by the scheduled time';
  if(cell.p90>0){
    const m=Math.ceil(cell.p90/60);
    limit='no more than '+m+(m===1?' minute':' minutes')+' late';
  }else if(cell.p90<=-60){
    const m=Math.floor(Math.abs(cell.p90)/60);
    limit='at least '+m+(m===1?' minute':' minutes')+' early';
  }
  return 'Typically '+delay(cell.med)+', and 9 in 10 arrive '+limit+'.';
}

export const colors=['#0069a5','#838889','#b04611'];
export type Bar={label:string;score?:Score};
export function groups(stops:Stop[],patterns:string[][]=[]){
  const remaining=new Map(stops.map(s=>[s.id,s]));
  if(!patterns.length) return [{name:'All stops, alphabetical',track:false,items:[...stops].sort((a,b)=>a.name.localeCompare(b.name))}];
  const result=[],other:Stop[]=[];
  for(const [index,pattern] of patterns.entries()){
    const items:Stop[]=[];
    for(const id of pattern){
      const stop=remaining.get(id);
      if(stop){items.push(stop);remaining.delete(id)}
    }
    if(!items.length) continue;
    if(index&&items.length<=2) other.push(...items);
    else result.push({name:index?'Branch to '+items.at(-1)!.name:'Main route',track:true,items});
  }
  if(other.length) result.push({name:'Other stops',track:false,items:other});
  if(remaining.size) result.push({name:'Outside the current timetable',track:false,items:[...remaining.values()]});
  return result;
}
export const stopBars=(items:Stop[]):Bar[]=>items.map(s=>({label:s.name,score:s.n>=stopMinimum?s.all:undefined}));

export const ticks = [0,6,12,18,23].map(h=>({
  position:(h+.5)*100/24, label:h===12?'Noon':hour(h)
}));
