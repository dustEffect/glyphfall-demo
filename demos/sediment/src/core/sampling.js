// Area-weighted sampling on triangle surfaces. Triangles are plain
// arrays of three [x, y, z] vertices, so this stays pure and testable.

export function triangleArea(a, b, c) {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  return 0.5 * Math.sqrt(cx * cx + cy * cy + cz * cz);
}

export function totalArea(triangles) {
  let sum = 0;
  for (const triangle of triangles) sum += triangleArea(...triangle);
  return sum;
}

function pickTriangle(rng, triangles, areas, total) {
  let cursor = rng() * total;
  for (let i = 0; i < triangles.length; i += 1) {
    cursor -= areas[i];
    if (cursor <= 0) return triangles[i];
  }
  return triangles[triangles.length - 1];
}

export function sampleTriangle(rng, triangles, areas, total) {
  const [a, b, c] = pickTriangle(rng, triangles, areas, total);
  const r1 = Math.sqrt(rng());
  const r2 = rng();
  const w1 = 1 - r1;
  const w2 = r1 * (1 - r2);
  const w3 = r1 * r2;
  return [
    w1 * a[0] + w2 * b[0] + w3 * c[0],
    w1 * a[1] + w2 * b[1] + w3 * c[1],
    w1 * a[2] + w2 * b[2] + w3 * c[2],
  ];
}

// Returns a Float32Array of `count` sampled points, xyz interleaved.
export function samplePointsOnTriangles(rng, triangles, count) {
  const areas = triangles.map((triangle) => triangleArea(...triangle));
  const total = areas.reduce((sum, area) => sum + area, 0);
  const points = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const point = sampleTriangle(rng, triangles, areas, total);
    points[i * 3] = point[0];
    points[i * 3 + 1] = point[1];
    points[i * 3 + 2] = point[2];
  }
  return points;
}
