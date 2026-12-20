// The sky of the first person view: a blue measured from a screenshot of the game, with clouds that were worked out
// beforehand (tools/make-sky.mjs). Each frame only looks up one picture, and only where nothing stands in front.
import * as THREE from 'three';

export const HORIZON = '#d4f3ff';
const vertexShader = `
varying vec3 way;
void main() {
  way = position;
  gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.);
  gl_Position.z = gl_Position.w; // behind everything
}`;
const fragmentShader = `
uniform sampler2D clouds;
uniform vec3 sun;
varying vec3 way;
void main() {
  vec3 d = normalize(way);
  float up = asin(clamp(d.y, 0., 1.)) / 1.5707963, e = up * 90.;
  vec3 sky = mix(vec3(212., 243., 255.), vec3(186., 232., 255.), smoothstep(-6., 15., e) * 1.25 - .25);
  sky = mix(sky, vec3(147., 198., 243.), smoothstep(8., 33., e));
  sky = mix(sky, vec3(98., 155., 214.), smoothstep(24., 90., e));
  float near = max(dot(d, sun), 0.);
  sky = mix(sky / 255., vec3(1.), .3 * pow(near, 5.) + .5 * pow(near, 90.));
  sky = mix(sky, vec3(1., .99, .95), smoothstep(.99955, .9998, near));
  vec4 c = texture2D(clouds, vec2(atan(d.x, d.z) / 6.2831853, pow(up, .6)));
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5; // or the blue shows bands
  gl_FragColor = vec4(mix(sky, c.rgb, c.a * smoothstep(0., .008, up)) + grain / 255., 1.);
}`;

/** sun: the direction the light comes from. Returns { mesh, dispose }. */
export function makeSky(sun) {
  const none = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  none.needsUpdate = true;
  const material = new THREE.ShaderMaterial({ vertexShader, fragmentShader, side: THREE.BackSide, depthWrite: false, uniforms: { clouds: { value: none }, sun: { value: sun.clone().normalize() } } });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 24), material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000; // after the build, so hidden sky costs nothing
  let gone = false, picture = null;
  import('/sky-picture.js').then(m => new THREE.TextureLoader().loadAsync(m.default)).then(t => {
    if (gone) return t.dispose();
    picture = t;
    t.generateMipmaps = false;
    t.minFilter = THREE.LinearFilter;
    t.wrapS = THREE.RepeatWrapping;
    material.uniforms.clouds.value = t;
  }).catch(() => {}); // a clear sky then
  return { mesh, dispose() { gone = true; picture?.dispose(); none.dispose(); material.dispose(); mesh.geometry.dispose(); } };
}
