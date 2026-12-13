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
camera.position.set(5, 4, 7);

const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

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
    if (cube.visible) {
        cube.rotation.x += 0.008;
        cube.rotation.y += 0.012;
    }
    controls.update();
    renderer.render(scene, camera);
}
animate();

let baseMesh;
let lastDimensions = null;
let currentMaterialType = 'concrete'; // 'concrete' or 'wood'

function normalizeEquation(expr) {
    return String(expr || '')
        .trim()
        .replace(/^(y|f\(x\))\s*=\s*/i, '')
        .replace(/\^/g, '**')
        .replace(/(\d)\s*(x)/gi, '$1*$2')
        .replace(/\)\s*(x|\()/gi, ')*$1');
}

function createProceduralTexture(type) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    if (type === 'wood') {
        ctx.fillStyle = '#8b5a2b';
        ctx.fillRect(0, 0, 256, 256);

        for (let y = 0; y < 256; y += 2) {
            const wave = Math.sin(y * 0.12) * 14;
            ctx.fillStyle =
                y % 4 === 0
                    ? 'rgba(55, 28, 8, 0.24)'
                    : 'rgba(185, 128, 72, 0.15)';
            ctx.fillRect(0, y, 256, 1 + (wave > 0 ? 1 : 0));
        }
    } else {
        ctx.fillStyle = '#8e939b';
        ctx.fillRect(0, 0, 256, 256);

        for (let i = 0; i < 2500; i++) {
            const x = Math.random() * 256;
            const y = Math.random() * 256;
            const shade = Math.random() > 0.5 ? '255,255,255' : '30,35,42';
            const alpha = (Math.random() * 0.12).toFixed(3);
            ctx.fillStyle = `rgba(${shade}, ${alpha})`;
            ctx.fillRect(x, y, 2, 2);
        }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(2, 2);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
}

function createBaseFromDimensions(width, depth, height = 0.5, materialType = currentMaterialType) {
    lastDimensions = { width, depth, height };
    currentMaterialType = materialType === 'wood' ? 'wood' : 'concrete';

    if (baseMesh) {
        scene.remove(baseMesh);
        baseMesh.geometry.dispose();
        baseMesh.material.map?.dispose();
        baseMesh.material.dispose();
    }

    cube.visible = false;

    const texture = createProceduralTexture(currentMaterialType);
    const isWood = currentMaterialType === 'wood';

    const baseGeometry = new THREE.BoxGeometry(width, height, depth);
    const baseMaterial = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: isWood ? 0.72 : 0.92,
        metalness: isWood ? 0.02 : 0.04
    });

    baseMesh = new THREE.Mesh(baseGeometry, baseMaterial);
    baseMesh.position.set(0, height / 2, 0);
    scene.add(baseMesh);
}

window.setBaseMaterial = function (materialType) {
    currentMaterialType = materialType === 'wood' ? 'wood' : 'concrete';
    if (lastDimensions) {
        createBaseFromDimensions(
            lastDimensions.width,
            lastDimensions.depth,
            lastDimensions.height,
            currentMaterialType
        );
    }
};

window.updateArchitectureBase = function (expr, materialType) {
    if (materialType) {
        currentMaterialType = materialType === 'wood' ? 'wood' : 'concrete';
    }

    const cleaned = normalizeEquation(expr);
    if (!cleaned) return;

    let fn;
    try {
        fn = new Function('x', `return (${cleaned});`);
    } catch (err) {
        console.warn('Invalid math equation:', expr);
        return;
    }

    const samples = [];
    for (let x = -5; x <= 5; x += 1) {
        try {
            const val = Number(fn(x));
            if (Number.isFinite(val)) {
                samples.push(Math.abs(val));
            }
        } catch {
            // Skip invalid sample points
        }
    }

    const avg = samples.length
        ? samples.reduce((sum, v) => sum + v, 0) / samples.length
        : 4;

    const length = Math.min(Math.max(avg, 1), 16);
    const width = Math.min(Math.max(avg * 0.6, 1), 12);
    const height = Math.min(Math.max(avg * 0.12, 0.3), 2.5);

    createBaseFromDimensions(length, width, height, currentMaterialType);
};