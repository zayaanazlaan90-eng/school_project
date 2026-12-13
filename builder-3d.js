import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const container = document.querySelector('.checker-frame') || document.body;

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(
    60,
    container.clientWidth / Math.max(1, container.clientHeight),
    0.1,
    1000
);
camera.position.set(2.5, 2, 3.5);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

// Style canvas so it sits cleanly inside .checker-frame
renderer.domElement.style.position = 'absolute';
renderer.domElement.style.inset = '0';
renderer.domElement.style.width = '100%';
renderer.domElement.style.height = '100%';
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

const ambientLight = new THREE.AmbientLight(0xffffff, 0.8);
scene.add(ambientLight);

const dirLight = new THREE.DirectionalLight(0x38bdf8, 1.5);
dirLight.position.set(4, 6, 5);
scene.add(dirLight);

const geometry = new THREE.BoxGeometry(1.2, 1.2, 1.2);
const material = new THREE.MeshStandardMaterial({
    color: 0x00c6ff,
    roughness: 0.35,
    metalness: 0.2
});
const cube = new THREE.Mesh(geometry, material);
scene.add(cube);

window.addEventListener('resize', () => {
    const width = container.clientWidth;
    const height = Math.max(1, container.clientHeight);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    renderer.setSize(width, height);
});

function animate() {
    requestAnimationFrame(animate);
    cube.rotation.x += 0.008;
    cube.rotation.y += 0.012;
    controls.update();
    renderer.render(scene, camera);
}
animate();

let baseMesh;

function createBaseFromDimensions(width, depth, height = 0.4) {
  if (baseMesh) {
    scene.remove(baseMesh);
    baseMesh.geometry.dispose();
  }

  const geometry = new THREE.BoxGeometry(width, height, depth);
  const material = new THREE.MeshStandardMaterial({ color: 0x1d9bf0 });
  baseMesh = new THREE.Mesh(geometry, material);

  // Sit flush on y = 0
  baseMesh.position.set(0, height / 2, 0);
  scene.add(baseMesh);
}

window.updateArchitectureBase = function (expr) {
  // Convert caret power notation like x^2 to JS **
  const normalized = expr.replace(/\^/g, "**");

  // Sample across x from -5 to 5 to get a span/length from the equation
  const samples = [];
  for (let x = -5; x <= 5; x += 1) {
    const fn = new Function("x", `return (${normalized});`);
    const val = Number(fn(x));
    if (Number.isFinite(val)) samples.push(Math.abs(val));
  }

  const avg = samples.length
    ? samples.reduce((a, b) => a + b, 0) / samples.length
    : 4;

  const length = Math.min(Math.max(avg, 1), 16);
  const width = Math.min(Math.max(avg * 0.6, 1), 12);
  createBaseFromDimensions(length, width, 0.5);
};