// Sketch cropped the original projected street layer, then enlarged it 137%.
// Keep the coordinates in the 740 x 670 SVG viewBox at every screen size.
export function project([lon, lat]: number[]) {
  return {
    x: ((lon + 118.2705) * 17410 - 28) * 1.37,
    y: ((34.066 - lat) * 21000 - 119) * 1.37
  };
}

export function inDowntown(point: number[]) {
  const {x,y} = project(point);
  return x >= 0 && x <= 740 && y >= 0 && y <= 670;
}
