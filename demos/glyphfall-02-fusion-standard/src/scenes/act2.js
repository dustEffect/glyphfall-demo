/**
 * Act Two raymarches a gold Mandelbulb and reveals it through the live ink mask.
 */

import { createCosinePaletteLutTexture, createNoiseVolumeTexture } from '../gfx/volume-textures.js';
import { act2CameraAt, act2PowerAt, act2TransitionAt } from '../core/act2.js';

const HALF_RESOLUTION = 0.5;

const FULLSCREEN_VERTEX = /* glsl */ `
out vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const MANDELBULB_FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler3D;
in vec2 vUv;
out vec4 outColor;
uniform vec2 uResolution;
uniform mat4 uCameraWorld;
uniform sampler3D uNoise3D;
uniform sampler2D uPaletteLut;
uniform float uFov;
uniform float uPower;
uniform float uTime;
uniform float uLow;
uniform float uMid;
uniform float uHigh;
uniform float uKick;

const float HIT_EPSILON = 0.0008;
const float MAX_DISTANCE = 8.0;
const float NORMAL_EPSILON = 0.0015;

float bulbDistance(vec3 point, out float orbitTrap) {
  vec3 z = point;
  float derivative = 1.0;
  float radius = 0.0;
  orbitTrap = 10.0;
  for (int iteration = 0; iteration < 12; iteration++) {
    radius = length(z);
    orbitTrap = min(orbitTrap, min(abs(z.x), min(abs(z.y), abs(z.z))));
    if (radius > 2.0) break;
    float safeRadius = max(radius, 0.00001);
    float theta = acos(clamp(z.z / safeRadius, -1.0, 1.0));
    float phi = atan(z.y, z.x);
    derivative = pow(safeRadius, uPower - 1.0) * uPower * derivative + 1.0;
    float poweredRadius = pow(safeRadius, uPower);
    theta *= uPower;
    phi *= uPower;
    z = poweredRadius * vec3(
      sin(theta) * cos(phi),
      sin(theta) * sin(phi),
      cos(theta)
    ) + point;
  }
  return 0.5 * log(max(radius, 0.00001)) * radius / derivative;
}

float marchBulb(vec3 origin, vec3 direction, out float orbitTrap) {
  float travel = 0.0;
  orbitTrap = 10.0;
  for (int step = 0; step < 90; step++) {
    float localTrap;
    float distanceToSurface = bulbDistance(origin + direction * travel, localTrap);
    orbitTrap = min(orbitTrap, localTrap);
    if (distanceToSurface < HIT_EPSILON) return travel;
    if (travel > MAX_DISTANCE) break;
    travel += max(distanceToSurface * 0.72, 0.001);
  }
  return -1.0;
}

vec3 surfaceNormal(vec3 point) {
  float ignored;
  vec2 offset = vec2(NORMAL_EPSILON, 0.0);
  return normalize(vec3(
    bulbDistance(point + offset.xyy, ignored) - bulbDistance(point - offset.xyy, ignored),
    bulbDistance(point + offset.yxy, ignored) - bulbDistance(point - offset.yxy, ignored),
    bulbDistance(point + offset.yyx, ignored) - bulbDistance(point - offset.yyx, ignored)
  ));
}

float softShadow(vec3 point, vec3 normal, vec3 lightDirection) {
  float visibility = 1.0;
  float travel = 0.025;
  for (int step = 0; step < 14; step++) {
    float ignored;
    float distanceToSurface = bulbDistance(point + normal * 0.012 + lightDirection * travel, ignored);
    visibility = min(visibility, 10.0 * distanceToSurface / travel);
    travel += clamp(distanceToSurface, 0.025, 0.22);
    if (visibility < 0.025 || travel > 2.4) break;
  }
  return clamp(visibility, 0.0, 1.0);
}

float ambientOcclusion(vec3 point, vec3 normal) {
  float occlusion = 0.0;
  float weight = 1.0;
  for (int step = 0; step < 5; step++) {
    float distanceAlongNormal = 0.035 + 0.11 * float(step);
    float ignored;
    float measured = bulbDistance(point + normal * distanceAlongNormal, ignored);
    occlusion += (distanceAlongNormal - measured) * weight;
    weight *= 0.62;
  }
  return clamp(1.0 - occlusion * 1.7, 0.0, 1.0);
}

void main() {
  float aspect = uResolution.x / uResolution.y;
  vec2 screen = (vUv * 2.0 - 1.0) * vec2(aspect, 1.0);
  float focalLength = tan(radians(uFov) * 0.5);
  vec3 localDirection = normalize(vec3(screen * focalLength, -1.0));
  vec3 rayDirection = normalize(mat3(uCameraWorld) * localDirection);
  vec3 rayOrigin = (uCameraWorld * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float orbitTrap;
  float travel = marchBulb(rayOrigin, rayDirection, orbitTrap);
  if (travel < 0.0) {
    outColor = vec4(vec3(0.006, 0.006, 0.007), 1.0);
    return;
  }

  vec3 point = rayOrigin + rayDirection * travel;
  vec3 normal = surfaceNormal(point);
  vec3 lightDirection = normalize(vec3(-0.55, 0.78, -0.31));
  float diffuse = max(dot(normal, lightDirection), 0.0);
  float shadow = softShadow(point, normal, lightDirection);
  float ao = ambientOcclusion(point, normal);
  float volumeNoise = texture(uNoise3D, fract(point * 0.18 + uTime * 0.002)).r;
  float trapTone = exp(-orbitTrap * 5.2) + (volumeNoise - 0.5) * 0.12;
  vec3 gold = texture(uPaletteLut, vec2(fract(trapTone + travel * 0.12 + uTime * 0.018), 0.5)).rgb;
  float bandLight = 0.72 + uLow * 0.16 + uMid * 0.24 + uHigh * 0.12;
  float kickRim = uKick * pow(1.0 - max(dot(normal, -rayDirection), 0.0), 3.0);
  vec3 color = gold * (0.24 + diffuse * shadow * 0.92) * ao * bandLight;
  color += vec3(0.26, 0.17, 0.055) * (trapTone * (0.18 + uMid * 0.3) + kickRim * 0.45);
  outColor = vec4(color, 1.0);
}
`;

const UPSCALE_FRAGMENT = /* glsl */ `
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uFractal;
uniform sampler2D uGrayScott;
uniform float uHasGrayScott;
uniform float uTransition;
void main() {
  vec3 color = texture(uFractal, vUv).rgb;
  float alpha = 1.0;
  if (uHasGrayScott > 0.5) {
    float ink = texture(uGrayScott, vUv).r;
    float edge = 1.04 - uTransition * 1.04;
    alpha = smoothstep(edge - 0.04, edge + 0.04, ink);
  }
  outColor = vec4(color, alpha);
}
`;

function createFractalMaterial(THREE, resources, noiseTexture, paletteTexture) {
  const uniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uCameraWorld: { value: new THREE.Matrix4() },
    uNoise3D: { value: noiseTexture },
    uPaletteLut: { value: paletteTexture },
    uFov: { value: 34 },
    uPower: { value: 8 },
    uTime: { value: 0 },
    uLow: { value: 0 },
    uMid: { value: 0 },
    uHigh: { value: 0 },
    uKick: { value: 0 },
  };
  return resources.track(new THREE.ShaderMaterial({
    uniforms,
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: MANDELBULB_FRAGMENT,
    glslVersion: THREE.GLSL3,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  }));
}

function createUpscaleMaterial(THREE, resources, target, grayScottTexture) {
  return resources.track(new THREE.ShaderMaterial({
    uniforms: {
      uFractal: { value: target.texture },
      uGrayScott: { value: grayScottTexture ?? null },
      uHasGrayScott: { value: grayScottTexture ? 1 : 0 },
      uTransition: { value: 0 },
    },
    vertexShader: FULLSCREEN_VERTEX,
    fragmentShader: UPSCALE_FRAGMENT,
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  }));
}

function initializeAct2(state, ctx) {
  const { THREE } = ctx;
  const target = ctx.resources.track(new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
  }));
  const geometry = ctx.resources.track(new THREE.PlaneGeometry(2, 2));
  const noiseTexture = ctx.noiseVolumeTexture ?? createNoiseVolumeTexture(THREE, ctx.resources, ctx.seed ?? 1);
  const paletteTexture = ctx.paletteLutTexture ?? createCosinePaletteLutTexture(THREE, ctx.resources);
  const fractalMaterial = createFractalMaterial(THREE, ctx.resources, noiseTexture, paletteTexture);
  const upscaleMaterial = createUpscaleMaterial(THREE, ctx.resources, target, ctx.grayScottTexture);
  state.context = ctx;
  state.halfTarget = target;
  state.fractalMaterial = fractalMaterial;
  state.upscaleMaterial = upscaleMaterial;
  state.flightCamera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  state.screenCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  state.fractalScene = new THREE.Scene();
  state.fractalScene.add(new THREE.Mesh(geometry, fractalMaterial));
  state.upscaleScene = new THREE.Scene();
  state.upscaleScene.add(new THREE.Mesh(geometry, upscaleMaterial));
}

function updateAct2(state, frame) {
  if (!state.fractalMaterial) return;
  const timeSeconds = frame.t ?? 0;
  const uniforms = state.fractalMaterial.uniforms;
  const features = frame.audioFeatures ?? state.context.audioFeatures ?? {};
  act2CameraAt(timeSeconds, state.cameraPose);
  const pose = state.cameraPose;
  const camera = state.flightCamera;
  camera.position.set(pose.x, pose.y, pose.z);
  camera.lookAt(pose.targetX, pose.targetY, pose.targetZ);
  camera.updateMatrixWorld(true);
  camera.fov = pose.fov;
  camera.updateProjectionMatrix();
  uniforms.uCameraWorld.value.copy(camera.matrixWorld);
  uniforms.uFov.value = pose.fov;
  uniforms.uPower.value = act2PowerAt(timeSeconds);
  uniforms.uTime.value = timeSeconds;
  uniforms.uLow.value = features.low ?? 0;
  uniforms.uMid.value = features.mid ?? 0;
  uniforms.uHigh.value = features.high ?? 0;
  uniforms.uKick.value = features.kick ?? 0;
  state.upscaleMaterial.uniforms.uTransition.value = act2TransitionAt(timeSeconds);
  const mask = state.context.grayScottTexture ?? null;
  state.upscaleMaterial.uniforms.uGrayScott.value = mask;
  state.upscaleMaterial.uniforms.uHasGrayScott.value = mask ? 1 : 0;
}

function renderAct2(state, renderer, target) {
  renderer.setRenderTarget(state.halfTarget);
  renderer.clear();
  renderer.render(state.fractalScene, state.screenCamera);
  renderer.setRenderTarget(target ?? null);
  renderer.render(state.upscaleScene, state.screenCamera);
}

function resizeAct2(state, width, height) {
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);
  const halfWidth = Math.max(1, Math.floor(safeWidth * HALF_RESOLUTION));
  const halfHeight = Math.max(1, Math.floor(safeHeight * HALF_RESOLUTION));
  state.halfTarget?.setSize(halfWidth, halfHeight);
  if (state.fractalMaterial) state.fractalMaterial.uniforms.uResolution.value.set(halfWidth, halfHeight);
  if (state.flightCamera) {
    state.flightCamera.aspect = safeWidth / safeHeight;
    state.flightCamera.updateProjectionMatrix();
  }
}

function disposeAct2(state) {
  state.context = undefined;
  state.halfTarget = undefined;
  state.fractalMaterial = undefined;
  state.upscaleMaterial = undefined;
  state.flightCamera = undefined;
  state.screenCamera = undefined;
  state.fractalScene = undefined;
  state.upscaleScene = undefined;
}

/**
 * Create the Act Two scene; GPU objects are owned by the injected resource registry.
 * @returns {import('../core/contracts.js').Scene} Scene for the shared lifecycle.
 */
export function createAct2() {
  const state = {
    cameraPose: { x: 0, y: 0, z: 0, targetX: 0, targetY: 0, targetZ: 0, fov: 34 },
  };
  return {
    id: 'act2',
    init: (ctx) => initializeAct2(state, ctx),
    update: (frame) => updateAct2(state, frame),
    render: (renderer, target) => renderAct2(state, renderer, target),
    resize: (width, height) => resizeAct2(state, width, height),
    dispose: () => disposeAct2(state),
  };
}
