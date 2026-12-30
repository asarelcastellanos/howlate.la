import regular from './arimo-latin-400.woff2?inline';
import font from './arimo-latin-700.woff2?inline';
import {count,focus,labels,pct,shares,type Score} from './report';

export type Card={score:Score;n:number;context:string;rank:string;url:string;average?:Score};
type Identity={name:string;to:string;dates:string;r:{line:string;color:string;rail:boolean}};
let normal:Promise<FontFace>|undefined;
let face:Promise<FontFace>|undefined;

export async function render(card:Card,identity:Identity,story:boolean,drawing:SVGSVGElement){
  face??=new FontFace('CardArimo','url('+font+')',{weight:'700'}).load();
  normal??=new FontFace('CardArimo','url('+regular+')',{weight:'400'}).load();
  document.fonts.add(await face);
  document.fonts.add(await normal);
  const {name,r,to,dates}=identity;
  const canvas=document.createElement('canvas');
  canvas.width=story?1080:1200;
  canvas.height=story?1920:1500;
  const ctx=canvas.getContext('2d')!;
  const style=getComputedStyle(document.documentElement);
  const color=(key:string)=>style.getPropertyValue('--'+key).trim();
  const ink=color('ink'),paper=color('paper');
  const colors=['early','on-time','late'].map(color);
  const lead=focus(card.score),values=shares(card.score);
  const w=canvas.width,pad=72,inner=w-2*pad;
  const room=story?226:0;
  ctx.fillStyle=paper;
  ctx.fillRect(0,0,w,canvas.height);
  function size(px:number){ctx.font='700 '+px+'px CardArimo'}
  function text(value:string,y:number,px:number,x=pad,fill=ink,max=inner){
    size(px);
    ctx.fillStyle=fill;
    ctx.fillText(value,x,y,max);
  }
  function wrap(value:string,px:number,weight=700){
    ctx.font=weight+' '+px+'px CardArimo';
    const lines:string[]=[];
    for(const word of value.replace(/(\d+) (am|pm)/g,'$1\u00a0$2').replace('on time','on\u00a0time').split(' ')){
      const previous=lines.at(-1);
      if(previous && ctx.measureText(previous+' '+word).width<=inner)lines[lines.length-1]+=' '+word;
      else lines.push(word);
    }
    return lines;
  }
  const badge=Math.max(80,32*r.line.length+28);
  ctx.fillStyle=r.color;
  ctx.beginPath();
  const badgeX=pad+(name.startsWith('Line ')?132:0);
  ctx.roundRect(badgeX,64+room,badge,80,r.rail?40:14);
  ctx.fill();
  ctx.textAlign='center';
  text(r.line,121+room,46,badgeX+badge/2,['#bf0d3e','#eb131b','#0072bc','#a05da5'].includes(r.color.toLowerCase())?'white':ink,badge-14);
  ctx.textAlign='left';
  text('Line',122+room,54,name.startsWith('Line ')?pad:pad+badge+24);
  text('Toward '+to,218+room,50);
  const highlight=lead.index===1&&card.score.ontime>=50?color('on-time-text'):lead.index===2?colors[2]:ink;
  text(lead.value,490+room,300,pad,highlight);
  const context=card.context?(card.context.includes(' at ')?' on ':' at ')+card.context:'';
  const sentence='of timed arrivals'+context+' were '+(lead.index?'':'more than 1 minute ')+lead.label+(lead.index===1?'.*':'.');
  let px=66;
  while(px>40&&wrap(sentence,px).length>(card.context||!lead.index?3:1))px-=2;
  const lines=wrap(sentence,px);
  lines.forEach((line,i)=>text(line,572+room+i*px*1.05,px));
  const y=room+(lines.length===3?845:card.context?775:805);
  // Anchor labels to segment starts, reserving space for tiny or absent shares.
  size(42);
  const captions=labels.map((label,i)=>pct(values[i])+' '+label+(i===1&&lead.index!==1?'*':''));
  const widths=captions.map(label=>ctx.measureText(label).width);
  const last=Math.max(widths[0]+widths[1]+48,Math.min(inner*(100-values[2])/100,inner-widths[2]));
  const middle=Math.min(last-widths[1]-24,Math.max(widths[0]+24,inner*values[0]/100));
  let left=pad;
  values.forEach((v,i)=>{
    text(captions[i],y-25,42,pad+[0,middle,last][i]);
    const width=inner*v/100;
    if(width){
      ctx.fillStyle=colors[i];
      ctx.fillRect(left,y,Math.max(1,width-(i===2?0:4)),82);
    }
    left+=width;
  });
  const base=y+148;
  if(card.rank)text(card.rank,base,42);
  if(card.average)text(name+' in this direction: '+pct(shares(card.average)[1])+' on time',base+(card.rank?54:0),42);
  const note='*1 minute early to 5 minutes late. Based on '+count(card.n)+' timed arrivals, '+dates+'. Independent data, not LA Metro.';
  ctx.fillStyle='#52575d';
  const foot=wrap(note,story?32:34,400);
  foot.forEach((line,i)=>ctx.fillText(line,pad,(story?1430:1290)-(foot.length-1-i)*42));
  const vehicle=new Image();
  vehicle.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(drawing));
  await vehicle.decode();
  // The vehicle beside the route name distinguishes busways from rail.
  ctx.drawImage(vehicle,w-pad-246,54+room);
  const address='howlate.la/routes/'+card.url.split('/routes/')[1].split('?')[0];
  if(story)text(address,1522,44);
  else text(address,1410,56);
  const blob=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error())));
  return new File([blob],'howlate-'+r.line.replace('/','-')+'.png',{type:'image/png'});
}
