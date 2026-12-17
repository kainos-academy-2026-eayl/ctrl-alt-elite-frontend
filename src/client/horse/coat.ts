import * as THREE from 'three';

// One small, repeatable noise volume. Mips average away individual hairs at distance.
function coatNoise() {
  const size = 64;
  const data = new Uint8Array(size ** 3 * 2);
  let seed = 7921;
  for (let i = 0; i < data.length; i++) {
    seed = Math.imul(seed, 1664525) + 1013904223;
    data[i] = seed >>> 24;
  }
  const noise = new THREE.Data3DTexture(data, size, size, size);
  noise.format = THREE.RGFormat;
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.magFilter = THREE.LinearFilter;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  return noise;
}

const varyings = /* glsl */ `
  varying vec3 vCoatPosition;
  varying vec3 vGrain;
  varying vec3 vNap;
`;

const comb = /* glsl */ `
  // A smooth bend and its derivative keep the grain and lighting aligned.
  vec2 bend(float x) {
    float r = sqrt(x * x + 0.024);
    return 0.5 * vec2(x + r, 1.0 + x / r);
  }

  void combCoat(vec3 p) {
    vCoatPosition = p;
    // Up the face, down the neck, back over the ribs and down the quarters.
    vec2 sweep = -0.95 * vec2(p.x, 1.0) + 2.1 * bend(p.x + 1.46)
               - 0.98 * bend(p.x + 0.62) + 0.9 * bend(p.x - 0.65);
    vec2 leg = bend(1.63 - p.y);
    vGrain = vec3(p.x - leg.x, p.y + sweep.x + leg.x, p.z);
    vNap = normalMatrix * normalize(vec3(1.0 - leg.y, -sweep.y, 0.0));
  }
`;

const shade = /* glsl */ `
  vec3 p = vCoatPosition;
  vec2 pigment = texture(coatNoise, p * 0.078).rg - 0.5;
  vec2 dapple = texture(coatNoise, p * 0.31 + pigment.yxy * 0.02).rg - 0.5;

  // Bend locks and finer fibres together, breaking up the repeating volume.
  vec3 grain = vGrain + pigment.xyx * 0.034 + dapple.yxy * 0.006;
  vec2 locks = texture(coatNoise, grain * vec3(0.52, 4.8, 4.4)).rg - 0.5;
  vec2 hairs = texture(coatNoise, grain * vec3(1.38, 13.4, 12.7)).rg - 0.5;
  vec2 fur = hairs + 0.58 * locks;

  float warmth = 0.64 * pigment.x + 0.29 * dapple.x;
  float belly = (1.0 - smoothstep(1.34, 1.8, p.y))
              * (1.0 - smoothstep(0.4, 0.84, abs(p.x)));
  float points = 1.0 - smoothstep(0.55, 1.21, p.y);
  float muzzle = smoothstep(1.79, 2.08, -p.x + 0.45 * (2.2 - p.y))
               * smoothstep(1.5, 1.75, -p.x);
  diffuseColor.rgb *= 1.0 + warmth * vec3(0.78, 1.14, 1.32)
                    + belly * vec3(0.16, 0.38, 0.54);
  diffuseColor.rgb *= 1.0 - 0.46 * points;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.04, 0.022, 0.019), muzzle);
  diffuseColor.rgb *= 1.0 + 0.7 * fur.x;

  // Tiny ridges across the nap catch the key light. Soft amber fuzz at grazing angles.
  float edge = 1.0 - saturate(dot(normal, normalize(vViewPosition)));
  diffuseColor.rgb += vec3(0.061, 0.032, 0.016) * edge * edge * (1.0 + fur.x);
  normal = normalize(normal + 0.31 * fur.y * cross(normal, normalize(vNap)));
  roughnessFactor += 0.09 * points + 0.08 * muzzle - 0.15 * fur.x - 0.12 * pigment.y;
`;

export function createCoat(): THREE.MeshStandardMaterial {
  const coat = new THREE.MeshStandardMaterial({
    color: 0x994723,
    vertexColors: true,
    roughness: 0.51,
  });
  const noise = coatNoise();
  coat.addEventListener('dispose', () => noise.dispose());
  coat.onBeforeCompile = (shader) => {
    shader.uniforms.coatNoise = { value: noise };
    shader.vertexShader = `${varyings}${comb}${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\ncombCoat(position);',
    );
    shader.fragmentShader = `${varyings}
      uniform sampler3D coatNoise;
      ${shader.fragmentShader}`.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>\n${shade}`,
    );
  };
  return coat;
}
