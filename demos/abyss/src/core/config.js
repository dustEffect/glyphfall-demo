// The single home of every project constant (rule 5): no magic numbers
// outside; GLSL-only tuning is named #defines, shared values are uniforms.

export const CONFIG = {
  // Fixed PRNG seed; Math.random is forbidden project-wide (determinism).
  seed: 0x5eed170,

  palette: {
    abyss: '#020b14',
    abyssMid: '#06304a',
    bioluminescence: '#1de9b6',
    magenta: '#ff3d9a',
    surface: '#9fe8ff',
    rift: '#5a0a1c',
    ventCore: '#ff6a1a',
  },

  // Music and timeline grid: 140 BPM, 70 bars = 120 s, drops at act starts.
  bpm: 140, bars: 70, beatsPerBar: 4, stepsPerBar: 16,
  totalSeconds: 120, barSeconds: 120 / 70, drops: [15, 33, 53],

  // Procedural texture sizes in texels (PBR sets, Gray-Scott, volume noise, LUT).
  textures: { pbr: 1024, reactionDiffusion: 256, volumeNoise: 32, lut: 256 },

  // T4 procedural assets: tuning for the pure generators and the GPU
  // Gray-Scott (decisions D11/D13/D14). Colors are palette-style hex strings,
  // parsed to 0..1 rgb by src/assets/index.js (the single parsing point).
  assets: {
    chunkRows: 128, // texture generator row bands between progress yields
    // Yield fallback (ms): rAF wins in real browsers (~16 ms < this); headless
    // virtual-time runs have no frame cadence, so this keeps them unstalled (D18).
    yieldTimeoutMs: 50,
    noise3D: { lattice: 8, octaveFrequency: 2, octaveGain: 0.5, bandSlices: 4 },
    sand: {
      // Directional wave vectors [kx, ky] in cycles per texture width; the
      // mismatched pairs make the ripples anisotropic. Phases come from rng.
      waves: [[22, 3, 0.5], [5, 11, 0.3], [2, 1, 0.2]],
      warpLattice: 8, warpStrength: 0.35,
      grainLattice: 64, grainAmount: 0.06,
      normalStrength: 2.2, roughnessBase: 0.72, roughnessSlope: 0.5,
      albedoDeep: '#4a4436', albedoLight: '#9a8f74',
    },
    basalt: {
      // Columnar voronoi: more cells vertically than horizontally gives the
      // tall-column look; the grid wraps, so the texture stays tileable.
      cellsX: 9, cellsY: 14, crackWidth: 0.22, grooveDepth: 0.4,
      heightVariation: 0.16, noiseLattice: 32, noiseAmount: 0.1,
      normalStrength: 3.0, roughnessBase: 0.58, roughnessSlope: 0.9,
      albedoCrack: '#12161c', albedoTop: '#3c434c',
    },
    coral: { albedoLow: '#0d1a24', albedoHigh: '#2e7a68', gamma: 0.8 },
    lut: { alphaFrom: 0.15, alphaTo: 0.9, gamma: 0.75 },
    grayScott: {
      du: 0.2097, dv: 0.105, feed: 0.0545, kill: 0.062, // coral-growth set
      iterations: 800, iterationChunk: 40,
      seedSpots: 24, seedRadius: 0.03, seedValue: 0.5,
    },
    geometry: {
      // Kelp ribbon: tapered strip (wide base -> narrow tip); the vertex
      // shader adds the sine+curl bend from the per-vertex along value.
      kelp: {
        segments: 12, height: 3.0, baseWidth: 0.24, tipWidth: 0.06,
        curve: 0.3, curveBias: 0.6, lean: 0.08, widthJitter: 0.15,
      },
      // Fish loft: body along a profile spline (control points [t, radius];
      // t=0 tail peduncle, t=1 snout), cosine-interpolated, plus tail and
      // pectoral fins; the swim wave reads the per-vertex axial value.
      fish: {
        rings: 24, segments: 12, length: 1.0, maxRadius: 0.16,
        sideSquash: 0.55, bend: 0.03, radiusJitter: 0.04,
        profile: [[0, 0.015], [0.1, 0.035], [0.3, 0.12], [0.55, 0.16],
          [0.78, 0.13], [0.92, 0.07], [1, 0.015]],
        tailSpan: 0.17, tailNotch: 0.09, tailBaseHalf: 0.03,
        pectoralAt: 0.7, pectoralSpan: 0.09, pectoralDrop: 0.05,
      },
      // Jellyfish bell: lathe profile (apex -> rim) with organic noise.
      jellyBell: {
        samples: 64, radius: 1.0, height: 0.75, sweep: 1.85,
        noise: 0.09, lattice: 6, latheSegments: 28,
      },
      // Tentacle ribbon (decision D4): the kelp generator reused with thin
      // strip params; the vertex shader hangs it from the bell rim and the
      // along value drives the analytic cascade lag.
      tentacle: {
        segments: 12, height: 2.4, baseWidth: 0.055, tipWidth: 0.012,
        curve: 0.2, curveBias: 0.55, lean: 0.06, widthJitter: 0.35,
      },
    },
  },

  // GPU particle systems and creature counts (acceptance counters, D15).
  particles: { marineSnow: 200000, ventSmoke: 500000 },
  kelp: 3000,
  jellyfish: 12,
  tentaclesPerJellyfish: 40,

  // Performance budgets: startup wall time and the dynamic resolution
  // scaler bounds (the scaler itself is T3's; the bounds live here).
  startupBudgetSeconds: 6,
  maxPixelRatio: 2,
  frameTime: {
    slowMs: 22,
    fastMs: 14,
    scaleDownAfterSeconds: 1,
    scaleUpAfterSeconds: 3,
    minRenderScale: 0.6,
    renderScaleStep: 0.1,
    averageRate: 4, // EMA rate (1/s) of the frame-time moving average
  },

  // Postfx chain (T3): bloom bounds. Strength = base + low * range, so the
  // 0.4-0.7 band follows features.low (contract POS-PROCESSAMENTO).
  postfx: {
    bloomThreshold: 0.85,
    bloomStrengthBase: 0.4,
    bloomStrengthRange: 0.3,
    bloomRadius: 0.4,
  },

  swing: 0,
  transitionWindowBars: 2,

  // Adaptive auto-gain for the analyser bands: per-update decay of the
  // moving maximum (audioFeatures.js).
  bandNormalizer: { decayPerUpdate: 0.995 },

  // Web Audio synth (T2). All tuning lives here so no module carries magic
  // numbers: sequencer lookahead timing, the uKick envelope, the analyser
  // bands, and the fx (reverb/delay/sidechain) parameters.
  audio: {
    lookaheadMs: 25,        // sequencer setTimeout period
    scheduleWindowMs: 100,  // how far ahead events are scheduled
    kickDecaySeconds: 0.25, // uKick exponential decay to ~0
    analyserFftSize: 2048,
    analyserSmoothing: 0.8,
    bands: { low: [20, 150], mid: [150, 2000], high: [2000, 12000] },
    reverbSeconds: 2.5,     // generated impulse-response length
    sidechainDuck: 0.25,    // bass/pad gain multiplier at the duck trough
  },

  // Deep-water column model (descent scene; all values reach shaders as
  // uniforms, so the GLSL side carries no numbers either).
  water: {
    maxDepth: 150,          // metres mapped to full depth in the gradient
    columnReach: 14,        // extra metres of water oblique rays cross
    absorption: [0.03, 0.018, 0.01], // Beer-Lambert per channel: R decays fastest
    fogDensity: 0.012,
    noiseScale: 3.0,
    glowDecay: 0.05,
    glowStrength: 0.35,
    // God rays (spec SHADERS-CHAVE): shafts from the surface modulated by
    // wave interference; shaft shapes are named #defines in the descent GLSL.
    godRays: { strength: 0.55, depthFalloff: 2.2 },
  },
  camera: {
    descentFovFrom: 55, // act 1 camera fov curve (timeline data references this)
    descentFovTo: 70,
    descentSpeed: 1.3,  // metres per second of vertical descent
    spiralRadius: 0.6,  // act 1 "leve espiral": horizontal radius of the spiral
    spiralTurns: 1.5,   // act 1 spiral turns across the act
    reefFov: 70,        // act 2 camera fov (timeline data references this)
    attractor: { center: [0, -26, 0], radii: [14, 3, 10], speed: 0.09, phase: 0.7 }, // D41 source (school+camera)
    lookAtLead: 0.4, gazeCenterBias: 0.5, // act 2 lookAt lead / act 3 gaze bias (timeline data reads)
    // uKick shake on the drops: offset/roll amplitudes + jitter frequency.
    shake: { position: 0.22, roll: 0.012, frequency: 47 },
    near: 0.1, far: 500,
  },

  // Contract UI (T6): title scroller motion (px, px/s, rad). Sizes live in
  // index.html CSS; these are the only numbers the scroller math needs.
  ui: { scrollerSpeed: 60, waveAmplitude: 6, waveFrequency: 0.55, waveSpeed: 2.2 },

  // Marine snow (decisions D8/D12): one shared GPU particle system.
  // gridX*gridY is the 200k count; reduceFactors shrink it automatically
  // when a simulation texture allocation fails, and the achieved count is
  // what gets registered (D15).
  snow: {
    gridX: 500, gridY: 400, reduceFactors: [1, 0.5, 0.25],
    halfWidth: 45, topY: 2, bottomY: -64,
    fallSpeed: 0.5, curlStrength: 0.85, curlScale: 0.13, curlDrift: 0.03,
    pointSize: 3.0, pointRefDistance: 16, pointReferenceHeight: 720,
    lightFalloff: 0.05, brightness: 0.5, lowBoost: 0.5, midBoost: 0.25,
  },

  // Fish school (decision D5): 64x64 GPU boids (32 hash-sampled neighbors)
  // + instanced loft render. The neighbor sample count is a shader #define
  // (compile-time loop bound); everything else reaches shaders as uniforms.
  // Color keys reference the palette (single source, contract rule 5).
  fish: {
    count: 4096, grid: 64, spawnRadius: 12, scale: 1.0,
    colorFromKey: 'surface', colorToKey: 'bioluminescence', colorVariation: 0.55,
    swim: { frequency: 8.0, speed: 6.5, amplitude: 0.15, cruiseSpeed: 2.4 },
    boids: {
      neighborRadius: 5.5, separationRadius: 1.9,
      wSeparation: 1.6, wAlignment: 0.9, wCohesion: 0.5, wAttractor: 0.85,
      wander: 0.4, maxSpeed: 4.2, minSpeed: 1.1, damping: 0.985,
      halfWidth: 34, minY: -36, maxY: -14, boundarySoftness: 7,
    },
    caustics: { scale: 0.11, strength: 0.5 },
  },

  // Act-2 reef scene. Kelp/rock colors, counts and light accents live here
  // (palette keys only - no generic cyan/magenta ramp); kelp bend and rock
  // deformation GLSL tuning are named #defines in their modules.
  reef: {
    floorY: -40, floorSize: 260, floorSegments: 96, sandRepeat: 24,
    ripple: { swell: 0.5, swellFreq: 0.06, ripple: 0.22, rippleFreq: 0.33 },
    kelp: {
      clusters: 42, clusterRadius: 3.4, scatterRadius: 56, minClearing: 8,
      minHeight: 2.2, maxHeight: 5.4,
      colorBase: '#16382a', colorTip: '#2e7a68',
    },
    rocks: {
      coralVariants: 2, coralInstances: 9, basaltInstances: 10,
      minRadius: 1.6, maxRadius: 4.6, scatterRadius: 58,
      deformAmplitude: 0.38, squash: 0.62, sink: 0.18,
    },
    fog: { density: 0.016 },
    light: {
      surfaceIntensity: 1.3, ambientIntensity: 0.55,
      direction: [30, 80, 20], // surface light direction (fish shader shares it)
      accents: [
        { colorKey: 'bioluminescence', intensity: 30, distance: 34, position: [-16, -36, 10] },
        { colorKey: 'bioluminescence', intensity: 22, distance: 30, position: [20, -35, -14] },
        { colorKey: 'magenta', intensity: 16, distance: 26, position: [4, -37, 24] },
      ],
    },
    caustics: {
      scale: 0.075, strength: 0.5, fadeRadius: 62, drift: 0.02, overlayLift: 0.4,
      lightFade: 0.55, // surface light reaching the floor at reef depth
    },
    camera: { followDistance: 13, height: 7, smoothing: 2.4 },
  },

  // Act 4 vent (T5b): raymarched chimney + plume at half resolution (spec
  // SHADERS-CHAVE); march counts interpolate into named #defines in vent.js.
  vent: {
    position: [0, 0], height: 9, baseRadius: 2.3, topRadius: 0.85, // base xz + mouth height (m)
    plumeHeight: 16, plumeTopRadius: 3.6, marchSteps: 40, plumeSteps: 48, // spec: 48 plume steps
    maxDistance: 55, marchRelax: 0.75, displacement: 0.55, displacementScale: 0.55,
    plumeNoiseScale: 0.42, plumeRiseSpeed: 0.55, plumeEmission: 0.6, plumeAbsorption: 0.6, crackGlow: 1.5,
  },

  // Shared thermal ramp (T5b): vent plume + smoke render through ONE ramp
  // (rule 6, gfx/glsl/thermal.js): black/rift body -> red -> orange core.
  thermal: { cold: '#170509', mid: '#9e1b2e', coreKey: 'ventCore' },

  // Vent smoke (T5b, D12): 500k GPU particles (1000x500); reduceFactors
  // shrink the grid on allocation failure, achieved count registers (D15).
  smoke: {
    gridX: 1000, gridY: 500, reduceFactors: [1, 0.5, 0.25], buoyancy: 2.6, turbulence: 1.15,
    coolRate: 0.14, spread: 0.5, spawnRadius: 0.6, spawnSpread: 2.6, // m/s terms + column radii
    pointSize: 3.6, pointRefDistance: 22, pointReferenceHeight: 720, opacity: 0.012, highBoost: 0.8,
  },

  // Acts 3-4 "abyss" (T5b): floor, fog, camera choreography (act 3 slalom
  // + hero linger, act 4 approach + pull-up), jellyfish field, chain wave
  // (spec: 1 unit/s from the camera), act-4 snow convergence to "ABYSS".
  // Camera/lookAt entries are floor-relative offsets.
  abyss: {
    floorY: -56, floorSize: 240, floorSegments: 80, basaltRepeat: 18, sandPatchRadius: 7.5, sandRepeat: 5, fog: { density: 0.011 },
    light: { ambientIntensity: 0.5, ventIntensity: 30, ventDistance: 46 },
    camera: {
      fov: 62, loopPeriodBars: 20, lingerSeconds: 3, lingerFraction: 0.02, // two loops per act; slow hero drift
      // Act 3 slalom loop points: [radius, height above floor, angle deg].
      loopPoints: [
        [9.5, 9.0, 0], [8.3, 8.3, 45], [10.4, 9.9, 90], [8.9, 7.9, 135],
        [9.9, 9.4, 180], [8.5, 8.6, 225], [10.2, 10.1, 270], [9.1, 8.1, 315],
      ],
      lookAhead: 0.025, smoothing: 2.4, gazeBlendSeconds: 8,
      approachFraction: 0.65, gazeFraction: 0.25, // act 4 approach / gaze blends
      closePosition: [0, 12, 18], closeLookAt: [0, 14, 0], pullUpRise: 10, pullUpBack: 4, pullUpLookAt: [0, 16, 0],
    },
    jellyfish: {
      fieldRadius: 16, minY: 6, maxY: 15, minPathDistance: 1.4, chimneyClearance: 2.6, corridorClearance: 2.4,
      scaleMin: 0.8, scaleMax: 1.3, pulsePeriodBars: 4, contract: 0.34, stretch: 0.16,
      bobAmplitude: 0.25, bobFrequency: 0.45, fresnelPower: 2.6, rimGain: 0.5, opacity: 0.82,
      emissiveBase: 0.22, pulseEmissive: 0.5, highBoost: 1.6, ignitionHold: 0.3, ignitionFlash: 0.5,
      tentacleSway: 0.3, tentacleLag: 0.55, tentacleSwayFreq: 2.2,
      // Hero cluster beside the entry point: the chain wave is framed during
      // the transition window without blocking the camera.
      clusterCount: 5, clusterSide: 2.4, clusterAhead: 0.6, clusterSpread: 1.1, clusterScaleMin: 0.55, clusterScaleMax: 0.9,
      // Palette keys only (rule 5): bell glow, rim, tentacle body/tip.
      glowKey: 'bioluminescence', rimKey: 'surface', tentacleDeepKey: 'abyss', tentacleGlowKey: 'bioluminescence',
    },
    heroWave: { speed: 1.0, ramp: 0.6 }, // spec: the wave runs at 1 unit/s
    convergence: {
      startProgress: 0.55, text: 'ABYSS', canvasWidth: 256, canvasHeight: 64, threshold: 110,
      font: '700 46px monospace', textWidth: 15, textHeight: 4.2, textRise: 13, textZ: 4, targetJitter: 0.06,
    },
  },

  debug: {
    sampleIntervalSeconds: 1,
    lumaWidth: 16,
    lumaHeight: 9,
    lumaWeights: [0.2126, 0.7152, 0.0722], // Rec.709
    maxDeltaSeconds: 0.1, // dt clamp across tab switches / first frame
  },
};