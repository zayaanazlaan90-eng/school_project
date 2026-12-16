import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const container = document.querySelector('.checker-frame') || document.body;
if (getComputedStyle(container).position === 'static') {
    container.style.position = 'relative';
}
if (container.classList?.contains('checker-frame')) {
    container.style.backgroundImage = 'none';
}

export const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0xcfe8d5, 0.015);

function getAspect() {
    return container.clientWidth / Math.max(1, container.clientHeight);
}

export const camera = new THREE.PerspectiveCamera(55, getAspect(), 0.1, 1000);
camera.position.set(10.5, 5.6, 13.5);

export const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

renderer.domElement.style.position = 'absolute';
renderer.domElement.style.inset = '0';
renderer.domElement.style.width = '100%';
renderer.domElement.style.height = '100%';
container.appendChild(renderer.domElement);

export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.enableZoom = true;
controls.minDistance = 4;
controls.maxDistance = 45;
controls.enablePan = true;
controls.target.set(-0.6, 1.4, 0);
controls.update();

scene.add(new THREE.AmbientLight(0xffffff, 0.82));

const dirLight = new THREE.DirectionalLight(0xfffbeb, 1.5);
dirLight.position.set(6, 11, 7);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(2048, 2048);
dirLight.shadow.camera.near = 1;
dirLight.shadow.camera.far = 45;
const d = 14;
dirLight.shadow.camera.left = -d;
dirLight.shadow.camera.right = d;
dirLight.shadow.camera.top = d;
dirLight.shadow.camera.bottom = -d;
scene.add(dirLight);

const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
fillLight.position.set(-6, 4, -5);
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
    texture.repeat.set(32, 32);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    return texture;
}

const depthGroup = new THREE.Group();
const groundGeo = new THREE.PlaneGeometry(100, 100);
groundGeo.rotateX(-Math.PI / 2);
const groundMat = new THREE.MeshStandardMaterial({
    map: createGrassGroundTexture(),
    roughness: 0.92,
    metalness: 0.0
});
const groundMesh = new THREE.Mesh(groundGeo, groundMat);
groundMesh.position.y = -0.02;
groundMesh.receiveShadow = true;
depthGroup.add(groundMesh);

const gridHelper = new THREE.GridHelper(24, 24, 0x1e293b, 0x334155);
gridHelper.position.y = 0.005;
gridHelper.material.transparent = true;
gridHelper.material.opacity = 0.22;
depthGroup.add(gridHelper);

scene.add(depthGroup);

const cubeGeometry = new THREE.BoxGeometry(1.2, 1.2, 1.2);
const cubeMaterial = new THREE.MeshStandardMaterial({
    color: 0x00c6ff,
    roughness: 0.35,
    metalness: 0.2
});
const cube = new THREE.Mesh(cubeGeometry, cubeMaterial);
cube.position.set(0, 1.2, 0);
cube.castShadow = true;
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

export const CONCRETE_TYPES = new Set(['concrete', 'aggregate', 'brushed', 'dark-concrete']);
export const WALL_GLASS_TYPES = new Set(['glass', 'normal-glass']);

// Shared runtime state
export const archState = {
    baseMesh: null,
    frontWallMesh: null,
    backWallMesh: null,
    leftWallMesh: null,
    rightWallMesh: null,

    lastEquation: null,
    lastCompiledFn: null,
    lastFrontWallExpr: null,
    lastBackWallExpr: null,
    lastLeftWallExpr: null,
    lastRightWallExpr: null,

    currentMaterialType: 'concrete',
    currentFrontWallMaterial: 'glass',
    currentBackWallMaterial: 'glass',
    currentLeftWallMaterial: 'glass',
    currentRightWallMaterial: 'glass',

    // Independent BASE slider state
    currentBaseLength: 5,
    currentB: 4.5,
    currentHeightScaleOverride: null,
    currentWallHeightFactor: 1.0,

    // Independent ROOF slider state
    roofLengthOverride: null,
    roofBreadthOverride: null,
    roofHeightScaleOverride: null,
    roofWallHeightFactor: null,
    activeSliderTarget: 'base', // 'base' | 'roof'

    highestUnlockedStep: 5,

    activeBaseMetrics: {
        spanLength: 6,
        depthWidth: 4.5,
        halfSpan: 3,
        maxHeight: 2,
        lift: 0,
        scaleY: 0.08,
        baseLength: 5,
        evalTopY: () => 0.02
    }
};

// Module hook registry
const moduleHooks = {
    renderBase: null,
    refreshFrontBackWalls: null,
    refreshLeftRightWalls: null,
    clearWall: null
};

export function registerArchitectureHooks(hooks) {
    Object.assign(moduleHooks, hooks);
}

export function detachRoofFromBase() {
    if (archState.roofLengthOverride === null) archState.roofLengthOverride = archState.currentBaseLength;
    if (archState.roofBreadthOverride === null) archState.roofBreadthOverride = archState.currentB;
    if (archState.roofHeightScaleOverride === null) archState.roofHeightScaleOverride = archState.activeBaseMetrics.scaleY;
    if (archState.roofWallHeightFactor === null) archState.roofWallHeightFactor = archState.currentWallHeightFactor;
}

export function getEffectiveRoofMetrics() {
    const baseLen = archState.roofLengthOverride !== null ? archState.roofLengthOverride : archState.currentBaseLength;
    const absLen = Math.max(0.5, Math.abs(Number.isFinite(baseLen) && baseLen !== 0 ? baseLen : 5));
    const spanLength = Math.min(Math.max(absLen * 1.2, 2.0), 24.0);

    const breadthVal = archState.roofBreadthOverride !== null ? archState.roofBreadthOverride : archState.currentB;
    const absBreadth = Math.abs(Number.isFinite(breadthVal) && breadthVal !== 0 ? breadthVal : 4.5);
    const depthWidth = Math.min(Math.max(absBreadth, 0.5), 24.0);

    const scaleY = archState.roofHeightScaleOverride !== null ? archState.roofHeightScaleOverride : archState.activeBaseMetrics.scaleY;
    const wallFactor = archState.roofWallHeightFactor !== null ? archState.roofWallHeightFactor : archState.currentWallHeightFactor;

    return {
        spanLength,
        depthWidth,
        halfSpan: spanLength / 2,
        baseLength: absLen,
        scaleY,
        wallFactor,
        maxHeight: archState.activeBaseMetrics.maxHeight
    };
}

export function goToBuildStep(stepNumber) {
    const targetStep = Math.min(Math.max(Number(stepNumber) || 1, 1), 6);

    [1, 2, 3, 4, 5, 6].forEach((step) => {
        const panel = document.getElementById(`step-panel-${step}`);
        if (panel) {
            panel.hidden = step !== targetStep;
        }
    });

    document.querySelectorAll('.step-pill').forEach((pill) => {
        const step = Number(pill.getAttribute('data-step-target'));
        pill.disabled = false;
        pill.classList.remove('is-locked');
        pill.classList.toggle('is-active', step === targetStep);
        pill.classList.toggle('is-done', step < targetStep);
    });

    if (window.lucide) {
        window.lucide.createIcons();
    }
}
window.goToBuildStep = goToBuildStep;

export function normalizeBaseMaterial(materialType, fallback = 'concrete') {
    const val = String(materialType || '').toLowerCase().trim();
    if (val === 'wood' || CONCRETE_TYPES.has(val)) {
        return val;
    }
    return fallback;
}

export function normalizeWallMaterial(materialType, fallback = 'glass') {
    const val = String(materialType || '').toLowerCase().trim();
    if (WALL_GLASS_TYPES.has(val) || val === 'wood' || CONCRETE_TYPES.has(val)) {
        return val;
    }
    return fallback;
}

export function getBaseMaterialParams(materialType) {
    const type = normalizeBaseMaterial(materialType);
    switch (type) {
        case 'wood':
            return { roughness: 0.72, metalness: 0.02, color: 0xffffff };
        case 'aggregate':
            return { roughness: 0.95, metalness: 0.02, color: 0xe7e2d8 };
        case 'brushed':
            return { roughness: 0.78, metalness: 0.14, color: 0xdbeafe };
        case 'dark-concrete':
            return { roughness: 0.88, metalness: 0.06, color: 0x94a3b8 };
        case 'concrete':
        default:
            return { roughness: 0.90, metalness: 0.04, color: 0xffffff };
    }
}

export function showEquationError(message, inputEl = null) {
    const targetInput = inputEl || document.getElementById('equation-input');
    if (targetInput && typeof targetInput.setCustomValidity === 'function') {
        targetInput.setCustomValidity(message);
        if (typeof targetInput.reportValidity === 'function') {
            targetInput.reportValidity();
        }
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

function normalizeAlgebraicBody(rawExpr, allowConstantPlane = false) {
    let cleaned = String(rawExpr || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-')
        .replace(/^(?:y|f\(x\))\s*=\s*(.+?)\s*=\s*[+-]?\d+(?:\.\d+)?\s*$/i, '$1')
        .replace(/^(z|x|y|f\(x\))\s*=\s*/i, '')
        .trim();

    if (!cleaned) return null;

    if (!/\bx\b/i.test(cleaned)) {
        const evalForm = cleaned.match(
            /^([+-]?\s*\d+(?:\.\d+)?)\s*\*?\s*\(\s*(\d+(?:\.\d+)?)\s*\)\s*(.*)$/
        );
        if (evalForm) {
            const slope = Number(evalForm[1].replace(/\s+/g, ''));
            const rest = evalForm[3].trim();
            if (Number.isFinite(slope)) {
                cleaned = `${slope}*x${rest ? ' ' + rest : ''}`;
            }
        }
    }

    cleaned = cleaned
        .replace(/\^/g, '**')
        .replace(/(\d)[eE]([+-]?\d+)/g, '$1*10**$2')
        .replace(/X/g, 'x')
        .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
        .replace(/\)\s*([a-zA-Z0-9(])/g, ')*$1')
        .replace(/\bx\s*\(/g, 'x*(');

    cleaned = cleaned.replace(
        /(^|[+\-*/(])\s*([+\-])\s*([a-zA-Z0-9_.]+|\([^()]+\))\s*\*\*/g,
        (_, prefix, sign, base) => `${prefix}(${sign}${base})**`
    );

    if (!hasBalancedParentheses(cleaned)) return null;
    if (!allowConstantPlane && !/\bx\b/i.test(cleaned)) return null;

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

export function prepareMathExpression(expr) {
    return normalizeAlgebraicBody(expr, false);
}

export function prepareWallExpression(expr, fallbackCoord) {
    const raw = String(expr || '').trim();
    const isExplicitPlane = /^(z|x)\s*=\s*[+-]?\d+(?:\.\d+)?\s*$/i.test(raw);
    const jsExpr = normalizeAlgebraicBody(expr, isExplicitPlane);
    if (!jsExpr) return null;

    if (isExplicitPlane && !/\bx\b/i.test(jsExpr)) {
        try {
            const val = Number(new Function(`return (${jsExpr});`)());
            if (Number.isFinite(val)) {
                return { mode: 'plane', coordValue: val, zValue: val, jsExpr: null };
            }
        } catch {
            return null;
        }
    }

    return { mode: 'profile', coordValue: fallbackCoord, zValue: fallbackCoord, jsExpr };
}

export function safeEvalY(fn, xVal) {
    try {
        const val = Number(fn(xVal));
        if (!Number.isFinite(val)) return 0;
        return Math.sign(val) * Math.min(Math.abs(val), 1000);
    } catch {
        return 0;
    }
}

export function createProceduralTexture(type, repeatX = 0.35, repeatY = 0.35) {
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
            const r = 1.5 + Math.random() * 3.5;
            ctx.fillStyle = stoneColors[s % stoneColors.length];
            ctx.beginPath();
            ctx.arc(cx, cy, r, 0, Math.PI * 2);
            ctx.fill();
        }
    } else if (matType === 'brushed') {
        ctx.fillStyle = '#d4d8df';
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

export function createCurtainGlassMaps(isFront, repeatX = 1.6, repeatY = 1.2) {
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
    actx.fillStyle = 'rgb(150, 150, 150)';
    const streaks = [
        [38, 120, 74, 4], [148, 134, 86, 4], [260, 148, 68, 4],
        [62, 176, 92, 4], [182, 192, 64, 4], [295, 206, 78, 4]
    ];
    for (const [sx, sy, sw, sh] of streaks) {
        ctx.fillRect(sx, sy, sw, sh);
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
        ctx.lineTo(canvas.width, y);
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

export function createWallMaterial(wallMaterialType, isPrimary) {
    const type = normalizeWallMaterial(wallMaterialType);

    if (type === 'normal-glass') {
        return new THREE.MeshPhysicalMaterial({
            color: isPrimary ? 0x9be7ff : 0x7dd3fc,
            roughness: 0.08,
            metalness: 0.05,
            transparent: true,
            opacity: isPrimary ? 0.42 : 0.34,
            reflectivity: 0.9,
            clearcoat: 0.6,
            clearcoatRoughness: 0.1,
            side: THREE.DoubleSide,
            depthWrite: false
        });
    }

    if (type === 'glass') {
        const { map, alphaMap } = createCurtainGlassMaps(isPrimary, 1.6, 1.2);
        return new THREE.MeshPhysicalMaterial({
            map,
            alphaMap,
            color: isPrimary ? 0xffffff : 0xe2e8f0,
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
        color: isPrimary ? params.color : 0xe6e2da,
        roughness: params.roughness,
        metalness: params.metalness,
        side: THREE.DoubleSide
    });
}

export function disposePlaceholderCube() {
    if (!cube || !cube.visible) return;
    cube.visible = false;
    scene.remove(cube);
    cubeGeometry.dispose();
    cubeMaterial.dispose();
}

export function disposeWallMesh(mesh) {
    if (!mesh) return;
    scene.remove(mesh);
    mesh.geometry?.dispose();
    mesh.material?.map?.dispose();
    mesh.material?.alphaMap?.dispose();
    mesh.material?.dispose();
}

export function clearSingleWall(which) {
    if (moduleHooks.clearWall) {
        moduleHooks.clearWall(which);
    }
}

export function refreshAttachedWalls(refreshRoofToo = false) {
    if (!archState.baseMesh) return;
    if (moduleHooks.refreshFrontBackWalls) {
        moduleHooks.refreshFrontBackWalls();
    }
    if (moduleHooks.refreshLeftRightWalls) {
        moduleHooks.refreshLeftRightWalls();
    }
    if (refreshRoofToo && typeof window.refreshAttachedRoof === 'function') {
        window.refreshAttachedRoof();
    }
}

window.archEngine = {
    scene,
    getMetrics: () => archState.activeBaseMetrics,
    getRoofMetrics: getEffectiveRoofMetrics,
    getWallHeightFactor: () => (archState.roofWallHeightFactor !== null ? archState.roofWallHeightFactor : archState.currentWallHeightFactor),
    getBaseWallHeightFactor: () => archState.currentWallHeightFactor,
    prepareMathExpression,
    safeEvalY,
    createProceduralTexture,
    getBaseMaterialParams,
    normalizeBaseMaterial
};

window.setRoofIndependentSliders = function ({ length, breadth, heightScale, wallFactor } = {}) {
    detachRoofFromBase();

    if (length !== undefined) {
        const v = Number(length);
        archState.roofLengthOverride = Number.isFinite(v) ? Math.min(Math.max(v, -25.0), 25.0) : null;
    }
    if (breadth !== undefined) {
        const v = Number(breadth);
        archState.roofBreadthOverride = Number.isFinite(v) ? Math.min(Math.max(v, -24.0), 24.0) : null;
    }
    if (heightScale !== undefined) {
        if (heightScale === null || heightScale === 'auto' || heightScale === '') {
            archState.roofHeightScaleOverride = null;
        } else {
            const v = Number(heightScale);
            if (Number.isFinite(v) && v > 0) {
                archState.roofHeightScaleOverride = Math.min(Math.max(v, 0.01), 1.0);
            }
        }
    }
    if (wallFactor !== undefined) {
        if (wallFactor === null || wallFactor === 'auto' || wallFactor === '') {
            archState.roofWallHeightFactor = null;
        } else {
            const v = Number(wallFactor);
            if (Number.isFinite(v) && v > 0) {
                archState.roofWallHeightFactor = Math.min(Math.max(v, 0.2), 2.5);
            }
        }
    }

    if (typeof window.refreshAttachedRoof === 'function') {
        window.refreshAttachedRoof();
    }
    syncSliderReadouts();
    return true;
};

window.setBreadthB = function (bValue) {
    const parsed = Number(bValue);
    if (!Number.isFinite(parsed)) return false;

    if (archState.activeSliderTarget === 'roof') {
        detachRoofFromBase();
        archState.roofBreadthOverride = Math.min(Math.max(parsed, -24.0), 24.0);
        if (typeof window.refreshAttachedRoof === 'function') {
            window.refreshAttachedRoof();
        }
    } else {
        archState.currentB = Math.min(Math.max(parsed, -24.0), 24.0);
        if (archState.lastCompiledFn && moduleHooks.renderBase) {
            moduleHooks.renderBase(archState.lastCompiledFn, archState.currentMaterialType, archState.currentB);
        }
    }
    syncSliderReadouts();
    return true;
};

window.setBaseLength = function (lengthVal) {
    const parsed = Number(lengthVal);
    if (!Number.isFinite(parsed)) return false;

    if (archState.activeSliderTarget === 'roof') {
        detachRoofFromBase();
        archState.roofLengthOverride = Math.min(Math.max(parsed, -25.0), 25.0);
        if (typeof window.refreshAttachedRoof === 'function') {
            window.refreshAttachedRoof();
        }
    } else {
        archState.currentBaseLength = Math.min(Math.max(parsed, -25.0), 25.0);
        if (archState.lastCompiledFn && moduleHooks.renderBase) {
            moduleHooks.renderBase(archState.lastCompiledFn, archState.currentMaterialType, archState.currentB);
        }
    }
    syncSliderReadouts();
    return true;
};

window.setHeightScale = function (scaleVal) {
    if (archState.activeSliderTarget === 'roof') {
        detachRoofFromBase();
        if (scaleVal === null || scaleVal === 'auto' || scaleVal === '') {
            archState.roofHeightScaleOverride = null;
        } else {
            const parsed = Number(scaleVal);
            if (!Number.isFinite(parsed) || parsed <= 0) return false;
            archState.roofHeightScaleOverride = Math.min(Math.max(parsed, 0.01), 1.0);
        }
        if (typeof window.refreshAttachedRoof === 'function') {
            window.refreshAttachedRoof();
        }
    } else {
        if (scaleVal === null || scaleVal === 'auto' || scaleVal === '') {
            archState.currentHeightScaleOverride = null;
        } else {
            const parsed = Number(scaleVal);
            if (!Number.isFinite(parsed) || parsed <= 0) return false;
            archState.currentHeightScaleOverride = Math.min(Math.max(parsed, 0.01), 1.0);
        }
        if (archState.lastCompiledFn && moduleHooks.renderBase) {
            moduleHooks.renderBase(archState.lastCompiledFn, archState.currentMaterialType, archState.currentB);
        }
    }
    syncSliderReadouts();
    return true;
};

window.setWallHeightFactor = function (factorVal) {
    const parsed = Number(factorVal);
    if (!Number.isFinite(parsed) || parsed <= 0) return false;

    if (archState.activeSliderTarget === 'roof') {
        detachRoofFromBase();
        archState.roofWallHeightFactor = Math.min(Math.max(parsed, 0.2), 2.5);
        if (typeof window.refreshAttachedRoof === 'function') {
            window.refreshAttachedRoof();
        }
    } else {
        archState.currentWallHeightFactor = Math.min(Math.max(parsed, 0.2), 2.5);
        refreshAttachedWalls(false);
    }
    syncSliderReadouts();
    return true;
};

let sliderRefs = null;

export function syncSliderReadouts() {
    if (!sliderRefs) return;

    const isRoof = archState.activeSliderTarget === 'roof';
    const roofMetrics = getEffectiveRoofMetrics();

    if (sliderRefs.targetBaseBtn && sliderRefs.targetRoofBtn) {
        sliderRefs.targetBaseBtn.style.background = !isRoof ? 'rgba(14, 165, 233, 0.28)' : 'rgba(30, 41, 59, 0.75)';
        sliderRefs.targetBaseBtn.style.borderColor = !isRoof ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)';
        sliderRefs.targetBaseBtn.style.color = !isRoof ? '#f8fafc' : '#94a3b8';

        sliderRefs.targetRoofBtn.style.background = isRoof ? 'rgba(14, 165, 233, 0.28)' : 'rgba(30, 41, 59, 0.75)';
        sliderRefs.targetRoofBtn.style.borderColor = isRoof ? '#38bdf8' : 'rgba(148, 163, 184, 0.25)';
        sliderRefs.targetRoofBtn.style.color = isRoof ? '#f8fafc' : '#94a3b8';
    }

    const breadthVal = isRoof
        ? (archState.roofBreadthOverride !== null ? archState.roofBreadthOverride : archState.currentB)
        : archState.currentB;
    sliderRefs.breadthSlider.value = String(breadthVal);
    sliderRefs.breadthVal.textContent = isRoof
        ? `${breadthVal.toFixed(1)}${archState.roofBreadthOverride === null ? ' (sync)' : ''}`
        : breadthVal.toFixed(1);

    const lengthVal = isRoof
        ? (archState.roofLengthOverride !== null ? archState.roofLengthOverride : archState.currentBaseLength)
        : archState.currentBaseLength;
    sliderRefs.lengthSlider.value = String(lengthVal);
    sliderRefs.lengthVal.textContent = isRoof
        ? `${lengthVal.toFixed(1)}${archState.roofLengthOverride === null ? ' (sync)' : ''}`
        : lengthVal.toFixed(1);

    const effectiveScale = isRoof
        ? roofMetrics.scaleY
        : (archState.currentHeightScaleOverride !== null ? archState.currentHeightScaleOverride : archState.activeBaseMetrics.scaleY);
    const isManualScale = isRoof
        ? archState.roofHeightScaleOverride !== null
        : archState.currentHeightScaleOverride !== null;
    sliderRefs.heightScaleSlider.value = String(effectiveScale.toFixed(3));
    sliderRefs.heightScaleVal.textContent = isManualScale
        ? `${effectiveScale.toFixed(3)} (roof/manual)`
        : `${effectiveScale.toFixed(3)} (auto)`;

    const wallVal = isRoof ? roofMetrics.wallFactor : archState.currentWallHeightFactor;
    sliderRefs.wallFactorSlider.value = String(wallVal.toFixed(2));
    sliderRefs.wallFactorVal.textContent = isRoof
        ? `${wallVal.toFixed(2)}x${archState.roofWallHeightFactor === null ? ' (sync)' : ''}`
        : `${wallVal.toFixed(2)}x`;
}

function createSliderRow(labelText, min, max, step, initialVal, onInput) {
    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.flexDirection = 'column';
    row.style.gap = '4px';

    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.justifyContent = 'space-between';
    header.style.fontSize = '11px';
    header.style.color = '#e2e8f0';

    const lbl = document.createElement('span');
    lbl.textContent = labelText;

    const valSpan = document.createElement('span');
    valSpan.style.fontFamily = 'monospace';
    valSpan.style.color = '#38bdf8';
    valSpan.textContent = String(initialVal);

    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = String(min);
    slider.max = String(max);
    slider.step = String(step);
    slider.value = String(initialVal);
    slider.style.width = '100%';
    slider.style.accentColor = '#38bdf8';
    slider.style.cursor = 'pointer';

    slider.addEventListener('input', () => {
        onInput(Number(slider.value), valSpan);
    });

    header.appendChild(lbl);
    header.appendChild(valSpan);
    row.appendChild(header);
    row.appendChild(slider);

    return { row, slider, valSpan };
}

export function mountSimultaneousSliders() {
    if (document.getElementById('arch-live-sliders-panel')) return;

    const panel = document.createElement('div');
    panel.id = 'arch-live-sliders-panel';
    panel.style.position = 'absolute';
    panel.style.top = '14px';
    panel.style.right = '14px';
    panel.style.zIndex = '25';
    panel.style.width = '256px';
    panel.style.padding = '12px 14px';
    panel.style.borderRadius = '12px';
    panel.style.background = 'rgba(15, 23, 42, 0.88)';
    panel.style.backdropFilter = 'blur(10px)';
    panel.style.border = '1px solid rgba(148, 163, 184, 0.25)';
    panel.style.boxShadow = '0 10px 25px rgba(0, 0, 0, 0.28)';
    panel.style.display = 'flex';
    panel.style.flexDirection = 'column';
    panel.style.gap = '9px';
    panel.style.color = '#f8fafc';
    panel.style.fontFamily = 'system-ui, -apple-system, sans-serif';

    const titleBar = document.createElement('div');
    titleBar.style.display = 'flex';
    titleBar.style.alignItems = 'center';
    titleBar.style.justifyContent = 'space-between';

    const title = document.createElement('div');
    title.textContent = 'Numeric Sliders';
    title.style.fontSize = '12px';
    title.style.fontWeight = '600';
    title.style.letterSpacing = '0.02em';

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.textContent = 'Auto Scale';
    resetBtn.style.fontSize = '10px';
    resetBtn.style.padding = '2px 7px';
    resetBtn.style.borderRadius = '6px';
    resetBtn.style.border = '1px solid rgba(148, 163, 184, 0.35)';
    resetBtn.style.background = 'rgba(30, 41, 59, 0.9)';
    resetBtn.style.color = '#cbd5e1';
    resetBtn.style.cursor = 'pointer';
    resetBtn.addEventListener('click', () => {
        if (archState.activeSliderTarget === 'roof') {
            window.setRoofIndependentSliders({
                length: null,
                breadth: null,
                heightScale: null,
                wallFactor: null
            });
        } else {
            window.setHeightScale(null);
        }
    });

    titleBar.appendChild(title);
    titleBar.appendChild(resetBtn);
    panel.appendChild(titleBar);

    const targetRow = document.createElement('div');
    targetRow.style.display = 'grid';
    targetRow.style.gridTemplateColumns = '1fr 1fr';
    targetRow.style.gap = '6px';

    const makeTargetBtn = (label, mode) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = label;
        btn.style.fontSize = '11px';
        btn.style.fontWeight = '600';
        btn.style.padding = '4px 6px';
        btn.style.borderRadius = '6px';
        btn.style.border = '1px solid rgba(148, 163, 184, 0.25)';
        btn.style.cursor = 'pointer';
        btn.addEventListener('click', () => {
            archState.activeSliderTarget = mode;
            if (mode === 'roof') {
                detachRoofFromBase();
            }
            syncSliderReadouts();
        });
        return btn;
    };

    const targetBaseBtn = makeTargetBtn('Base Only', 'base');
    const targetRoofBtn = makeTargetBtn('Roof Only', 'roof');
    targetRow.appendChild(targetBaseBtn);
    targetRow.appendChild(targetRoofBtn);
    panel.appendChild(targetRow);

    const breadthCtrl = createSliderRow('Breadth B (z depth)', -24.0, 24.0, 0.5, archState.currentB, (v) => {
        window.setBreadthB(v);
    });

    const lengthCtrl = createSliderRow('Base Length (x span)', -25.0, 25.0, 0.5, archState.currentBaseLength, (v) => {
        window.setBaseLength(v);
    });

    const heightCtrl = createSliderRow('Height Scale (y)', 0.01, 0.5, 0.005, archState.activeBaseMetrics.scaleY, (v) => {
        window.setHeightScale(v);
    });

    const wallCtrl = createSliderRow('Wall Height Factor', 0.2, 2.0, 0.05, archState.currentWallHeightFactor, (v) => {
        window.setWallHeightFactor(v);
    });

    panel.appendChild(breadthCtrl.row);
    panel.appendChild(lengthCtrl.row);
    panel.appendChild(heightCtrl.row);
    panel.appendChild(wallCtrl.row);

    container.appendChild(panel);

    sliderRefs = {
        targetBaseBtn,
        targetRoofBtn,
        breadthSlider: breadthCtrl.slider,
        breadthVal: breadthCtrl.valSpan,
        lengthSlider: lengthCtrl.slider,
        lengthVal: lengthCtrl.valSpan,
        heightScaleSlider: heightCtrl.slider,
        heightScaleVal: heightCtrl.valSpan,
        wallFactorSlider: wallCtrl.slider,
        wallFactorVal: wallCtrl.valSpan
    };

    syncSliderReadouts();
}

function preventFormReload(e) {
    const form = e.target?.closest ? e.target.closest('form') : null;
    if (form || e.target?.tagName === 'FORM') {
        e.preventDefault();
        e.stopImmediatePropagation();
    }
}

export function bindSharedFormAndNavControls() {
    document.addEventListener('submit', preventFormReload, true);

    const forms = new Set(document.querySelectorAll('form'));
    ['equation-input', 'front-wall-input', 'back-wall-input', 'left-wall-input', 'right-wall-input'].forEach((id) => {
        const el = document.getElementById(id);
        const parentForm = el?.closest?.('form');
        if (parentForm) forms.add(parentForm);
    });

    forms.forEach((form) => {
        form.setAttribute('novalidate', 'true');
        form.addEventListener('submit', preventFormReload, true);
        form.addEventListener('submit', preventFormReload, false);
    });

    document.querySelectorAll('button').forEach((btn) => {
        if (btn.getAttribute('type') === 'submit') {
            btn.setAttribute('type', 'button');
        }
    });

    document.querySelectorAll('.step-pill').forEach((pill) => {
        pill.addEventListener('click', (e) => {
            e.preventDefault();
            const target = Number(pill.getAttribute('data-step-target'));
            if (target) goToBuildStep(target);
        });
    });

    document.querySelectorAll('.btn-step-back').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const target = Number(btn.getAttribute('data-step-back'));
            goToBuildStep(target || 1);
        });
    });
}