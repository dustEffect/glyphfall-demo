// Reef scene shader sources, composed from the shared chunks.
import { CHUNK_HASH, CHUNK_NOISE, CHUNK_FBM } from "../gfx/chunks.js";

export const kelpVert = /* glsl */ `
    attribute vec3 aPos; attribute float aRot; attribute float aScale; attribute float aSeed; attribute float aHeight;
    uniform float uTime; uniform vec3 uBands;
    varying float vTip; varying float vSeed; varying float vHip;
    ${CHUNK_HASH}
    void main() {
      float tip = clamp(uv.y, 0.0, 1.0);
      vTip = tip; vSeed = aSeed; vHip = 0.0;
      float bend = sin(uTime * (0.7 + 0.2 * hash1(aSeed)) + aSeed + tip * 2.6);
      float bend2 = cos(uTime * 1.1 + aSeed * 0.7 + tip * 3.2);
      // sway grows toward the tip
      float amp = tip * tip * (0.9 + 0.5 * uBands.x);
      vec3 local = position;
      local.y *= aHeight;
      local.x += bend * amp;
      local.z += bend2 * amp * 0.6;
      // curl noise wobble
      vec3 curl = vec3(sin(uTime * 0.5 + aSeed + tip * 4.0), 0.0, cos(uTime * 0.6 + aSeed * 1.1 + tip * 3.0)) * 0.12 * tip;
      local += curl;
      // scale + rotate + translate
      local *= aScale;
      float c = cos(aRot), s = sin(aRot);
      local = vec3(local.x * c - local.z * s, local.y, local.x * s + local.z * c);
      local += aPos;
      vec4 world = modelMatrix * vec4(local, 1.0);
      gl_Position = projectionMatrix * viewMatrix * world;
    }
  `;

export const kelpFrag = /* glsl */ `
    precision highp float;
    uniform vec3 uBands; uniform vec3 uAbyss;
    varying float vTip; varying float vSeed;
    void main() {
      vec3 deep = uAbyss * 1.6;
      vec3 kelp = vec3(0.05, 0.38, 0.22);
      vec3 tipGlow = vec3(0.11, 0.91, 0.71);
      vec3 col = mix(deep, kelp, 0.35 + 0.65 * vTip);
      col += tipGlow * smoothstep(0.72, 1.0, vTip) * (0.6 + uBands.y * 0.5);
      col *= 0.45 + 0.35 * uBands.x;
      gl_FragColor = vec4(col, 1.0);
    }
  `;

export const fishVert = /* glsl */ `
    attribute vec3 aPos; attribute vec4 aInfo; attribute float aSeed;
    uniform float uTime; uniform float uHeading;
    varying float vTip; varying vec3 vColor; varying float vHue;
    ${CHUNK_HASH}
    void main() {
      float speed = aInfo.x; float phase = aInfo.y; float hue = aInfo.z; float size = aInfo.w;
      vHue = hue; vTip = position.x;
      // drifting school base
      vec3 pos = aPos;
      pos.x += sin(uTime * 0.22 + phase) * 1.4;
      pos.z += cos(uTime * 0.19 + phase * 1.4) * 1.4;
      pos.y += sin(uTime * 0.55 + phase * 0.8) * 0.7;
      // per-fish heading with wiggle
      float heading = uHeading + sin(phase * 2.3 + uTime * 0.15) * 0.35;
      float c = cos(heading), s = sin(heading);
      vec3 body = vec3(position.x * size, position.y * size, position.z * size);
      // swimming wave increases toward tail (position.x > 0)
      float wave = sin(uTime * (speed * 4.5) + phase + position.x * 6.0) * 0.30 * smoothstep(0.02, 0.5, position.x);
      body.y += wave * size;
      body.z += cos(uTime * (speed * 4.5) + phase + position.x * 6.0) * 0.10 * smoothstep(0.02, 0.5, position.x);
      // rotate around Y (heading) then add
      vec3 world = vec3(body.x * c - body.z * s, body.y, body.x * s + body.z * c);
      world += pos;
      vColor = mix(vec3(0.12, 0.22, 0.30), vec3(0.11, 0.85, 0.66), 0.2 * hue + 0.55 * smoothstep(-0.45, 0.5, position.x));
      vec4 mvPosition = viewMatrix * (modelMatrix * vec4(world, 1.0));
      gl_Position = projectionMatrix * mvPosition;
    }
  `;

export const fishFrag = /* glsl */ `
    precision highp float;
    uniform vec3 uBands; uniform vec3 uMagenta;
    varying float vTip; varying vec3 vColor; varying float vHue;
    void main() {
      vec3 col = vColor;
      // iridescent gradient along body
      col += uMagenta * 0.3 * smoothstep(-0.2, 0.4, vTip) * vHue;
      // bioluminescent tail glint
      col += vec3(0.11, 0.91, 0.71) * 0.55 * smoothstep(0.1, 0.5, vTip);
      col *= 0.65 + 0.6 * uBands.x + 0.4 * uBands.y;
      gl_FragColor = vec4(col, 1.0);
    }
  `;

export const coralVert = /* glsl */ `
    attribute vec3 aSeed; attribute float aScale; attribute float aRot;
    uniform float uTime;
    varying vec2 vUv; varying vec3 vNormal; varying vec3 vWorld;
    ${CHUNK_HASH}
    ${CHUNK_NOISE}
    ${CHUNK_FBM}
    void main() {
      vUv = uv;
      vec3 pos = position + normal * (fbm3(position * 0.35 + aSeed.x * 0.001, 4) - 0.5) * 2.2;
      vec3 n = normal;
      // rotate + scale
      float c = cos(aRot), s = sin(aRot);
      pos = vec3(pos.x * c - pos.z * s, pos.y, pos.x * s + pos.z * c) * aScale;
      pos += vec3(aSeed.y, 0.0, aSeed.z);
      vWorld = pos; vNormal = normalize(normalMatrix * n);
      vec4 wp = modelMatrix * vec4(pos, 1.0);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

export const coralFrag = /* glsl */ `
    precision highp float;
    uniform sampler2D uMap; uniform vec3 uBands; uniform float uTime;
    varying vec2 vUv; varying vec3 vNormal; varying vec3 vWorld;
    void main() {
      vec4 tex = texture2D(uMap, vUv);
      float v = tex.g; // V field from Gray-Scott
      float glow = smoothstep(0.13, 0.4, v);
      vec3 line = vec3(0.16, 0.06, 0.22);
      vec3 coral = vec3(0.95, 0.28, 0.66);
      vec3 bio = vec3(0.11, 0.91, 0.71);
      vec3 col = mix(line, coral, glow * 0.85);
      col = mix(col, bio, smoothstep(0.35, 0.6, v) * 0.7);
      // flicker from bands
      col *= (0.7 + 0.4 * uBands.x);
      // light from normals
      vec3 light = normalize(vec3(0.3, 0.8, 0.5));
      float dif = max(dot(normalize(vNormal), light), 0.0) * 0.55 + 0.4;
      col *= dif;
      // small fresnel rim only
      vec3 viewDir = normalize(-normalize(vWorld));
      float rim = pow(1.0 - max(dot(normalize(vNormal), viewDir), 0.0), 3.0);
      col += bio * rim * 0.35 * (0.55 + uBands.y);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

