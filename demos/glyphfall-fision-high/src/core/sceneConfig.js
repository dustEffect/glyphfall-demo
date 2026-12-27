// Per-scene tuning of GLYPHFALL (acts 1-4 and the shared camera), split out of config.js only to
// keep each file <= 300 lines. Pure data with no imports; config.js merges and deep-freezes it,
// so every module reads these values through `config` and never imports this file directly.

/** @type {Record<string, any>} Units are in the key name or the comment, as in config.js. */
export const sceneConfig = {
  letters: {
    count: 400,
    title: 'GLYPHFALL',
    fixedStepSeconds: 1 / 120,
    maxStepsPerFrame: 8,
    gravity: -9.8,
    restitution: 0.3,
    friction: 0.6,
    angularDamping: 0.98,
    bodyRadius: 0.42,
    hashCellSize: 0.9,
    hashTableSize: 1024,
    spawnHeight: 9,
    spawnSpread: 7,
    lettersPerKick: 2,
    /** Bar inside act 1 (1-based) where springs start pulling letters to the title. */
    guidanceStartActBar: 8,
    springStiffness: 18,
    springDamping: 6,
    titleLetterSpacing: 1.25,
    cameraFov: 20,
    cameraDistance: 38,
    cameraDollyWidth: 6,
    cameraTiltRadians: 0.55,
    /** The camera looks at this share of the spawn height while letters fall, then at the title row. */
    fallLookHeightShare: 0.5,
    /** Spawn spin per axis, up to this many radians per second either way. */
    spawnSpinRadiansPerSecond: 3,
    lights: { hemisphereIntensity: 1.1, keyIntensity: 2.4, keyPosition: [4, 12, 9] },
    ironMetalness: 0.55,
    /** Title emissive intensity: base plus gain per unit of the high band. */
    titleGlow: { base: 0.6, highGain: 1.4 },
    /** Floor edge in spawn spreads, and world units per paper tile on it. */
    floorSpreadFactor: 6,
    floorTileWorldSize: 4,
  },

  mandelbulb: {
    powerStart: 8,
    powerEnd: 3.2,
    maxSteps: 90,
    maxIterations: 8,
    bailout: 2,
    resolutionScale: 0.5,
    shadowSoftness: 12,
    shadowSteps: 24,
    aoSteps: 5,
    surfaceEpsilon: 0.0008,
    fovStart: 55,
    fovEnd: 28,
    flightStartDistance: 3.2,
    flightEndDistance: 1.25,
    /** Volumetric fog through the 3D noise volume (S:18): march steps, reach in world units,
     * noise texture repeats per world unit, density above the noise threshold, drift per second. */
    fog: { steps: 12, maxDistance: 3.5, noiseScale: 0.7, threshold: 0.55, density: 2.5, driftPerSecond: 0.05 },
  },

  attractors: {
    particleCount: 500000,
    /** Floor of the automatic reduction when float textures are too small (C:25). */
    minParticleCount: 65536,
    trailFade: 0.96,
    integrationStep: 0.004,
    pointSizePixels: 2.2,
    lorenz: { sigma: 10, rho: 28, beta: 8 / 3, scale: 0.035 },
    /** centerZ: middle of the Aizawa orbit in its native space (z spans about -0.5..1.5). */
    aizawa: { a: 0.95, b: 0.7, c: 0.6, d: 3.5, e: 0.25, f: 0.1, scale: 0.9, centerZ: 0.6 },
    thomas: { b: 0.208186, scale: 0.28 },
    orbitRadiusX: 6,
    orbitRadiusZ: 4,
    orbitMidRadiusGain: 1.5,
    orbitRadiansPerBar: 0.35,
    cameraFov: 26,
    /** Orbit height bob as a share of orbitRadiusZ. */
    cameraHeightRatio: 0.35,
    /** Share of each morph phase spent crossfading into the next attractor. */
    morphBlendShare: 0.3,
    /** Steps run at a seek so ?t lands on the attractor, not on the seed positions. */
    seekWarmupSteps: 240,
    /** Seeds and respawns are sampled inside SDF atlas glyphs (S:16): atlas half-width, z half-depth. */
    seed: { halfSize: 0.6, depth: 0.1, maxAttempts: 64 },
  },

  grayScott: {
    simulationSize: 512,
    iterationsPerFrame: 12,
    diffusionU: 1,
    diffusionV: 0.5,
    feed: 0.0545,
    kill: 0.062,
    timeStep: 1,
    /** 3x3 Laplacian weights: centre, edge neighbours, corner neighbours. */
    laplacian: { center: -1, edge: 0.2, corner: 0.05 },
    seedRadiusPixels: 6,
    seedsPerKick: 3,
    planeSegments: 256,
    planeWorldSize: 12,
    heightScale: 0.6,
    titleMaskThreshold: 0.5,
    cameraStartHeight: 3,
    cameraEndHeight: 14,
    cameraFov: 40,
    /** Ground distance from the plane centre where the pull-up starts. */
    pullUpStartGroundDistance: 7,
    /** Share of the simulation width the seeded title spans, and how often (bars) it is seeded again. */
    titleWidthFraction: 0.8,
    titleSeedIntervalBars: 2,
    /** Steps run once after a seek, so a jump past act 1 shows a grown pattern, not bare seeds. */
    seekWarmupIterations: 480,
    /** How many times the PBR maps tile across the plane. */
    pbrTileRepeat: 3,
  },

  camera: {
    near: 0.05,
    far: 200,
    shakeAmplitude: 0.06,
    shakeFrequencyHz: 17,
  },
};
