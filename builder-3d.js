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
camera.position.set(6.5, 3.2, 8.5);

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
controls.enableZoom = false;
controls.enablePan = false;
controls.target.set(-0.6, 1.4, 0);

const fixedPolarAngle = controls.getPolarAngle();
controls.minPolarAngle = fixedPolarAngle;
controls.maxPolarAngle = fixedPolarAngle;
controls.update();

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

function showEquationError(message) {
    const inputEl = document.getElementById('equation-input');
    if (inputEl) {
        inputEl.setCustomValidity(message);
        inputEl.reportValidity();
        inputEl.addEventListener('input', () => inputEl.setCustomValidity(''), { once: true });
    }
    console.warn(message);
}

function prepareMathExpression(expr) {
    let cleaned = String(expr || '')
        .trim()
        .replace(/^(y|f\(x\))\s*=\s*/i, '');

    if (!cleaned) return null;

    cleaned = cleaned
        .replace(/\^/g, '**')
        .replace(/(\d)([eE])([+-]?\d)/g, '$1*10**$3')
        .replace(/X/g, 'x')
        .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
        .replace(/\)\s*([a-zA-Z0-9(])/g, ')*$1')
        .replace(/\bx\s*\(/g, 'x*(');

    // Require an equation containing x so plain numbers like "10" are rejected
    if (!/\bx\b/i.test(cleaned)) {
        return null;
    }

    cleaned = cleaned
        .replace(/\^/g, '**')
        .replace(/(\d)([eE])([+-]?\d)/g, '$1*10**$3')
        .replace(/X/g, 'x')
        .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
        .replace(/\)\s*([a-zA-Z0-9(])/g, ')*$1')
        .replace(/\bx\s*\(/g, 'x*(');

    // Reject any letters/words other than x and supported math functions/constants
    const remainder = cleaned
        .replace(/\b(sin|cos|tan|sqrt|abs|log|exp|pow|pi|e|x)\b/gi, '')
        .replace(/[0-9+\-*/().\s]/g, '');

    if (remainder.length > 0) {
        return null;
    }

    return cleaned
        .replace(/\b(sin|cos|tan|sqrt|abs|log|exp|pow)\b/gi, (_, fn) => `Math.${fn.toLowerCase()}`)
        .replace(/\bpi\b/gi, 'Math.PI')
        .replace(/\be\b/gi, 'Math.E');
}

function createProceduralTexture(type = currentMaterialType) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    if (type === 'concrete') {
        ctx.fillStyle = '#8e939b';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        for (let i = 0; i < 4000; i++) {
            const x = Math.random() * canvas.width;
            const y = Math.random() * canvas.height;
            const shade = Math.random() > 0.5 ? '255,255,255' : '30,35,42';
            const alpha = (Math.random() * 0.12).toFixed(3);
            ctx.fillStyle = `rgba(${shade}, ${alpha})`;
            ctx.fillRect(x, y, 2, 2);
        }
    } else {
        const plankCount = 12;
        const plankWidth = canvas.width / plankCount;
        const plankShades = [
            '#b86328', '#c46c2d', '#a95820', '#bf6829',
            '#b15e24', '#c97232', '#ab5a22', '#bd6628'
        ];

        for (let p = 0; p < plankCount; p++) {
            const x0 = p * plankWidth;
            const baseColor = plankShades[p % plankShades.length];

            ctx.fillStyle = baseColor;
            ctx.fillRect(x0, 0, plankWidth, canvas.height);

            // Subtle vertical grain fibers inside each plank
            for (let g = 0; g < 26; g++) {
                const gx = x0 + ((g + 0.5) / 26) * plankWidth + Math.sin(g * 1.7 + p) * 1.5;
                ctx.beginPath();
                ctx.strokeStyle =
                    g % 2 === 0
                        ? 'rgba(58, 24, 5, 0.14)'
                        : 'rgba(245, 168, 96, 0.10)';
                ctx.lineWidth = g % 3 === 0 ? 1.4 : 0.8;

                for (let y = 0; y <= canvas.height; y += 16) {
                    const wave = Math.sin(y * 0.025 + p * 1.9 + g) * 2.2;
                    if (y === 0) ctx.moveTo(gx + wave, y);
                    else ctx.lineTo(gx + wave, y);
                }
                ctx.stroke();
            }

            // Occasional small wood knot along the plank
            if (p % 2 === 1) {
                const knotY = ((p * 97) % (canvas.height - 80)) + 40;
                const knotX = x0 + plankWidth * 0.5;

                ctx.save();
                ctx.translate(knotX, knotY);
                ctx.scale(0.55, 1.35);

                for (let r = 12; r >= 3; r -= 3) {
                    ctx.beginPath();
                    ctx.arc(0, 0, r, 0, Math.PI * 2);
                    ctx.strokeStyle =
                        r <= 5
                            ? 'rgba(42, 16, 4, 0.55)'
                            : 'rgba(72, 30, 8, 0.25)';
                    ctx.lineWidth = 1.2;
                    ctx.stroke();
                }
                ctx.restore();
            }

            // Dark seam between planks + slight highlight edge
            ctx.fillStyle = 'rgba(35, 14, 3, 0.65)';
            ctx.fillRect(x0, 0, 2, canvas.height);

            ctx.fillStyle = 'rgba(255, 195, 130, 0.14)';
            ctx.fillRect(x0 + 2, 0, 1.5, canvas.height);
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

window.setBaseMaterial = function (materialType) {
    currentMaterialType = materialType === 'concrete' ? 'concrete' : 'wood';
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
    currentMaterialType = materialType === 'concrete' ? 'concrete' : 'wood';

    const jsExpr = prepareMathExpression(expr);
    if (!jsExpr) {
        showEquationError('Enter a valid math equation in terms of x (e.g. y = 2x + 3).');
        return false;
    }

    let fn;
    try {
        fn = new Function('x', `return (${jsExpr});`);
    } catch {
        showEquationError('Invalid math syntax. Check operators and parentheses.');
        return false;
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

    if (samples.length === 0) {
        showEquationError('Equation did not produce valid numeric values.');
        return false;
    }

    const avg = samples.reduce((sum, v) => sum + v, 0) / samples.length;

    const length = Math.min(Math.max(avg, 1), 16);
    const width = Math.min(Math.max(avg * 0.6, 1), 12);
    const height = Math.min(Math.max(avg * 0.12, 0.3), 2.5);

    createBaseFromDimensions(length, width, height, currentMaterialType);
    return true;
};