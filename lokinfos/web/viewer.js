/* 3D viewer for one model file. Loaded only when a model is opened. */
import * as THREE from 'three';
import { OrbitControls } from './vendor/controls/OrbitControls.js';

async function load(url) {
  const type = url.split('.').pop();
  if (type === 'stl') {
    const { STLLoader } = await import('./vendor/loaders/STLLoader.js');
    const geometry = await new STLLoader().loadAsync(url);
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      color: geometry.hasAttribute('color') ? 0xffffff : 0x9aa7ae, vertexColors: geometry.hasAttribute('color'), roughness: 0.6,
    }));
    mesh.rotation.x = -Math.PI / 2;   // STL files have Z pointing up
    return mesh;
  }
  if (type === 'obj') {
    const { OBJLoader } = await import('./vendor/loaders/OBJLoader.js');
    return new OBJLoader().loadAsync(url);
  }
  const [{ GLTFLoader }, { DRACOLoader }] = await Promise.all([
    import('./vendor/loaders/GLTFLoader.js'), import('./vendor/loaders/DRACOLoader.js')]);
  const draco = new DRACOLoader().setDecoderPath('vendor/draco/');
  try {
    return (await new GLTFLoader().setDRACOLoader(draco).loadAsync(url)).scene;
  } finally {
    draco.dispose();
  }
}

/** Show the model in box. It cleans up after itself once box leaves the page. */
export async function showModel(box, url) {
  const model = await load(url);
  const holder = new THREE.Group();
  holder.add(model);
  const bounds = new THREE.Box3().setFromObject(holder);
  if (bounds.isEmpty()) throw new Error('empty model');
  // Any unit and any position: centre it and make the longest side 10 long.
  const size = bounds.getSize(new THREE.Vector3());
  const scale = 10 / (Math.max(size.x, size.y, size.z) || 1);
  holder.scale.setScalar(scale);
  holder.position.copy(bounds.getCenter(new THREE.Vector3())).multiplyScalar(-scale);

  const scene = new THREE.Scene();
  const turn = new THREE.Group();   // tilted by the button, around the middle
  turn.add(holder);
  scene.add(turn, new THREE.HemisphereLight(0xffffff, 0x8a8f94, 2.4));
  const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 500);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(3, 6, 4);
  camera.add(sun);                  // light from the viewer, so no side is ever black
  scene.add(camera);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.domElement.setAttribute('aria-label', '3D-Modell');
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minDistance = 2;
  controls.maxDistance = 60;
  let dirty = true;
  controls.addEventListener('change', () => { dirty = true; });
  const reset = () => {
    turn.rotation.set(0, 0, 0);
    camera.position.set(9, 6, 16);
    controls.target.set(0, 0, 0);
    controls.update();
    dirty = true;
  };
  reset();
  box.replaceChildren(renderer.domElement);

  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = box;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    dirty = true;
  });
  resize.observe(box);

  const frame = () => {
    if (!renderer.domElement.isConnected) {
      resize.disconnect();
      controls.dispose();
      model.traverse(o => {
        o.geometry?.dispose();
        for (const m of [o.material].flat().filter(Boolean)) {
          Object.values(m).forEach(v => v?.isTexture && v.dispose());
          m.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss();
      return;
    }
    if (dirty) {
      dirty = false;
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  };
  frame();
  return { reset, tilt: () => { turn.rotation.x += Math.PI / 2; dirty = true; } };
}
