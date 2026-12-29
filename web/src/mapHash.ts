function decode(raw:string) {
  try {
    return raw.split(',').map(decodeURIComponent);
  } catch {
    return []; // A damaged address opens the whole map.
  }
}

// The lines an address turns on, or nothing when it does not open the map.
export function hashLines(address:string, all:string[]):Set<string>|undefined {
  const [hash]=address.split(';');
  if (hash==='#map') return new Set(all);
  if (!hash.startsWith('#map=')) return;
  const raw=hash.slice(5);
  if (raw==='none') return new Set();
  if (raw.startsWith('!')) {
    const off=new Set(decode(raw.slice(1)));
    return new Set(all.filter(line=>!off.has(line)));
  }
  const picked=decode(raw).filter(line=>all.includes(line));
  return new Set(picked.length ? picked : all);
}
