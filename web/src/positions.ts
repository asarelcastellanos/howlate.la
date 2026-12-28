// Where live positions come from and how to ask for them. This file ships with the
// homepage, so an opening map can ask before the map code has downloaded.
const rawBase = typeof import.meta.env === 'object' ? import.meta.env.VITE_POSITIONS_URL : undefined;
const base = rawBase ? (rawBase.endsWith('/') ? rawBase : rawBase + '/') : '';

// A build without a snapshot address shows scheduled routes only.
export const hasLive = Boolean(base);

type Request = { signal:AbortSignal; limit:number; fresh:boolean };

// Resolves to the snapshot's rows. Rejects when the request fails or passes its time limit.
// The body is read as it arrives, so a limit that ends later cannot take back a snapshot already received.
export async function requestPositions({signal,limit,fresh}:Request):Promise<unknown> {
  const response = await fetch(base+'positions.json',{
    // An empty map must not be answered from the browser's copy of an old snapshot.
    cache:fresh ? 'no-cache' : 'default',
    signal:AbortSignal.any([signal,AbortSignal.timeout(limit)]),
  });
  if (!response.ok) throw new Error('Positions unavailable');
  return response.json();
}

// The request a map makes as it opens. Nothing is on the map yet, so it gives up early,
// leaving time to retry.
export const firstPositions = (signal:AbortSignal) =>
  requestPositions({signal,limit:3000,fresh:true});
