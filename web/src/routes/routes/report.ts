export type Delay = { med:number; p90:number; pct5:number };
export type Score = Delay & { ontime:number };
export type Stop = { name:string; id:string; lat:number; lon:number; n:number; all:Score; cells:(Delay & {d:string;n:number})[] };
export type Hour = Score & {h:number;n:number};
export type Direction = {id:number;to:string;n:number;sched:number;all:Score & {est:number};stops:Stop[];profile:Hour[]};
export type Report = {label:string;first_day:string;last_day:string;directions:Direction[]};

export const count = (n:number) => n.toLocaleString('en-US');
export const pct = (n:number) => Math.round(n)+'%';
// Apportion whole points by largest remainder. Work in tenths so ties are
// deterministic even when a source percentage has no exact binary representation.
export function shares(s:Score){
  const on=Math.round(s.ontime*10),late=Math.round(s.pct5*10);
  const values=[1000-on-late,on,late];
  const out=values.map(v=>Math.floor(v/10));
  const order=[1,0,2].sort((a,b)=>values[b]%10-values[a]%10);
  const remaining=100-out.reduce((sum,x)=>sum+x,0);
  for(const i of order.slice(0,remaining)) out[i]++;
  return out;
}
export const days = 'Monday Tuesday Wednesday Thursday Friday Saturday Sunday'.split(' ');
export const hour = (h:number) => (h%12||12)+(h%24<12?' am':' pm');
export const when = (h:number) => days[Math.floor(h/24)]+'s at '+hour(h);
export const date = (s:string) => new Date(s+'T12:00Z').toLocaleDateString('en-US',{timeZone:'America/Los_Angeles',month:'short',day:'numeric',year:'numeric'});
export const statement = (s:Score) => pct(shares(s)[1])+' of timed arrivals were on time.';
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
  return {value:pct(values[index]),label:labels[index],index};
}
// The sentence above a split bar. The bar prints the shares, so this one has no figures.
export function verdict({ontime,pct5}:Score){
  const rest=100-ontime-pct5;
  const most=ontime>50?labels[1]:pct5>50?labels[2]:rest>50?labels[0]:'';
  if(most) return 'Most timed arrivals were '+most+'.';
  return (ontime===50?'Half':'Fewer than half')+' of timed arrivals were on time.';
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
