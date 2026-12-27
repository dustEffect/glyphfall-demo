// Shared vertex shader of every full-screen pass (C:57): one quad or triangle, already in clip space.

/**
 * Passes `vUv` through and writes `position.xy` straight to clip space. Works with a
 * PlaneGeometry(2, 2) and with the full-screen triangle of three's ShaderPass. Fragment
 * shaders declare `varying vec2 vUv;`.
 * @type {string}
 */
export const fullscreenVertex = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
