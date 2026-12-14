import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const container = document.querySelector('.checker-frame') || document.body;
if (getComputedStyle(container).position === 'static') {
    container.style.position = 'relative';
}
if (container.classList?.contains('checker-frame')) {
    container.style.backgroundImage = 'none';
}

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xcfe8d5, 0.02);

function getAspect() {
    return container.clientWidth / Math.max(1, container.clientHeight);
}

const camera = new THREE.PerspectiveCamera(60, getAspect(), 0.1, 1000);
camera.position.set(9.5, 4.8, 12.5);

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
controls.target.set(-1.2, 1.2, 0);

const fixedPolarAngle = controls.getPolarAngle();
controls.minPolarAngle = fixedPolarAngle;
controls.maxPolarAngle = fixedPolarAngle;
controls.update();

scene.add(new THREE.AmbientLight(0xffffff, 0.85));

const dirLight = new THREE.DirectionalLight(0xfffbeb, 1.45);
dirLight.position.set(4, 8, 5);
scene.add(dirLight);

const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
fillLight.position.set(-5, 3, -4);
scene.add(fillLight);

function createGrassGroundTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = '#4e8c3a';
    ctx.fillRect(0, 0, 256, 256);

    const shades = ['#3f782d', '#5c9e44', '#68ab4e', '#468233'];
    for (let i = 0; i < 2200; i++) {
        const x = Math.random() * 256;
        const y = Math.random() * 256;
        ctx.fillStyle = shades[i % shades.length];
        ctx.fillRect(x, y, 2, 4);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(28, 28);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
}

const depthGroup = new THREE.Group();
const groundGeo = new THREE.PlaneGeometry(80, 80);
groundGeo.rotateX(-Math.PI / 2);
const groundMat = new THREE.MeshStandardMaterial({
    map: createGrassGroundTexture(),
    roughness: 0.92,
    metalness: 0.0
});
const groundMesh = new THREE.Mesh(groundGeo, groundMat);
groundMesh.position.y = -0.02;
depthGroup.add(groundMesh);
scene.add(depthGroup);

const cubeGeometry = new THREE.BoxGeometry(1.2, 1.2, 1.2);
const cubeMaterial = new THREE.MeshStandardMaterial({
    color: 0x00c6ff,
    roughness: 0.35,
    metalness: 0.2
});
const cube = new THREE.Mesh(cubeGeometry, cubeMaterial);
cube.position.set(0, 1.2, 0);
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

export const BASE_PRESETS = Object.freeze({
    flat: 'y = 0 * x',
    ramp: 'y = x',
    parabola: 'y = x^2',
    wave: 'y = 3 sin(x)',
    arch: 'y = -x^2 + 25'
});
window.BASE_PRESETS = BASE_PRESETS;

const CONCRETE_TYPES = new Set(['concrete', 'aggregate', 'brushed', 'dark-concrete']);
const WALL_GLASS_TYPES = new Set(['glass', 'normal-glass']);

let baseMesh = null;
let frontWallMesh = null;
let backWallMesh = null;
let lastEquation = null;
let lastFrontWallExpr = null;
let lastBackWallExpr = null;
let currentMaterialType = 'concrete'; // 'concrete' | 'aggregate' | 'brushed' | 'dark-concrete' | 'wood'
let currentFrontWallMaterial = 'glass'; // 'glass' | 'normal-glass' | 'concrete' | 'aggregate' | 'brushed' | 'dark-concrete' | 'wood'
let currentBackWallMaterial = 'glass'; // 'glass' | 'normal-glass' | 'concrete' | 'aggregate' | 'brushed' | 'dark-concrete' | 'wood'
let highestUnlockedStep = 1;

let activeBaseMetrics = {
    spanLength: 10,
    depthWidth: 6.18,
    halfSpan: 5,
    maxHeight: 2,
    evalTopY: () => 0.05
};

function goToBuildStep(stepNumber) {
    const targetStep = Math.min(Math.max(Number(stepNumber) || 1, 1), highestUnlockedStep);

    [1, 2, 3].forEach((step) => {
        const panel = document.getElementById(`step-panel-${step}`);
        if (panel) {
            panel.hidden = step !== targetStep;
        }
    });

    document.querySelectorAll('.step-pill').forEach((pill) => {
        const step = Number(pill.getAttribute('data-step-target'));
        const isUnlocked = step <= highestUnlockedStep;
        pill.disabled = !isUnlocked;
        pill.classList.toggle('is-locked', !isUnlocked);
        pill.classList.toggle('is-active', step === targetStep);
        pill.classList.toggle('is-done', isUnlocked && step < targetStep);
    });

    if (window.lucide) {
        window.lucide.createIcons();
    }
}
window.goToBuildStep = goToBuildStep;

function normalizeBaseMaterial(materialType, fallback = 'concrete') {
    const val = String(materialType || '').toLowerCase().trim();
    if (val === 'wood' || CONCRETE_TYPES.has(val)) {
        return val;
    }
    return fallback;
}

function normalizeWallMaterial(materialType, fallback = 'glass') {
    const val = String(materialType || '').toLowerCase().trim();
    if (WALL_GLASS_TYPES.has(val) || val === 'wood' || CONCRETE_TYPES.has(val)) {
        return val;
    }
    return fallback;
}

function getBaseMaterialParams(materialType) {
    const type = normalizeBaseMaterial(materialType);
    switch (type) {
        case 'wood':
            return { roughness: 0.72, metalness: 0.02, color: 0xffffff };
        case 'aggregate':
            return { roughness: 0.96, metalness: 0.02, color: 0xf5f3ef };
        case 'brushed':
            return { roughness: 0.86, metalness: 0.04, color: 0xf8fafc };
        case 'dark-concrete':
            return { roughness: 0.88, metalness: 0.06, color: 0xe2e8f0 };
        case 'concrete':
        default:
            return { roughness: 0.90, metalness: 0.04, color: 0xffffff };
    }
}

function showEquationError(message, inputEl = null) {
    const targetInput = inputEl || document.getElementById('equation-input');
    if (targetInput) {
        targetInput.setCustomValidity(message);
        targetInput.reportValidity();
        targetInput.addEventListener('input', () => targetInput.setCustomValidity(''), { once: true });
    }
    console.warn(message);
}

function hasBalancedParentheses(str) {
    let depth = 0;
    for (let i = 0; i < str.length; i++) {
        if (str[i] === '(') depth++;
        else if (str[i] === ')') {
            depth--;
            if (depth < 0) return false;
        }
    }
    return depth === 0;
}

function prepareMathExpression(expr) {
    let cleaned = String(expr || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-')
        .replace(/^(y|f\(x\))\s*=\s*/i, '');

    if (!cleaned) return null;

    cleaned = cleaned
        .replace(/\^/g, '**')
        .replace(/(\d)[eE]([+-]?\d+)/g, '$1*10**$2')
        .replace(/X/g, 'x')
        .replace(/\ba\b/g, '2')
        .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
        .replace(/\)\s*([a-zA-Z0-9(])/g, ')*$1')
        .replace(/\bx\s*\(/g, 'x*(');

    cleaned = cleaned.replace(
        /(^|[+\-*/(])\s*([+\-])\s*([a-zA-Z0-9_.]+|\([^()]+\))\s*\*\*/g,
        (_, prefix, sign, base) => `${prefix}(${sign}${base})**`
    );

    if (!hasBalancedParentheses(cleaned)) return null;
    if (!/\bx\b/i.test(cleaned)) return null;

    const remainder = cleaned
        .replace(/\b(sin|cos|tan|asin|acos|atan|sqrt|cbrt|abs|log|log10|log2|exp|pow|pi|e|x)\b/gi, '')
        .replace(/[0-9+\-*/().\s]/g, '');

    if (remainder.length > 0) return null;

    return cleaned
        .replace(
            /\b(sin|cos|tan|asin|acos|atan|sqrt|cbrt|abs|log|log10|log2|exp|pow)\b/gi,
            (_, fn) => `Math.${fn.toLowerCase()}`
        )
        .replace(/\bpi\b/gi, 'Math.PI')
        .replace(/\be\b/gi, 'Math.E');
}

function prepareWallExpression(expr, fallbackZ) {
    let cleaned = String(expr || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-')
        .replace(/^(z|y|f\(x\))\s*=\s*/i, '');

    if (!cleaned) return null;

    cleaned = cleaned
        .replace(/\^/g, '**')
        .replace(/(\d)[eE]([+-]?\d+)/g, '$1*10**$2')
        .replace(/X/g, 'x')
        .replace(/\ba\b/g, '2')
        .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
        .replace(/\)\s*([a-zA-Z0-9(])/g, ')*$1')
        .replace(/\bx\s*\(/g, 'x*(');

    cleaned = cleaned.replace(
        /(^|[+\-*/(])\s*([+\-])\s*([a-zA-Z0-9_.]+|\([^()]+\))\s*\*\*/g,
        (_, prefix, sign, base) => `${prefix}(${sign}${base})**`
    );

    if (!hasBalancedParentheses(cleaned)) return null;

    const remainder = cleaned
        .replace(/\b(sin|cos|tan|asin|acos|atan|sqrt|cbrt|abs|log|log10|log2|exp|pow|pi|e|x)\b/gi, '')
        .replace(/[0-9+\-*/().\s]/g, '');

    if (remainder.length > 0) return null;

    const jsExpr = cleaned
        .replace(
            /\b(sin|cos|tan|asin|acos|atan|sqrt|cbrt|abs|log|log10|log2|exp|pow)\b/gi,
            (_, fn) => `Math.${fn.toLowerCase()}`
        )
        .replace(/\bpi\b/gi, 'Math.PI')
        .replace(/\be\b/gi, 'Math.E');

    if (!/\bx\b/i.test(jsExpr)) {
        try {
            const val = Number(new Function(`return (${jsExpr});`)());
            if (Number.isFinite(val)) {
                return { mode: 'plane', zValue: val, jsExpr: null };
            }
        } catch {
            return null;
        }
        return null;
    }

    return { mode: 'profile', zValue: fallbackZ, jsExpr };
}

function createProceduralTexture(type, repeatX = 0.35, repeatY = 0.35) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const matType = normalizeBaseMaterial(type);

    if (matType === 'concrete') {
        const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        grad.addColorStop(0, '#f4f2ee');
        grad.addColorStop(0.5, '#eae6df');
        grad.addColorStop(1, '#ded9d0');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        for (let i = 0; i < 3000; i++) {
            const x = Math.random() * canvas.width;
            const y = Math.random() * canvas.height;
            const delta = Math.floor(Math.random() * 14) - 7;
            const r = Math.min(255, Math.max(0, 236 + delta));
            const g = Math.min(255, Math.max(0, 232 + delta));
            const b = Math.min(255, Math.max(0, 226 + delta));
            ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.35)`;
            ctx.fillRect(x, y, 2, 2);
        }

        const bandCount = 10;
        const bandStep = canvas.height / bandCount;
        for (let i = 1; i < bandCount; i++) {
            const yBase = i * bandStep;
            ctx.strokeStyle = 'rgba(155, 150, 142, 0.35)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(0, yBase);
            ctx.bezierCurveTo(
                canvas.width * 0.35, yBase - 14,
                canvas.width * 0.65, yBase + 14,
                canvas.width, yBase - 6
            );
            ctx.stroke();

            ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(0, yBase + 1.5);
            ctx.bezierCurveTo(
                canvas.width * 0.35, yBase - 12.5,
                canvas.width * 0.65, yBase + 15.5,
                canvas.width, yBase - 4.5
            );
            ctx.stroke();
        }
    } else if (matType === 'aggregate') {
        ctx.fillStyle = '#cfc9be';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        for (let i = 0; i < 2600; i++) {
            const x = Math.random() * canvas.width;
            const y = Math.random() * canvas.height;
            const v = 175 + Math.floor(Math.random() * 45);
            ctx.fillStyle = `rgba(${v}, ${v - 4}, ${v - 10}, 0.45)`;
            ctx.fillRect(x, y, 2, 2);
        }

        const stoneColors = ['#6b655c', '#8f887d', '#a8a095', '#524d46', '#b8b0a4'];
        for (let s = 0; s < 1400; s++) {
            const cx = Math.random() * canvas.width;
            const cy = Math.random() * canvas.height;
            const rx = 1.8 + Math.random() * 4.2;
            const ry = 1.4 + Math.random() * 3.4;
            const angle = Math.random() * Math.PI;
            ctx.fillStyle = stoneColors[s % stoneColors.length];
            ctx.beginPath();
            ctx.ellipse(cx, cy, rx, ry, angle, 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (matType === 'brushed') {
        ctx.fillStyle = '#e5e7eb';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        for (let y = 0; y < canvas.height; y += 2) {
            const delta = Math.floor(Math.random() * 24) - 12;
            const base = 212 + delta;
            ctx.fillStyle = `rgb(${base}, ${base + 2}, ${base + 5})`;
            ctx.fillRect(0, y, canvas.width, 2);
        }

        const seamStep = canvas.height / 6;
        for (let i = 1; i < 6; i++) {
            const sy = i * seamStep;
            ctx.strokeStyle = 'rgba(71, 85, 105, 0.45)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(0, sy);
            ctx.lineTo(canvas.width, sy);
            ctx.stroke();
        }
    } else if (matType === 'dark-concrete') {
        const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
        grad.addColorStop(0, '#334155');
        grad.addColorStop(0.5, '#273244');
        grad.addColorStop(1, '#1e293b');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        for (let i = 0; i < 3600; i++) {
            const x = Math.random() * canvas.width;
            const y = Math.random() * canvas.height;
            const delta = Math.floor(Math.random() * 22) - 11;
            const r = Math.min(255, Math.max(0, 46 + delta));
            const g = Math.min(255, Math.max(0, 58 + delta));
            const b = Math.min(255, Math.max(0, 74 + delta));
            ctx.fillStyle = `rgba(${r}, ${g}, ${b}, 0.5)`;
            ctx.fillRect(x, y, 2, 2);
        }

        const panelStep = canvas.width / 4;
        for (let p = 1; p < 4; p++) {
            const px = p * panelStep;
            ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(px, 0);
            ctx.lineTo(px, canvas.height);
            ctx.stroke();
        }
    } else {
        const plankCount = 12;
        const plankWidth = canvas.width / plankCount;
        const woodPalette = ['#8c5828', '#9b6330', '#7e4d22', '#a66b35'];

        for (let p = 0; p < plankCount; p++) {
            const x0 = p * plankWidth;
            ctx.fillStyle = woodPalette[p % woodPalette.length];
            ctx.fillRect(x0, 0, plankWidth, canvas.height);

            for (let g = 0; g < 22; g++) {
                const gx = x0 + Math.random() * plankWidth;
                ctx.strokeStyle = g % 2 === 0 ? 'rgba(55, 28, 8, 0.16)' : 'rgba(225, 175, 115, 0.10)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(gx, 0);
                ctx.lineTo(gx + (Math.random() - 0.5) * 4, canvas.height);
                ctx.stroke();
            }

            ctx.strokeStyle = 'rgba(42, 20, 5, 0.55)';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x0, 0);
            ctx.lineTo(x0, canvas.height);
            ctx.stroke();
        }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
}

function createCurtainGlassMaps(isFront, repeatX = 1.6, repeatY = 1.2) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    const alphaCanvas = document.createElement('canvas');
    alphaCanvas.width = 512;
    alphaCanvas.height = 512;
    const actx = alphaCanvas.getContext('2d');

    const bgGrad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    bgGrad.addColorStop(0, '#6e655c');
    bgGrad.addColorStop(0.55, '#5b5249');
    bgGrad.addColorStop(1, '#49423b');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const paneAlpha = isFront ? 105 : 88;
    actx.fillStyle = `rgb(${paneAlpha}, ${paneAlpha}, ${paneAlpha})`;
    actx.fillRect(0, 0, alphaCanvas.width, alphaCanvas.height);

    ctx.save();
    const sheenGrad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    sheenGrad.addColorStop(0.15, 'rgba(248, 250, 252, 0.02)');
    sheenGrad.addColorStop(0.45, 'rgba(254, 243, 199, 0.16)');
    sheenGrad.addColorStop(0.75, 'rgba(186, 230, 253, 0.08)');
    sheenGrad.addColorStop(1, 'rgba(15, 23, 42, 0.12)');
    ctx.fillStyle = sheenGrad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    ctx.fillStyle = 'rgba(255, 248, 231, 0.18)';
    const streaks = [
        [38, 120, 74, 4], [148, 134, 86, 4], [260, 148, 68, 4],
        [62, 176, 92, 4], [182, 192, 64, 4], [295, 206, 78, 4]
    ];
    for (const [sx, sy, sw, sh] of streaks) {
        ctx.fillRect(sx, sy, sw, sh);
        actx.fillStyle = 'rgb(150, 150, 150)';
        actx.fillRect(sx, sy, sw, sh);
    }

    const cols = 4;
    const rows = 4;
    const colW = canvas.width / cols;
    const rowH = canvas.height / rows;

    const subBars = [
        [0, 1, 0.55],
        [1, 0, 0.45],
        [2, 2, 0.50],
        [3, 1, 0.40],
        [1, 3, 0.60],
        [2, 0, 0.35]
    ];

    for (const [c, r, ratio] of subBars) {
        const yPos = r * rowH + rowH * ratio;
        const xStart = c * colW;

        ctx.strokeStyle = '#14171c';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(xStart, yPos);
        ctx.lineTo(xStart + colW, yPos);
        ctx.stroke();

        actx.strokeStyle = 'rgb(245, 245, 245)';
        actx.lineWidth = 4;
        actx.beginPath();
        actx.moveTo(xStart, yPos);
        actx.lineTo(xStart + colW, yPos);
        actx.stroke();
    }

    for (let r = 0; r <= rows; r++) {
        const y = Math.min(canvas.height - 2, r * rowH);
        ctx.strokeStyle = '#111318';
        ctx.lineWidth = 6;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(canvas.width, y);
        ctx.stroke();

        actx.strokeStyle = 'rgb(252, 252, 252)';
        actx.lineWidth = 6;
        actx.beginPath();
        actx.moveTo(0, y);
        actx.lineTo(canvas.width, y);
        actx.stroke();
    }

    for (let c = 0; c <= cols; c++) {
        const x = Math.min(canvas.width - 2, c * colW);
        ctx.strokeStyle = '#0f1115';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, canvas.height);
        ctx.stroke();

        actx.strokeStyle = 'rgb(255, 255, 255)';
        actx.lineWidth = 7;
        actx.beginPath();
        actx.moveTo(x, 0);
        actx.lineTo(x, canvas.height);
        actx.stroke();
    }

    const map = new THREE.CanvasTexture(canvas);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(repeatX, repeatY);
    map.colorSpace = THREE.SRGBColorSpace;
    map.needsUpdate = true;

    const alphaMap = new THREE.CanvasTexture(alphaCanvas);
    alphaMap.wrapS = THREE.RepeatWrapping;
    alphaMap.wrapT = THREE.RepeatWrapping;
    alphaMap.repeat.set(repeatX, repeatY);
    alphaMap.needsUpdate = true;

    return { map, alphaMap };
}

function createWallMaterial(wallMaterialType, isFront) {
    const type = normalizeWallMaterial(wallMaterialType);

    if (type === 'normal-glass') {
        return new THREE.MeshPhysicalMaterial({
            color: isFront ? 0x9be7ff : 0x7dd3fc,
            roughness: 0.08,
            metalness: 0.05,
            transparent: true,
            opacity: isFront ? 0.42 : 0.34,
            reflectivity: 0.9,
            clearcoat: 0.6,
            clearcoatRoughness: 0.1,
            side: THREE.DoubleSide,
            depthWrite: false
        });
    }

    if (type === 'glass') {
        const { map, alphaMap } = createCurtainGlassMaps(isFront, 1.6, 1.2);
        return new THREE.MeshPhysicalMaterial({
            map,
            alphaMap,
            color: isFront ? 0xffffff : 0xe2e8f0,
            roughness: 0.14,
            metalness: 0.25,
            transparent: true,
            opacity: 0.92,
            reflectivity: 0.9,
            clearcoat: 0.8,
            clearcoatRoughness: 0.12,
            side: THREE.DoubleSide,
            depthWrite: false
        });
    }

    const texture = createProceduralTexture(type, 0.35, 0.35);
    const params = getBaseMaterialParams(type);
    return new THREE.MeshStandardMaterial({
        map: texture,
        color: isFront ? params.color : 0xe6e2da,
        roughness: params.roughness,
        metalness: params.metalness,
        side: THREE.DoubleSide
    });
}

function sampleEquationPoints(fn, segments = 120) {
    const points = [];
    for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const xMath = -5 + t * 10;
        let rawY = 0;
        try {
            const val = Number(fn(xMath));
            if (Number.isFinite(val)) {
                rawY = Math.sign(val) * Math.min(Math.abs(val), 1000);
            }
        } catch {
            rawY = 0;
        }
        points.push({ t, xMath, yRaw: rawY });
    }
    return points;
}

function buildSculptedBaseGeometry(fn) {
    const rawPoints = sampleEquationPoints(fn, 120);

    const absValues = rawPoints.map(p => Math.abs(p.yRaw));
    const avgMagnitude = absValues.reduce((sum, v) => sum + v, 0) / absValues.length;
    const maxAbsY = Math.max(...absValues, 1e-6);

    const PHI = 1.61803398875;

    const spanLength = Math.min(Math.max(4 + Math.log1p(avgMagnitude) * 3.2, 4), 18);
    const depthWidth = Math.min(Math.max(spanLength / PHI, 2.5), 12);
    const halfSpan = spanLength / 2;

    const baseThickness = 0.0001;
    const dynamicMaxRise = Math.min(Math.max(0.8 + Math.log1p(maxAbsY) * 1.15, 0.4), 3.5);
    const scaleY = dynamicMaxRise / maxAbsY;

    activeBaseMetrics = {
        spanLength,
        depthWidth,
        halfSpan,
        maxHeight: Math.max(0.05, baseThickness + maxAbsY * scaleY),
        evalTopY: (x3D) => {
            const clampedT = Math.min(1, Math.max(0, (x3D + halfSpan) / spanLength));
            const xMath = -5 + clampedT * 10;
            let rawY = 0;
            try {
                const val = Number(fn(xMath));
                if (Number.isFinite(val)) {
                    rawY = Math.sign(val) * Math.min(Math.abs(val), 1000);
                }
            } catch {
                rawY = 0;
            }
            return Math.max(0.05, baseThickness + rawY * scaleY);
        }
    };

    const profileShape = new THREE.Shape();
    profileShape.moveTo(-halfSpan, 0);

    for (let i = 0; i < rawPoints.length; i++) {
        const x3D = -halfSpan + rawPoints[i].t * spanLength;
        const topY = Math.max(0.05, baseThickness + rawPoints[i].yRaw * scaleY);
        profileShape.lineTo(x3D, topY);
    }

    profileShape.lineTo(halfSpan, 0);
    profileShape.closePath();

    const extrudeSettings = {
        depth: depthWidth,
        bevelEnabled: true,
        bevelSegments: 2,
        steps: 1,
        bevelSize: 0.04,
        bevelThickness: 0.04
    };

    const geo = new THREE.ExtrudeGeometry(profileShape, extrudeSettings);
    geo.translate(0, 0, -depthWidth / 2);
    geo.computeVertexNormals();

    return geo;
}

function disposePlaceholderCube() {
    if (!cube.visible) return;
    cube.visible = false;
    scene.remove(cube);
    cubeGeometry.dispose();
    cubeMaterial.dispose();
}

function clearSingleWall(which) {
    if (which === 'front' && frontWallMesh) {
        scene.remove(frontWallMesh);
        frontWallMesh.geometry.dispose();
        frontWallMesh.material.map?.dispose();
        frontWallMesh.material.alphaMap?.dispose();
        frontWallMesh.material.dispose();
        frontWallMesh = null;
    }
    if (which === 'back' && backWallMesh) {
        scene.remove(backWallMesh);
        backWallMesh.geometry.dispose();
        backWallMesh.material.map?.dispose();
        backWallMesh.material.alphaMap?.dispose();
        backWallMesh.material.dispose();
        backWallMesh = null;
    }
}

function buildWallMesh(parsed, defaultZ, wallMaterialType, isFront) {
    const { spanLength, halfSpan, maxHeight, evalTopY } = activeBaseMetrics;
    const wallMat = createWallMaterial(wallMaterialType, isFront);
    const thickness = WALL_GLASS_TYPES.has(normalizeWallMaterial(wallMaterialType)) ? 0.06 : 0.14;

    if (parsed.mode === 'plane') {
        const geo = new THREE.BoxGeometry(spanLength, maxHeight, thickness);
        geo.translate(0, maxHeight / 2, parsed.zValue);
        return new THREE.Mesh(geo, wallMat);
    }

    const fn = new Function('x', `return (${parsed.jsExpr});`);
    const shape = new THREE.Shape();
    shape.moveTo(-halfSpan, 0);

    const steps = 90;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x3D = -halfSpan + t * spanLength;
        const xMath = -5 + t * 10;
        let yVal = evalTopY(x3D);
        try {
            const evaluated = Number(fn(xMath));
            if (Number.isFinite(evaluated)) {
                yVal = Math.min(Math.max(0.1, Math.abs(evaluated) * 0.45), 4.5);
            }
        } catch {
            // Keep base top profile on evaluation error
        }
        shape.lineTo(x3D, yVal);
    }

    shape.lineTo(halfSpan, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: true,
        bevelSegments: 1,
        steps: 1,
        bevelSize: 0.02,
        bevelThickness: 0.02
    });
    geo.translate(0, 0, defaultZ - thickness / 2);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, wallMat);
}

function renderEquationBase(fn, materialType) {
    if (baseMesh) {
        scene.remove(baseMesh);
        baseMesh.geometry.dispose();
        baseMesh.material.map?.dispose();
        baseMesh.material.dispose();
    }

    disposePlaceholderCube();

    const normalizedMat = normalizeBaseMaterial(materialType);
    const sculptedGeometry = buildSculptedBaseGeometry(fn);
    const texture = createProceduralTexture(normalizedMat, 0.35, 0.35);
    const params = getBaseMaterialParams(normalizedMat);

    const baseMaterial = new THREE.MeshStandardMaterial({
        map: texture,
        color: params.color,
        roughness: params.roughness,
        metalness: params.metalness
    });

    baseMesh = new THREE.Mesh(sculptedGeometry, baseMaterial);
    scene.add(baseMesh);
}

window.setFrontWallMaterial = function (wallMaterialType) {
    const nextMaterial = normalizeWallMaterial(wallMaterialType, currentFrontWallMaterial);
    currentFrontWallMaterial = nextMaterial;

    const selectEl = document.getElementById('front-wall-material-select');
    if (selectEl && selectEl.value !== nextMaterial) {
        selectEl.value = nextMaterial;
    }

    if (lastFrontWallExpr) {
        return window.updateFrontWall(lastFrontWallExpr, nextMaterial, false);
    }
    return true;
};

window.setBackWallMaterial = function (wallMaterialType) {
    const nextMaterial = normalizeWallMaterial(wallMaterialType, currentBackWallMaterial);
    currentBackWallMaterial = nextMaterial;

    const selectEl = document.getElementById('back-wall-material-select');
    if (selectEl && selectEl.value !== nextMaterial) {
        selectEl.value = nextMaterial;
    }

    if (lastBackWallExpr) {
        return window.updateBackWall(lastBackWallExpr, nextMaterial);
    }
    return true;
};

window.updateFrontWall = function (frontExpr, wallMaterialType = currentFrontWallMaterial, advanceStep = true) {
    const frontInput = document.getElementById('front-wall-input');
    const halfDepth = activeBaseMetrics.depthWidth / 2;

    const frontParsed = prepareWallExpression(frontExpr, halfDepth);
    if (!frontParsed) {
        showEquationError('Enter a valid equation for the front wall (e.g. z = 3 or y = 2x + 5).', frontInput);
        return false;
    }

    currentFrontWallMaterial = normalizeWallMaterial(wallMaterialType, currentFrontWallMaterial);
    clearSingleWall('front');

    frontWallMesh = buildWallMesh(frontParsed, halfDepth, currentFrontWallMaterial, true);
    scene.add(frontWallMesh);
    lastFrontWallExpr = frontExpr;

    highestUnlockedStep = Math.max(highestUnlockedStep, 3);
    if (advanceStep) {
        goToBuildStep(3);
    }
    return true;
};

window.updateBackWall = function (backExpr, wallMaterialType = currentBackWallMaterial) {
    const backInput = document.getElementById('back-wall-input');
    const halfDepth = activeBaseMetrics.depthWidth / 2;

    const backParsed = prepareWallExpression(backExpr, -halfDepth);
    if (!backParsed) {
        showEquationError('Enter a valid equation for the back wall (e.g. z = -3 or y = 2x + 8).', backInput);
        return false;
    }

    currentBackWallMaterial = normalizeWallMaterial(wallMaterialType, currentBackWallMaterial);
    clearSingleWall('back');

    backWallMesh = buildWallMesh(backParsed, -halfDepth, currentBackWallMaterial, false);
    scene.add(backWallMesh);
    lastBackWallExpr = backExpr;
    return true;
};

window.setBaseMaterial = function (materialType) {
    const nextMaterial = normalizeBaseMaterial(materialType, currentMaterialType);
    currentMaterialType = nextMaterial;

    const selectEl = document.getElementById('base-material-select');
    if (selectEl && selectEl.value !== nextMaterial) {
        selectEl.value = nextMaterial;
    }

    if (lastEquation) {
        return window.updateArchitectureBase(lastEquation, nextMaterial, false);
    }
    return true;
};

window.updateArchitectureBase = function (expr, materialType, advanceStep = true) {
    const nextMaterial = normalizeBaseMaterial(materialType, currentMaterialType);

    const jsExpr = prepareMathExpression(expr);
    if (!jsExpr) {
        showEquationError('Enter a valid math equation in terms of x (e.g. y = 3 sin(x), y = x^2, y = 2x + 3).');
        return false;
    }

    let fn;
    try {
        fn = new Function('x', `return (${jsExpr});`);
    } catch (err) {
        showEquationError(`Invalid math syntax (${err.message}).`);
        return false;
    }

    const testPoints = sampleEquationPoints(fn, 20);
    const hasFinite = testPoints.some(p => Number.isFinite(p.yRaw));

    if (!hasFinite) {
        showEquationError('Equation did not produce valid numeric values.');
        return false;
    }

    renderEquationBase(fn, nextMaterial);
    currentMaterialType = nextMaterial;
    lastEquation = expr;

    if (lastFrontWallExpr) {
        window.updateFrontWall(lastFrontWallExpr, currentFrontWallMaterial, false);
    }
    if (lastBackWallExpr) {
        window.updateBackWall(lastBackWallExpr, currentBackWallMaterial);
    }

    highestUnlockedStep = Math.max(highestUnlockedStep, 2);
    if (advanceStep) {
        goToBuildStep(2);
    }

    return true;
};

window.applyBasePreset = function (presetKey, materialType) {
    const key = String(presetKey || '').toLowerCase();
    const expr = BASE_PRESETS[key];
    if (!expr) {
        showEquationError(`Unknown preset "${presetKey}". Choose flat, ramp, parabola, wave, or arch.`);
        return false;
    }

    const inputEl = document.getElementById('equation-input');
    if (inputEl) {
        inputEl.value = expr;
        inputEl.setCustomValidity('');
    }

    return window.updateArchitectureBase(expr, materialType, true);
};

function bindControls() {
    document.querySelectorAll('[data-step-target]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const step = Number(btn.getAttribute('data-step-target'));
            goToBuildStep(step);
        });
    });

    const equationForm = document.getElementById('equation-form');
    const inputEl = document.getElementById('equation-input');
    const baseMatSelect = document.getElementById('base-material-select');

    if (baseMatSelect) {
        baseMatSelect.value = currentMaterialType;
        baseMatSelect.addEventListener('change', () => {
            window.setBaseMaterial(baseMatSelect.value);
        });
    }

    if (equationForm && inputEl) {
        equationForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const chosenMat = baseMatSelect ? baseMatSelect.value : currentMaterialType;
            window.updateArchitectureBase(inputEl.value, chosenMat, true);
        });
    }

    const frontWallForm = document.getElementById('front-wall-form');
    const frontInput = document.getElementById('front-wall-input');
    const frontMatSelect = document.getElementById('front-wall-material-select');

    if (frontMatSelect) {
        frontMatSelect.value = currentFrontWallMaterial;
        frontMatSelect.addEventListener('change', () => {
            window.setFrontWallMaterial(frontMatSelect.value);
        });
    }

    if (frontWallForm && frontInput) {
        frontWallForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const chosenMat = frontMatSelect ? frontMatSelect.value : currentFrontWallMaterial;
            window.updateFrontWall(frontInput.value, chosenMat, true);
        });
    }

    const backWallForm = document.getElementById('back-wall-form');
    const backInput = document.getElementById('back-wall-input');
    const backMatSelect = document.getElementById('back-wall-material-select');

    if (backMatSelect) {
        backMatSelect.value = currentBackWallMaterial;
        backMatSelect.addEventListener('change', () => {
            window.setBackWallMaterial(backMatSelect.value);
        });
    }

    if (backWallForm && backInput) {
        backWallForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const chosenMat = backMatSelect ? backMatSelect.value : currentBackWallMaterial;
            window.updateBackWall(backInput.value, chosenMat);
        });
    }

    goToBuildStep(1);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindControls);
} else {
    bindControls();
}

window.dispatchEvent(new CustomEvent('builder3d:ready'));