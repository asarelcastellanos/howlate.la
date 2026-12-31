// Only spend the one-time reveal if the reader stays with the graphic.
export function reveal(node:HTMLElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || !('IntersectionObserver' in window)) return;
  const threshold = Math.min(.68,window.innerHeight*.52/node.offsetHeight);
  let timer:number;
  const observer = new IntersectionObserver(([entry]) => {
    clearTimeout(timer);
    if (!entry.isIntersecting || entry.intersectionRatio < threshold) return;
    timer=window.setTimeout(()=>{
      node.classList.replace('primed','entered');
      observer.disconnect();
    },100);
  }, {threshold});
  node.classList.add('primed');
  observer.observe(node);
  return () => {
    clearTimeout(timer);
    observer.disconnect();
  };
}
