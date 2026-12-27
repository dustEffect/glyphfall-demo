// Deterministic glyph layout and the first act's falling type.
import { GLYPH_PATHS } from '../gfx/glyphs.js';
import { buildGlyphLayout } from '../core/act1.js';
import { createRandom } from '../core/random.js';

const TITLE = 'GLYPHFALL';
const COUNT = 400;
const DIAGNOSTICS = Object.freeze({ instances: COUNT });
const GLYPHS_PER_KICK = 10;
const FLOOR = -3;
const RADIUS = 0.3;
const CELL = RADIUS * 2;
const HASH_SIZE = 2048;
const STEP = 1 / 30;
const NO_KICKS = Object.freeze([]);
function glyphGeometry(THREE, paths) {
  const shapes = [];
  for (const path of paths) {
    if (path.length === 2) {
      const shape = new THREE.Shape();
      const centerX = (path[0] - 2) / 6, centerY = (3 - path[1]) / 6;
      const radius = 0.035;
      for (let point = 0; point < 8; point += 1) {
        const angle = point / 8 * Math.PI * 2;
        const x = centerX + Math.cos(angle) * radius, y = centerY + Math.sin(angle) * radius;
        if (point === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
      }
      shape.closePath();
      shapes.push(shape);
      continue;
    }
    for (let index = 0; index + 3 < path.length; index += 2) {
      const x1 = path[index], y1 = path[index + 1];
      const x2 = path[index + 2], y2 = path[index + 3];
      const length = Math.hypot(x2 - x1, y2 - y1) || 1;
      const nx = -(y2 - y1) / length * 0.21, ny = (x2 - x1) / length * 0.21;
      const point = (x, y) => [(x - 2) / 6, (3 - y) / 6];
      const corners = [
        point(x1 + nx, y1 + ny), point(x2 + nx, y2 + ny),
        point(x2 - nx, y2 - ny), point(x1 - nx, y1 - ny),
      ];
      const shape = new THREE.Shape();
      shape.moveTo(...corners[0]);
      for (let corner = 1; corner < corners.length; corner += 1) shape.lineTo(...corners[corner]);
      shape.closePath();
      shapes.push(shape);
    }
  }
  return new THREE.ExtrudeGeometry(shapes, {
    depth: 0.13, bevelEnabled: true, bevelSize: 0.008, bevelThickness: 0.008, bevelSegments: 1,
  });
}

/** @returns {Record<string,object>} Extruded path geometries for the Act One title. */
export function createAct1GlyphGeometries(THREE, onProgress = () => {}) {
  const geometries = {};
  const characters = [...new Set(TITLE)];
  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index];
    geometries[character] = glyphGeometry(THREE, GLYPH_PATHS[character]);
    onProgress((index + 1) / characters.length);
  }
  return geometries;
}

function makeBodies(seed) {
  const random = createRandom(seed);
  const bodies = [];
  const titleLayout = buildGlyphLayout(TITLE, seed);
  for (let index = 0; index < COUNT; index += 1) {
    const body = {
      character: TITLE[index % TITLE.length],
      x: (random() - 0.5) * 13, y: 7 + random() * 3, z: (random() - 0.5) * 3,
      vx: (random() - 0.5) * 0.8, vy: 0, vz: (random() - 0.5) * 0.2,
      rotation: random() * Math.PI * 2, spin: (random() - 0.5) * 2,
      target: titleLayout[index % TITLE.length], active: false, slot: 0,
    };
    body.initial = { x: body.x, y: body.y, z: body.z, vx: body.vx, vz: body.vz, rotation: body.rotation, spin: body.spin };
    bodies.push(body);
  }
  return bodies;
}

function hashCell(x, y, z) {
  return ((x * 73856093) ^ (y * 19349663) ^ (z * 83492791)) & (HASH_SIZE - 1);
}

function collide(body, other) {
  const x = body.x - other.x;
  const y = body.y - other.y;
  const z = body.z - other.z;
  const distanceSquared = x * x + y * y + z * z;
  if (distanceSquared >= CELL * CELL || distanceSquared < 0.000001) return;
  const distance = Math.sqrt(distanceSquared);
  const nx = x / distance, ny = y / distance, nz = z / distance;
  const correction = (CELL - distance) * 0.5;
  body.x += nx * correction; body.y += ny * correction; body.z += nz * correction;
  other.x -= nx * correction; other.y -= ny * correction; other.z -= nz * correction;
  const relative = (body.vx - other.vx) * nx + (body.vy - other.vy) * ny + (body.vz - other.vz) * nz;
  if (relative >= 0) return;
  const impulse = -relative * 0.65;
  body.vx += impulse * nx; body.vy += impulse * ny; body.vz += impulse * nz;
  other.vx -= impulse * nx; other.vy -= impulse * ny; other.vz -= impulse * nz;
}

function simulate(state, delta) {
  const { bodies, heads, next } = state;
  heads.fill(-1);
  for (let index = 0; index < state.released; index += 1) {
    const body = bodies[index];
    body.active = true;
    body.vy -= 9.8 * delta;
    body.x += body.vx * delta; body.y += body.vy * delta; body.z += body.vz * delta;
    body.rotation += body.spin * delta;
    if (body.y < FLOOR + RADIUS) {
      body.y = FLOOR + RADIUS;
      if (body.vy < 0) body.vy *= -0.3;
      body.vx *= 0.96; body.vz *= 0.96; body.spin *= 0.96;
    }
    const cx = Math.floor(body.x / CELL), cy = Math.floor(body.y / CELL), cz = Math.floor(body.z / CELL);
    for (let x = -1; x <= 1; x += 1) for (let y = -1; y <= 1; y += 1) for (let z = -1; z <= 1; z += 1) {
      for (let other = heads[hashCell(cx + x, cy + y, cz + z)]; other !== -1; other = next[other]) {
        const candidate = bodies[other];
        if (candidate.cx === cx + x && candidate.cy === cy + y && candidate.cz === cz + z) collide(body, candidate);
      }
    }
    body.cx = cx; body.cy = cy; body.cz = cz;
    const bucket = hashCell(cx, cy, cz);
    next[index] = heads[bucket];
    heads[bucket] = index;
  }
}

function createGraphics(state, ctx) {
  const { THREE } = ctx;
  state.graph = new THREE.Scene();
  state.graph.background = new THREE.Color(0xe9e4d8);
  state.camera = new THREE.PerspectiveCamera(20, 1, 0.1, 100);
  state.camera.position.set(0, 1, 42);
  state.camera.lookAt(0, 0, 0);
  state.graph.add(new THREE.AmbientLight(0xffffff, 1.4));
  const light = new THREE.DirectionalLight(0xffffff, 2);
  light.position.set(-5, 9, 15);
  state.graph.add(light);
  state.object = new THREE.Object3D();
  const pbr = ctx.pbrTextureSets;
  const ink = state.own(new THREE.MeshStandardMaterial({
    color: 0x0d0d0f, roughness: 0.7,
    ...(pbr && { map: pbr.ink.albedo, normalMap: pbr.ink.normal, roughnessMap: pbr.ink.roughness, aoMap: pbr.ink.ao }),
  }));
  const signal = state.own(new THREE.MeshStandardMaterial({
    color: 0xff3b1f, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6,
    ...(pbr && {
      map: pbr.signal.albedo, normalMap: pbr.signal.normal, roughnessMap: pbr.signal.roughness,
      aoMap: pbr.signal.ao, emissiveMap: pbr.signal.emissive,
    }),
  }));
  if (pbr && THREE.PlaneGeometry && THREE.Mesh) {
    const paper = state.own(new THREE.MeshStandardMaterial({
      map: pbr.paper.albedo, normalMap: pbr.paper.normal, roughnessMap: pbr.paper.roughness, aoMap: pbr.paper.ao,
    }));
    const paperPlane = state.own(new THREE.PlaneGeometry(100, 100));
    if (paperPlane.attributes?.uv) paperPlane.setAttribute('uv2', paperPlane.attributes.uv);
    const backdrop = new THREE.Mesh(paperPlane, paper);
    backdrop.position.z = -8;
    state.graph.add(backdrop);
  }
  state.signal = signal;
  state.meshes = {};
  for (const character of new Set(TITLE)) {
    const count = state.bodies.filter((body) => body.character === character).length;
    const geometry = ctx.glyphGeometries?.[character] ?? state.own(glyphGeometry(THREE, GLYPH_PATHS[character]));
    if (pbr && geometry.attributes?.uv) geometry.setAttribute('uv2', geometry.attributes.uv);
    const mesh = state.own(new THREE.InstancedMesh(geometry, character === 'A' ? signal : ink, count));
    mesh.frustumCulled = false;
    state.graph.add(mesh);
    state.meshes[character] = mesh;
    let slot = 0;
    for (const body of state.bodies) if (body.character === character) body.slot = slot++;
  }
}

function resetBodies(state) {
  for (const body of state.bodies) {
    body.x = body.initial.x; body.y = body.initial.y; body.z = body.initial.z;
    body.vx = body.initial.vx; body.vy = 0; body.vz = body.initial.vz;
    body.rotation = body.initial.rotation; body.spin = body.initial.spin; body.active = false;
  }
  state.time = 0;
  state.released = 0;
  state.nextKick = 0;
}

function releaseBodies(state, count) {
  const end = Math.min(COUNT, count);
  while (state.released < end) state.bodies[state.released++].active = true;
}

function releaseScheduled(state, kickTimes, time) {
  while (state.nextKick < kickTimes.length && kickTimes[state.nextKick] <= time) {
    releaseBodies(state, state.released + GLYPHS_PER_KICK);
    state.nextKick += 1;
  }
}

function updateMatrices(state, progress) {
  const reveal = Math.max(0, Math.min(1, (progress - 0.84) / 0.13));
  const kick = state.audioFeatures.kick || 0;
  const object = state.object;
  for (let index = 0; index < COUNT; index += 1) {
    const body = state.bodies[index];
    const title = body.active && index < TITLE.length ? reveal : 0;
    const visible = body.active || title > 0;
    object.position.set(
      body.x * (1 - title) + body.target.x * 10 * title,
      body.y * (1 - title) + body.target.y * 3 * title,
      body.z * (1 - title) + 3 * title,
    );
    object.rotation.set(0, 0, body.rotation * (1 - title) + body.target.rotation * title);
    const scale = visible ? (0.65 + title * 1.5) * (1 + kick * 0.035) : 0;
    object.scale.set(scale, scale, scale);
    object.updateMatrix();
    state.meshes[body.character].setMatrixAt(body.slot, object.matrix);
  }
  for (const character in state.meshes) state.meshes[character].instanceMatrix.needsUpdate = true;
}

/**
 * Create an independent act-one scene using the shared lifecycle contract.
 * @returns {import('../core/contracts.js').Scene} Scene with injected Three.js and audio features.
 */
export function createAct1Scene() {
  const owned = [];
  let state;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    let error;
    for (let index = owned.length - 1; index >= 0; index -= 1) {
      try { owned[index].dispose(); } catch (cause) { error ??= cause; }
    }
    owned.length = 0;
    if (error) throw error;
  };
  return {
    id: 'act1',
    get diagnostics() { return DIAGNOSTICS; },
    init(ctx) {
      state = {
        bodies: makeBodies(ctx.seed ?? 1), heads: new Int32Array(HASH_SIZE), next: new Int32Array(COUNT),
        audioFeatures: ctx.audioFeatures, time: 0, lastTime: 0, released: 0, nextKick: 0,
        own(resource) { owned.push(resource); return resource; },
      };
      ctx.resources.track({ dispose: release });
      createGraphics(state, ctx);
      updateMatrices(state, 0);
    },
    update(frame) {
      const kickTimes = frame.kickTimes ?? NO_KICKS;
      if (frame.time < state.lastTime) resetBodies(state);
      while (state.time + STEP <= frame.time) {
        state.time += STEP;
        releaseScheduled(state, kickTimes, state.time);
        simulate(state, STEP);
      }
      releaseScheduled(state, kickTimes, frame.time);
      state.lastTime = frame.time;
      updateMatrices(state, frame.progress);
      state.camera.position.set((frame.progress - 0.5) * 2, 1 + frame.progress * 2, 42);
      state.camera.lookAt(0, -frame.progress, 0);
      state.signal.emissiveIntensity = frame.bands.high * 0.45;
    },
    render(renderer, target) {
      renderer.setRenderTarget(target);
      renderer.render(state.graph, state.camera);
    },
    resize(width, height) {
      state.camera.aspect = width / Math.max(1, height);
      state.camera.updateProjectionMatrix();
    },
    dispose() {
      state = undefined;
    },
  };
}
