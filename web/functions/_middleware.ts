// The whole site sits behind one password, live positions included, until
// Swiftly confirms in writing that they may be shown publicly.
import { matches, type Context } from '../src/server/access';

export async function onRequest({request,env,next}:Context) {
  // The collector sends positions with its own token, which positions.json.ts checks.
  if (request.method==='PUT' && new URL(request.url).pathname==='/positions.json') return next();
  if (!env.SITE_PASSWORD) return new Response('The site password is not set.',{status:503});
  const expected = 'Basic '+btoa('howlate:'+env.SITE_PASSWORD);
  if (await matches(request.headers.get('Authorization'),expected)) return next();
  return new Response('This preview is private.',{
    status:401,
    headers:{'WWW-Authenticate':'Basic realm="HowLate preview"','Cache-Control':'no-store'},
  });
}
