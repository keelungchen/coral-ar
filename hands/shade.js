// Soft shadows of the large animals on the coral and on the table, as if lit from straight above. They cost almost nothing to draw.
import * as THREE from 'three';

const MOST = 2;                  // as many large animals as there are kinds of them

/** Darkness at a place in the coral's space. casters: xyz place, w length; ways: xy direction of the body, z its width as a share of the length. */
const SHADOW = `
  uniform vec4 casters[${MOST}];
  uniform vec3 ways[${MOST}];
  float shadowAt(vec3 p) {
    float light = 1.;
    for (int i = 0; i < ${MOST}; i++) {
      vec4 c = casters[i];
      float up = c.y - p.y, soft = .30 + up * 3.;
      if (c.w < .001 || up < 0.) continue;
      vec2 d = p.xz - c.xz, way = ways[i].xy;
      float e = length(vec2(dot(d, way), dot(d, vec2(-way.y, way.x)) / ways[i].z)) / (.5 * c.w);
      light *= 1. - .55 / (1. + up * 9.) * (1. - smoothstep(1. - soft, 1. + soft, e));
    }
    return 1. - light;
  }`;

export class Shade {
  constructor() {
    this.uniforms = {
      casters: { value: Array.from({ length: MOST }, () => new THREE.Vector4()) }, ways: { value: Array.from({ length: MOST }, () => new THREE.Vector3(1, 0, 1)) },
      toCoral: { value: new THREE.Matrix4() },
    };
    const table = new THREE.MeshBasicMaterial({ color: '#000', transparent: true, depthWrite: false });
    this.#patch(table, 'diffuseColor.a *= shadowAt(vPlace);');
    this.table = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), table);
  }

  /** Makes a material of the coral darker where a shadow falls. */
  onto(material) { this.#patch(material, 'diffuseColor.rgb *= 1. - shadowAt(vPlace);'); }

  #patch(material, line) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms);
      shader.vertexShader = `uniform mat4 toCoral;\nvarying vec3 vPlace;\n${shader.vertexShader}`.replace('#include <project_vertex>', '#include <project_vertex>\n  vPlace = (toCoral * modelMatrix * vec4(transformed, 1.)).xyz;');
      shader.fragmentShader = `varying vec3 vPlace;\n${SHADOW}\n${shader.fragmentShader}`.replace('#include <map_fragment>', `#include <map_fragment>\n  ${line}`);
    };
    material.customProgramCacheKey = () => line;
  }

  /** giants: [{ at, nose, long, broad }] in the coral's space, whose place in the world is `world`. */
  cast(giants, world) {
    const { casters, ways, toCoral } = this.uniforms;
    toCoral.value.copy(world).invert();
    casters.value.forEach((caster, i) => {
      const giant = giants[i];
      if (!giant) { caster.w = 0; return; }
      caster.set(giant.at.x - giant.nose.x * giant.long * .05, giant.at.y, giant.at.z - giant.nose.z * giant.long * .05, giant.long);
      const flat = Math.hypot(giant.nose.x, giant.nose.z) || 1;
      ways.value[i].set(giant.nose.x / flat, giant.nose.z / flat, giant.broad);
    });
  }
}
