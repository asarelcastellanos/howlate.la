import {test,expect} from '@playwright/test';
import {badgeInk} from '../src/railBadge';
import routes from '../src/routes.json' with {type:'json'};

test('rail badge lettering has AA contrast on every route',()=>{
  for (const route of routes.filter(r=>r.rail)) {
    const [r,g,b]=route.color.slice(1).match(/../g)!.map(hex=>{
      const c=parseInt(hex,16)/255;
      return c<=.04045 ? c/12.92 : ((c+.055)/1.055)**2.4;
    });
    const light=.2126*r+.7152*g+.0722*b+.05;
    expect(badgeInk(route.line)==='#fff'?1.05/light:light/.05,route.line).toBeGreaterThanOrEqual(4.5);
  }
});
