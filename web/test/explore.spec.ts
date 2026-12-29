import {test,expect} from '@playwright/test';
import {caption,pickVehicle} from '../src/explore';
import {advance,matchTrack} from '../src/motion';
import type {Vehicle} from '../src/live';

const now=1_000_000;
const path=[[-118.25,34.05],[-118.25,34.07]];
// Reports 10 seconds apart. Playback runs 30 seconds behind, so these play right now.
function vehicle(id:string, {rail=false,line='20',meters=100,age=2,paths=[path]}={}):Vehicle {
  const at=(d:number)=>matchTrack(paths,[paths[0][0][0],paths[0][0][1]+d/110930])!;
  const first=advance(at(0),now-32000,now)!;
  const motion=advance(at(meters),now-age*1000,now,first)!;
  return {id,line,rail,color:'',time:now-age*1000,point:paths[0][0],motion};
}
const pick=(fleet:Vehicle[],recent:string[]=[],shot?:Vehicle)=>pickVehicle(fleet,now,now,[-118.25,34.05],recent,shot,()=>0)?.id;

test('Explore only visits vehicles that are moving on the map',()=>{
  expect(pick([vehicle('parked',{meters:0}),vehicle('late',{age:25}),vehicle('moving')])).toBe('moving');
  expect(pick([vehicle('parked',{meters:0})])).toBeUndefined();
  const only=vehicle('only');
  expect(pick([only],[],only)).toBeUndefined();
});

test('Explore alternates buses and trains, varies lines and stays close',()=>{
  const bus=vehicle('bus'), train=vehicle('train',{rail:true,line:'A'}), other=vehicle('other',{line:'40'});
  expect(pick([bus,train])).toBe('train');
  expect(pick([bus,train],['A'],vehicle('shot',{rail:true,line:'A'}))).toBe('bus');
  expect(pick([bus,other],['20'])).toBe('other');
  const far=vehicle('far',{paths:[[[-118.45,34.05],[-118.45,34.07]]]});
  expect(pick([far,bus])).toBe('bus');
});

test('the caption names the nearest station a train serves',()=>{
  const pico=[-118.26616,34.0407];
  expect(caption(vehicle('train',{rail:true,line:'A'}),pico).text).toBe('Train · near Pico');
  expect(caption(vehicle('bus'),[-118.5,34.3]).text).toMatch(/^Bus · [0-9.]+ mi from /);
});
