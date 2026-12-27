// Shaders of the act 4 living skin (S:24): the Gray-Scott heightmap plane with Sobel normals and
// metal-rough PBR, plus the title mask that seeds the GLYPHFALL letters into the simulation.
import { config } from '../../core/config.js';
import { defineBlock } from './defines.js';
import { glyphAtlasChunk } from './sdf.js';

/**
 * Defines both skin shaders share: simulation size, plane size, height scale and tiling.
 * @returns {string} `#define` lines to prepend to skinVertex and skinFragment.
 */
export function skinDefines() {
  const { simulationSize, planeWorldSize, heightScale } = config.grayScott;
  return defineBlock({
    SIM_SIZE: simulationSize, PLANE_WORLD_SIZE: planeWorldSize, HEIGHT_SCALE: heightScale, TILE_REPEAT: config.grayScott.pbrTileRepeat,
  });
}

/**
 * Displaces the plane (already lying in xz, +y up, uv u along +x and v along -z) by the
 * catalyst v of the Gray-Scott state (green channel) times HEIGHT_SCALE. The state is read
 * with textureLod: vertex shaders have no derivatives for mip selection. Uniform: uState.
 * @type {string}
 */
export const skinVertex = /* glsl */ `
uniform sampler2D uState;
varying vec2 vUv;
varying vec3 vWorldPosition;

void main() {
  float height = textureLod(uState, uv, 0.0).g * HEIGHT_SCALE;
  vec4 world = modelMatrix * vec4(position + vec3(0.0, height, 0.0), 1.0);
  vUv = uv;
  vWorldPosition = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

/**
 * Sobel normal of the heightmap. The 3x3 Sobel sum is 8 times the per-texel slope; texels are
 * PLANE_WORLD_SIZE / SIM_SIZE world units apart, and v runs along -z, hence the sign of z.
 */
const sobelNormalChunk = /* glsl */ `
const float SOBEL_NORMALISER = 8.0;

float heightAt(vec2 uv) {
  return texture2D(uState, uv).g * HEIGHT_SCALE;
}

vec3 sobelNormal(vec2 uv) {
  vec2 texel = vec2(1.0 / SIM_SIZE);
  float topLeft = heightAt(uv + vec2(-texel.x, texel.y));
  float top = heightAt(uv + vec2(0.0, texel.y));
  float topRight = heightAt(uv + texel);
  float left = heightAt(uv - vec2(texel.x, 0.0));
  float right = heightAt(uv + vec2(texel.x, 0.0));
  float bottomLeft = heightAt(uv - texel);
  float bottom = heightAt(uv - vec2(0.0, texel.y));
  float bottomRight = heightAt(uv + vec2(texel.x, -texel.y));
  float alongU = (topRight + 2.0 * right + bottomRight) - (topLeft + 2.0 * left + bottomLeft);
  float alongV = (topLeft + 2.0 * top + topRight) - (bottomLeft + 2.0 * bottom + bottomRight);
  float texelWorld = PLANE_WORLD_SIZE / SIM_SIZE;
  vec2 slope = vec2(alongU, alongV) / (SOBEL_NORMALISER * texelWorld);
  return normalize(vec3(-slope.x, 1.0, slope.y));
}
`;

/**
 * Metal-rough Cook-Torrance: GGX distribution, Smith-Schlick visibility, Schlick Fresnel.
 * `shadePbr(albedo, roughness, metalness, normal, viewDirection, lightDirection) -> vec3`
 * is the radiance of a unit white light (diffuse plus specular, times n.l).
 */
const pbrChunk = /* glsl */ `
const float PBR_PI = 3.14159265359;
const float DIELECTRIC_F0 = 0.04;
const float MIN_ROUGHNESS = 0.045;
const float MIN_DOT = 1.0e-4;
const float FRESNEL_POWER = 5.0;

vec3 shadePbr(vec3 albedo, float roughness, float metalness, vec3 normal, vec3 viewDirection, vec3 lightDirection) {
  vec3 halfVector = normalize(viewDirection + lightDirection);
  float nDotL = max(dot(normal, lightDirection), 0.0);
  float nDotV = max(dot(normal, viewDirection), MIN_DOT);
  float nDotH = max(dot(normal, halfVector), 0.0);
  float vDotH = max(dot(viewDirection, halfVector), 0.0);
  float alpha = max(roughness * roughness, MIN_ROUGHNESS);
  float alphaSquared = alpha * alpha;
  float denominator = nDotH * nDotH * (alphaSquared - 1.0) + 1.0;
  float distribution = alphaSquared / (PBR_PI * denominator * denominator);
  float k = alpha * 0.5;
  float visibility = 1.0 / ((nDotV * (1.0 - k) + k) * (nDotL * (1.0 - k) + k) * 4.0 + MIN_DOT);
  vec3 f0 = mix(vec3(DIELECTRIC_F0), albedo, metalness);
  vec3 fresnel = f0 + (1.0 - f0) * pow(1.0 - vDotH, FRESNEL_POWER);
  vec3 diffuse = (1.0 - fresnel) * (1.0 - metalness) * albedo / PBR_PI;
  return (diffuse + fresnel * distribution * visibility) * nDotL;
}
`;

/**
 * Paper where the substrate rests, matte iron where the catalyst grew (S:16), blended by v.
 * The PBR normal map is laid over the Sobel normal in a frame built from it (tangent +x along
 * u, bitangent -z along v). The reaction front glows with the signal emissive map, scaled by
 * the high band (S:16) and the kick. Uniforms: uState; uPaperAlbedo, uPaperNormal,
 * uPaperRoughness, uPaperAo and the same four for uIron; uSignalEmissive, uHigh, uKick.
 * Prepend skinDefines().
 * @type {string}
 */
export const skinFragment = /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uPaperAlbedo;
uniform sampler2D uPaperNormal;
uniform sampler2D uPaperRoughness;
uniform sampler2D uPaperAo;
uniform sampler2D uIronAlbedo;
uniform sampler2D uIronNormal;
uniform sampler2D uIronRoughness;
uniform sampler2D uIronAo;
uniform sampler2D uSignalEmissive;
uniform float uHigh;
uniform float uKick;
varying vec2 vUv;
varying vec3 vWorldPosition;

${sobelNormalChunk}
${pbrChunk}

const vec2 INK_RANGE = vec2(0.12, 0.28);
const vec2 FRONT_RANGE = vec2(0.05, 0.16);
const float IRON_METALNESS = 0.55;
const vec3 KEY_DIRECTION = vec3(-0.45, 0.8, 0.35);
const float KEY_INTENSITY = 2.6;
const vec3 SKY_AMBIENT = vec3(0.16, 0.15, 0.14);
const vec3 GROUND_AMBIENT = vec3(0.03, 0.03, 0.035);
const float EMISSIVE_BASE = 0.15;
const float EMISSIVE_HIGH_GAIN = 0.9;
const float EMISSIVE_KICK_GAIN = 0.5;

vec3 detailNormal(vec3 baseNormal, vec3 mapSample) {
  vec3 tangent = normalize(vec3(1.0, 0.0, 0.0) - baseNormal * baseNormal.x);
  vec3 bitangent = cross(baseNormal, tangent);
  vec3 local = mapSample * 2.0 - 1.0;
  return normalize(tangent * local.x + bitangent * local.y + baseNormal * local.z);
}

void main() {
  vec2 tiled = vUv * TILE_REPEAT;
  float catalyst = texture2D(uState, vUv).g;
  float ink = smoothstep(INK_RANGE.x, INK_RANGE.y, catalyst);
  vec3 albedo = mix(texture2D(uPaperAlbedo, tiled).rgb, texture2D(uIronAlbedo, tiled).rgb, ink);
  vec3 normalSample = mix(texture2D(uPaperNormal, tiled).rgb, texture2D(uIronNormal, tiled).rgb, ink);
  float roughness = mix(texture2D(uPaperRoughness, tiled).r, texture2D(uIronRoughness, tiled).r, ink);
  float occlusion = mix(texture2D(uPaperAo, tiled).r, texture2D(uIronAo, tiled).r, ink);
  vec3 normal = detailNormal(sobelNormal(vUv), normalSample);
  vec3 viewDirection = normalize(cameraPosition - vWorldPosition);
  vec3 lit = KEY_INTENSITY * shadePbr(albedo, roughness, IRON_METALNESS * ink, normal, viewDirection, normalize(KEY_DIRECTION));
  vec3 ambient = mix(GROUND_AMBIENT, SKY_AMBIENT, normal.y * 0.5 + 0.5) * albedo * occlusion;
  float front = smoothstep(FRONT_RANGE.x, FRONT_RANGE.y, catalyst) * (1.0 - ink);
  float glow = EMISSIVE_BASE + EMISSIVE_HIGH_GAIN * uHigh + EMISSIVE_KICK_GAIN * uKick;
  vec3 emissive = texture2D(uSignalEmissive, tiled).rgb * front * glow;
  gl_FragColor = vec4(lit + ambient + emissive, 1.0);
}
`;

/**
 * Title mask for grayScott.seedFromMask: the title's glyph coverage from the SDF atlas, in a
 * row centred in the simulation's uv square (red = coverage). Uniforms: uSdfAtlas,
 * uAtlasGrid (columns, rows), uGlyphs (glyph indices), uOrigin (uv of the row's lower left),
 * uCellSize (uv size of one square glyph tile). Needs TITLE_LENGTH (int) defined before it.
 * @type {string}
 */
export const titleMaskFragment = /* glsl */ `
uniform sampler2D uSdfAtlas;
uniform vec2 uAtlasGrid;
uniform float uGlyphs[TITLE_LENGTH];
uniform vec2 uOrigin;
uniform float uCellSize;
varying vec2 vUv;

${glyphAtlasChunk}

void main() {
  vec2 cell = (vUv - uOrigin) / uCellSize;
  int slot = int(floor(cell.x));
  bool inside = slot >= 0 && slot < TITLE_LENGTH && cell.y >= 0.0 && cell.y <= 1.0;
  float coverage = inside ? glyphCoverage(uSdfAtlas, uGlyphs[slot], vec2(fract(cell.x), cell.y), uAtlasGrid) : 0.0;
  gl_FragColor = vec4(coverage, coverage, coverage, 1.0);
}
`;
