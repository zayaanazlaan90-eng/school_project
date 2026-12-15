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
let leftWallMesh = null;
let rightWallMesh = null;

let lastEquation = null;
let lastCompiledFn = null;
let lastFrontWallExpr = null;
let lastBackWallExpr = null;
let lastLeftWallExpr = null;
let lastRightWallExpr = null;

let currentMaterialType = 'concrete';
let currentFrontWallMaterial = 'glass';
let currentBackWallMaterial = 'glass';
let currentLeftWallMaterial = 'glass';
let currentRightWallMaterial = 'glass';
let currentBaseLength = 5;
let currentB = 4.5; // Breadth parameter B in 0 <= z <= B
let highestUnlockedStep = 1;

let activeBaseMetrics = {
    spanLength: 6,
    depthWidth: 4.5,
    halfSpan: 3,
    maxHeight: 2,
    lift: 0,
    scaleY: 0.08,
    baseLength: 5,
    evalTopY: () => 0.05
};

function goToBuildStep(stepNumber) {
    const targetStep = Math.min(Math.max(Number(stepNumber) || 1, 1), highestUnlockedStep);

    [1, 2, 3, 4, 5].forEach((step) => {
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

function getBaseMaterialSelectEl() {
    const byId =
        document.getElementById('base-material-select') ||
        document.getElementById('base-material') ||
        document.querySelector('select[data-base-material-select]');
    if (byId) return byId;

    const step1 = document.getElementById('step-panel-1') || document;
    const selects = Array.from(step1.querySelectorAll('select'));
    return (
        selects.find((sel) => /base/i.test(sel.id || sel.name || '')) ||
        selects[0] ||
        null
    );
}

function getWallMaterialSelectEl(which) {
    const config = {
        front: {
            ids: ['front-wall-material-select', 'front-wall-material'],
            attr: 'select[data-front-wall-material-select]',
            panelId: 'step-panel-2'
        },
        back: {
            ids: ['back-wall-material-select', 'back-wall-material'],
            attr: 'select[data-back-wall-material-select]',
            panelId: 'step-panel-3'
        },
        left: {
            ids: ['left-wall-material-select', 'left-wall-material'],
            attr: 'select[data-left-wall-material-select]',
            panelId: 'step-panel-4'
        },
        right: {
            ids: ['right-wall-material-select', 'right-wall-material'],
            attr: 'select[data-right-wall-material-select]',
            panelId: 'step-panel-5'
        }
    }[which];
    if (!config) return null;

    for (const id of config.ids) {
        const el = document.getElementById(id);
        if (el) return el;
    }
    const attrEl = document.querySelector(config.attr);
    if (attrEl) return attrEl;

    const panel = document.getElementById(config.panelId);
    if (!panel) return null;
    const selects = Array.from(panel.querySelectorAll('select'));
    return selects[0] || null;
}

function getBaseMaterialSelected() {
    const selectEl = getBaseMaterialSelectEl();
    if (selectEl && selectEl.value) {
        return normalizeBaseMaterial(selectEl.value, currentMaterialType);
    }
    return currentMaterialType;
}
window.getBaseMaterialSelected = getBaseMaterialSelected;

function getWallControls(which) {
    const config = {
        front: { panelId: 'step-panel-2', inputId: 'front-wall-input', btnId: 'build-front-wall-btn', altBtnId: 'front-wall-btn', matAttr: '[data-front-wall-material]' },
        back: { panelId: 'step-panel-3', inputId: 'back-wall-input', btnId: 'build-back-wall-btn', altBtnId: 'back-wall-btn', matAttr: '[data-back-wall-material]' },
        left: { panelId: 'step-panel-4', inputId: 'left-wall-input', btnId: 'build-left-wall-btn', altBtnId: 'left-wall-btn', matAttr: '[data-left-wall-material]' },
        right: { panelId: 'step-panel-5', inputId: 'right-wall-input', btnId: 'build-right-wall-btn', altBtnId: 'right-wall-btn', matAttr: '[data-right-wall-material]' }
    }[which];
    if (!config) return { inputEl: null, btnEl: null };

    const panel = document.getElementById(config.panelId);
    const inputEl =
        document.getElementById(config.inputId) ||
        panel?.querySelector('input[type="text"], input:not([type="number"]):not([type="hidden"])') ||
        panel?.querySelector('input') ||
        null;

    const btnEl =
        document.getElementById(config.btnId) ||
        document.getElementById(config.altBtnId) ||
        panel?.querySelector(`button[type="submit"], button:not(${config.matAttr}):not(.btn-step-back)`) ||
        null;

    return { inputEl, btnEl };
}

function getBaseMaterialParams(materialType) {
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

function showEquationError(message, inputEl = null) {
    const targetInput = inputEl || document.getElementById('equation-input');
    if (targetInput) {
        targetInput.setCustomValidity(message);
        targetInput.reportValidity();
        targetInput.addEventListener('input', () => targetInput.setCustomValidity(''), { once: true });
    }
    console.warn(message);
}

function getBreadthInputEl() {
    return (
        document.getElementById('breadth-b-input') ||
        document.getElementById('breadth-input') ||
        document.querySelector('[data-breadth-b]')
    );
}

function ensureBreadthInputBeneathEquation() {
    let breadthEl = getBreadthInputEl();
    if (breadthEl) return breadthEl;

    const eqInput = document.getElementById('equation-input');
    if (!eqInput || !eqInput.parentElement) return null;

    const wrapper = document.createElement('div');
    wrapper.style.marginTop = '10px';
    wrapper.style.display = 'flex';
    wrapper.style.flexDirection = 'column';
    wrapper.style.gap = '4px';

    const label = document.createElement('label');
    label.htmlFor = 'breadth-b-input';
    label.textContent = 'Breadth B (0 ≤ z ≤ B)';
    label.style.fontSize = '12px';
    label.style.opacity = '0.85';
    label.style.color = '#cbd5e1';

    breadthEl = document.createElement('input');
    breadthEl.id = 'breadth-b-input';
    breadthEl.type = 'number';
    breadthEl.step = '0.5';
    breadthEl.min = '0.5';
    breadthEl.max = '24';
    breadthEl.placeholder = 'e.g. 4.5';
    breadthEl.value = String(currentB);
    breadthEl.style.width = '100%';
    breadthEl.style.boxSizing = 'border-box';
    breadthEl.style.padding = '8px 10px';
    breadthEl.style.borderRadius = '8px';
    breadthEl.style.border = '1px solid rgba(148, 163, 184, 0.35)';
    breadthEl.style.background = 'rgba(15, 23, 42, 0.75)';
    breadthEl.style.color = '#f8fafc';

    wrapper.appendChild(label);
    wrapper.appendChild(breadthEl);

    eqInput.insertAdjacentElement('afterend', wrapper);
    return breadthEl;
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

function extractBaseLength(expr) {
    const raw = String(expr || '');
    const explicitBase = raw.match(/\bbase(?:\s*length)?\s*(?:=|:|is)?\s*(\d+(?:\.\d+)?)/i);
    if (explicitBase) {
        const val = Number(explicitBase[1]);
        if (Number.isFinite(val) && val > 0) return Math.min(val, 50);
    }

    const callMatch = raw.match(/[a-zA-Z0-9_.]+\s*\(\s*(\d+(?:\.\d+)?)\s*\)/);
    if (callMatch) {
        const val = Number(callMatch[1]);
        if (Number.isFinite(val) && val > 0) return Math.min(val, 50);
    }

    return 5;
}

function extractBreadthB(expr) {
    const raw = String(expr || '');
    const bMatch = raw.match(/(?:,\s*|\s+|\b)B\s*=\s*(\d+(?:\.\d+)?)/);
    if (bMatch) {
        const val = Number(bMatch[1]);
        if (Number.isFinite(val) && val > 0) return Math.min(Math.max(val, 0.5), 24.0);
    }

    const breadthEl = getBreadthInputEl();
    if (breadthEl && breadthEl.value !== '') {
        const domVal = Number(breadthEl.value);
        if (Number.isFinite(domVal) && domVal > 0) return Math.min(Math.max(domVal, 0.5), 24.0);
    }

    return currentB;
}

function normalizeAlgebraicBody(rawExpr, allowConstantPlane = false) {
    let cleaned = String(rawExpr || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-')
        .replace(/(?:,\s*|\s+|\b)B\s*=\s*\d+(?:\.\d+)?/g, '')
        .replace(/\bbase(?:\s*length)?\s*(?:=|:|is)?\s*\d+(?:\.\d+)?/gi, '')
        .replace(/=\s*-?\d+(?:\.\d+)?\s*$/, '')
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
        .replace(/\ba\b/g, '2')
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

function prepareMathExpression(expr) {
    return normalizeAlgebraicBody(expr, false);
}

function prepareWallExpression(expr, fallbackCoord) {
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

function createWallMaterial(wallMaterialType, isPrimary) {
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

function sampleEquationPoints(fn, segments = 120, baseLength = currentBaseLength) {
    const points = [];
    const spanX = Math.max(0.5, Number(baseLength) || 5);
    for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const xMath = t * spanX;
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

function buildSculptedBaseGeometry(fn, breadthB = currentB) {
    const baseLength = Math.max(0.5, Number(currentBaseLength) || 5);
    const rawPoints = sampleEquationPoints(fn, 200, baseLength);

    const spanLength = Math.min(Math.max(baseLength * 1.2, 2.0), 24.0);
    const depthWidth = Math.min(Math.max(Number(breadthB) || 4.5, 0.5), 24.0);
    const halfSpan = spanLength / 2;

    const minRawY = rawPoints.length ? Math.min(...rawPoints.map(p => p.yRaw)) : 0;
    const lift = minRawY < 0 ? -minRawY : 0;

    const shiftedVals = rawPoints.map(p => p.yRaw + lift);
    const maxShifted = shiftedVals.length ? Math.max(...shiftedVals, 1e-6) : 1e-6;
    const scaleY = maxShifted > 60 ? (4.8 / maxShifted) : 0.08;

    const evalTopY = (x3D) => {
        const clampedT = Math.min(1, Math.max(0, (x3D + halfSpan) / spanLength));
        const xMath = clampedT * baseLength;
        let rawY = 0;
        try {
            const val = Number(fn(xMath));
            if (Number.isFinite(val)) {
                rawY = Math.sign(val) * Math.min(Math.abs(val), 1000);
            }
        } catch {
            rawY = 0;
        }
        return Math.max(0.05, (rawY + lift) * scaleY);
    };

    const profileShape = new THREE.Shape();
    profileShape.moveTo(-halfSpan, 0);

    let maxTopY = 0.05;
    for (let i = 0; i < rawPoints.length; i++) {
        const x3D = -halfSpan + rawPoints[i].t * spanLength;
        const y3D = Math.max(0.05, (rawPoints[i].yRaw + lift) * scaleY);
        if (y3D > maxTopY) maxTopY = y3D;
        profileShape.lineTo(x3D, y3D);
    }

    profileShape.lineTo(halfSpan, 0);
    profileShape.closePath();

    activeBaseMetrics = {
        spanLength,
        depthWidth,
        halfSpan,
        maxHeight: maxTopY,
        lift,
        scaleY,
        baseLength,
        evalTopY
    };

    const geo = new THREE.ExtrudeGeometry(profileShape, {
        depth: depthWidth,
        bevelEnabled: false,
        steps: 1
    });

    geo.translate(0, 0, -depthWidth / 2);
    geo.computeVertexNormals();
    return geo;
}

function disposePlaceholderCube() {
    if (!cube || !cube.visible) return;
    cube.visible = false;
    scene.remove(cube);
    cubeGeometry.dispose();
    cubeMaterial.dispose();
}

function disposeWallMesh(mesh) {
    if (!mesh) return;
    scene.remove(mesh);
    mesh.geometry?.dispose();
    mesh.material?.map?.dispose();
    mesh.material?.alphaMap?.dispose();
    mesh.material?.dispose();
}

function clearSingleWall(which) {
    if (which === 'front' && frontWallMesh) {
        disposeWallMesh(frontWallMesh);
        frontWallMesh = null;
    }
    if (which === 'back' && backWallMesh) {
        disposeWallMesh(backWallMesh);
        backWallMesh = null;
    }
    if (which === 'left' && leftWallMesh) {
        disposeWallMesh(leftWallMesh);
        leftWallMesh = null;
    }
    if (which === 'right' && rightWallMesh) {
        disposeWallMesh(rightWallMesh);
        rightWallMesh = null;
    }
}

function buildWallMesh(parsed, defaultZ, wallMaterialType, isFront) {
    const { spanLength, depthWidth, halfSpan, maxHeight, lift, scaleY, baseLength } = activeBaseMetrics;
    const wallMat = createWallMaterial(wallMaterialType, isFront);
    const thickness = WALL_GLASS_TYPES.has(normalizeWallMaterial(wallMaterialType)) ? 0.06 : 0.14;
    const halfDepth = Math.max(0.25, depthWidth / 2);

    if (parsed.mode === 'plane') {
        const clampedZ = Math.min(halfDepth, Math.max(-halfDepth, parsed.coordValue ?? parsed.zValue));
        const wallHeight = Math.max(0.15, maxHeight);
        const geo = new THREE.BoxGeometry(spanLength, wallHeight, thickness);
        geo.translate(0, wallHeight / 2, clampedZ);
        return new THREE.Mesh(geo, wallMat);
    }

    const fn = new Function('x', `return (${parsed.jsExpr});`);
    const shape = new THREE.Shape();
    shape.moveTo(-halfSpan, 0);

    const steps = 120;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x3D = -halfSpan + t * spanLength;
        const xMath = t * baseLength;
        let yVal = 0.05;
        try {
            const evaluated = Number(fn(xMath));
            if (Number.isFinite(evaluated)) {
                const clampedRaw = Math.sign(evaluated) * Math.min(Math.abs(evaluated), 1000);
                yVal = Math.max(0.05, (clampedRaw + lift) * scaleY);
            }
        } catch {
            yVal = 0.05;
        }
        shape.lineTo(x3D, yVal);
    }

    shape.lineTo(halfSpan, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: false,
        steps: 1
    });
    const wallZ = isFront ? (halfDepth - thickness / 2) : (-halfDepth + thickness / 2);
    geo.translate(0, 0, wallZ);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, wallMat);
}

function buildSideWallMesh(parsed, defaultX, wallMaterialType, isLeft) {
    const { depthWidth, halfSpan, maxHeight, lift, scaleY, baseLength } = activeBaseMetrics;
    const wallMat = createWallMaterial(wallMaterialType, isLeft);
    const thickness = WALL_GLASS_TYPES.has(normalizeWallMaterial(wallMaterialType)) ? 0.06 : 0.14;
    const halfDepth = Math.max(0.25, depthWidth / 2);

    if (parsed.mode === 'plane') {
        const clampedX = Math.min(halfSpan, Math.max(-halfSpan, parsed.coordValue ?? parsed.zValue));
        const wallHeight = Math.max(0.15, maxHeight);
        const geo = new THREE.BoxGeometry(thickness, wallHeight, depthWidth);
        geo.translate(clampedX, wallHeight / 2, 0);
        return new THREE.Mesh(geo, wallMat);
    }

    const fn = new Function('x', `return (${parsed.jsExpr});`);
    const shape = new THREE.Shape();
    shape.moveTo(-halfDepth, 0);

    const steps = 120;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const z3D = -halfDepth + t * depthWidth;
        const xMath = t * baseLength;
        let yVal = 0.05;
        try {
            const evaluated = Number(fn(xMath));
            if (Number.isFinite(evaluated)) {
                const clampedRaw = Math.sign(evaluated) * Math.min(Math.abs(evaluated), 1000);
                yVal = Math.max(0.05, (clampedRaw + lift) * scaleY);
            }
        } catch {
            yVal = 0.05;
        }
        shape.lineTo(z3D, yVal);
    }

    shape.lineTo(halfDepth, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: false,
        steps: 1
    });
    geo.rotateY(Math.PI / 2);
    const wallX = isLeft ? (-halfSpan + thickness / 2) : (halfSpan - thickness / 2);
    geo.translate(wallX, 0, 0);
    geo.computeVertexNormals();
    return new THREE.Mesh(geo, wallMat);
}

function refreshAttachedWalls() {
    if (!baseMesh) return;
    const defaultFrontZ = activeBaseMetrics.depthWidth / 2;
    const defaultBackZ = -activeBaseMetrics.depthWidth / 2;
    const defaultLeftX = -activeBaseMetrics.halfSpan;
    const defaultRightX = activeBaseMetrics.halfSpan;

    if (lastFrontWallExpr) {
        const parsedFront = prepareWallExpression(lastFrontWallExpr, defaultFrontZ);
        if (parsedFront) {
            clearSingleWall('front');
            frontWallMesh = buildWallMesh(parsedFront, defaultFrontZ, currentFrontWallMaterial, true);
            scene.add(frontWallMesh);
        }
    }

    if (lastBackWallExpr) {
        const parsedBack = prepareWallExpression(lastBackWallExpr, defaultBackZ);
        if (parsedBack) {
            clearSingleWall('back');
            backWallMesh = buildWallMesh(parsedBack, defaultBackZ, currentBackWallMaterial, false);
            scene.add(backWallMesh);
        }
    }

    if (lastLeftWallExpr) {
        const parsedLeft = prepareWallExpression(lastLeftWallExpr, defaultLeftX);
        if (parsedLeft) {
            clearSingleWall('left');
            leftWallMesh = buildSideWallMesh(parsedLeft, defaultLeftX, currentLeftWallMaterial, true);
            scene.add(leftWallMesh);
        }
    }

    if (lastRightWallExpr) {
        const parsedRight = prepareWallExpression(lastRightWallExpr, defaultRightX);
        if (parsedRight) {
            clearSingleWall('right');
            rightWallMesh = buildSideWallMesh(parsedRight, defaultRightX, currentRightWallMaterial, false);
            scene.add(rightWallMesh);
        }
    }
}

function renderEquationBase(fn, materialType, breadthB = currentB) {
    if (baseMesh) {
        scene.remove(baseMesh);
        baseMesh.geometry.dispose();
        baseMesh.material.map?.dispose();
        baseMesh.material.dispose();
    }

    disposePlaceholderCube();

    const normalizedMat = normalizeBaseMaterial(materialType);
    const sculptedGeometry = buildSculptedBaseGeometry(fn, breadthB);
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

    refreshAttachedWalls();
}

window.setBreadthB = function (bValue) {
    const parsed = Number(bValue);
    if (!Number.isFinite(parsed) || parsed <= 0) return false;
    currentB = Math.min(Math.max(parsed, 0.5), 24.0);

    const breadthEl = getBreadthInputEl();
    if (breadthEl && document.activeElement !== breadthEl) {
        breadthEl.value = String(currentB);
    }

    if (lastCompiledFn) {
        renderEquationBase(lastCompiledFn, currentMaterialType, currentB);
    }
    return true;
};

window.setBaseMaterial = function (materialType) {
    const nextMaterial = normalizeBaseMaterial(materialType, currentMaterialType);
    currentMaterialType = nextMaterial;
    if (lastCompiledFn) {
        renderEquationBase(lastCompiledFn, nextMaterial, currentB);
    }
    return true;
};

window.setFrontWallMaterial = function (materialType) {
    currentFrontWallMaterial = normalizeWallMaterial(materialType, currentFrontWallMaterial);
    if (lastFrontWallExpr) {
        return window.updateFrontWall(lastFrontWallExpr, currentFrontWallMaterial);
    }
    return true;
};

window.setBackWallMaterial = function (materialType) {
    currentBackWallMaterial = normalizeWallMaterial(materialType, currentBackWallMaterial);
    if (lastBackWallExpr) {
        return window.updateBackWall(lastBackWallExpr, currentBackWallMaterial);
    }
    return true;
};

window.setLeftWallMaterial = function (materialType) {
    currentLeftWallMaterial = normalizeWallMaterial(materialType, currentLeftWallMaterial);
    if (lastLeftWallExpr) {
        return window.updateLeftWall(lastLeftWallExpr, currentLeftWallMaterial);
    }
    return true;
};

window.setRightWallMaterial = function (materialType) {
    currentRightWallMaterial = normalizeWallMaterial(materialType, currentRightWallMaterial);
    if (lastRightWallExpr) {
        return window.updateRightWall(lastRightWallExpr, currentRightWallMaterial);
    }
    return true;
};

window.updateFrontWall = function (expr, materialType) {
    const { inputEl } = getWallControls('front');
    const parsed = prepareWallExpression(expr, activeBaseMetrics.depthWidth / 2);
    if (!parsed) {
        showEquationError('Enter a valid front wall equation (e.g. y = 2(15) + 5 or y = 4x + 5).', inputEl);
        return false;
    }

    if (materialType) {
        currentFrontWallMaterial = normalizeWallMaterial(materialType, currentFrontWallMaterial);
    }

    lastFrontWallExpr = expr;
    clearSingleWall('front');
    if (baseMesh) {
        frontWallMesh = buildWallMesh(parsed, activeBaseMetrics.depthWidth / 2, currentFrontWallMaterial, true);
        scene.add(frontWallMesh);
    }
    return true;
};

window.updateBackWall = function (expr, materialType) {
    const { inputEl } = getWallControls('back');
    const parsed = prepareWallExpression(expr, -activeBaseMetrics.depthWidth / 2);
    if (!parsed) {
        showEquationError('Enter a valid back wall equation (e.g. y = 2(15) + 5 or y = 4x + 5).', inputEl);
        return false;
    }

    if (materialType) {
        currentBackWallMaterial = normalizeWallMaterial(materialType, currentBackWallMaterial);
    }

    lastBackWallExpr = expr;
    clearSingleWall('back');
    if (baseMesh) {
        backWallMesh = buildWallMesh(parsed, -activeBaseMetrics.depthWidth / 2, currentBackWallMaterial, false);
        scene.add(backWallMesh);
    }
    return true;
};

window.updateLeftWall = function (expr, materialType) {
    const { inputEl } = getWallControls('left');
    const parsed = prepareWallExpression(expr, -activeBaseMetrics.halfSpan);
    if (!parsed) {
        showEquationError('Enter a valid left wall equation (e.g. y = 2(15) + 5 or y = 4x + 5).', inputEl);
        return false;
    }

    if (materialType) {
        currentLeftWallMaterial = normalizeWallMaterial(materialType, currentLeftWallMaterial);
    }

    lastLeftWallExpr = expr;
    clearSingleWall('left');
    if (baseMesh) {
        leftWallMesh = buildSideWallMesh(parsed, -activeBaseMetrics.halfSpan, currentLeftWallMaterial, true);
        scene.add(leftWallMesh);
    }
    return true;
};

window.updateRightWall = function (expr, materialType) {
    const { inputEl } = getWallControls('right');
    const parsed = prepareWallExpression(expr, activeBaseMetrics.halfSpan);
    if (!parsed) {
        showEquationError('Enter a valid right wall equation (e.g. y = 2(15) + 5 or y = 4x + 5).', inputEl);
        return false;
    }

    if (materialType) {
        currentRightWallMaterial = normalizeWallMaterial(materialType, currentRightWallMaterial);
    }

    lastRightWallExpr = expr;
    clearSingleWall('right');
    if (baseMesh) {
        rightWallMesh = buildSideWallMesh(parsed, activeBaseMetrics.halfSpan, currentRightWallMaterial, false);
        scene.add(rightWallMesh);
    }
    return true;
};

window.updateArchitectureBase = function (expr, materialType) {
    const matSelect = getBaseMaterialSelectEl();
    const selectedMatFromUi = matSelect && matSelect.value ? matSelect.value : null;
    const nextMaterial = materialType
        ? normalizeBaseMaterial(materialType, currentMaterialType)
        : normalizeBaseMaterial(selectedMatFromUi || currentMaterialType, currentMaterialType);

    const jsExpr = prepareMathExpression(expr);
    if (!jsExpr) {
        showEquationError('Enter a valid math equation in terms of x (e.g. y = 4(5) + 10 = 30, y = 4(10) + 10 = 50).');
        return false;
    }

    let fn;
    try {
        fn = new Function('x', `return (${jsExpr});`);
    } catch (err) {
        showEquationError(`Invalid math syntax (${err.message}).`);
        return false;
    }

    currentBaseLength = extractBaseLength(expr);
    currentB = extractBreadthB(expr);

    const breadthEl = getBreadthInputEl();
    if (breadthEl && document.activeElement !== breadthEl) {
        breadthEl.value = String(currentB);
    }

    const testPoints = sampleEquationPoints(fn, 20, currentBaseLength);
    const hasFinite = testPoints.some(p => Number.isFinite(p.yRaw));

    if (!hasFinite) {
        showEquationError('Equation did not produce valid numeric values.');
        return false;
    }

    currentMaterialType = nextMaterial;
    if (matSelect && matSelect.value !== nextMaterial) {
        const optionMatch = Array.from(matSelect.options).find(
            (opt) => opt.value.toLowerCase() === nextMaterial
        );
        if (optionMatch) matSelect.value = optionMatch.value;
    }

    lastCompiledFn = fn;
    renderEquationBase(fn, nextMaterial, currentB);
    lastEquation = expr;
    highestUnlockedStep = Math.max(highestUnlockedStep, 2);
    goToBuildStep(2);
    console.log('Plotted:', expr, '-> base:', currentBaseLength, '-> B:', currentB, '-> mat:', currentMaterialType, '->', jsExpr);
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

    return window.updateArchitectureBase(expr, materialType);
};

function preventFormReload(e) {
    const form = e.target?.closest ? e.target.closest('form') : null;
    if (form || e.target?.tagName === 'FORM') {
        e.preventDefault();
        e.stopImmediatePropagation();
    }
}

function bindControls() {
    document.addEventListener('submit', preventFormReload, true);

    const forms = new Set(document.querySelectorAll('form'));
    ['equation-input', 'breadth-b-input', 'front-wall-input', 'back-wall-input', 'left-wall-input', 'right-wall-input'].forEach((id) => {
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

    const inputEl = document.getElementById('equation-input');
    const plotBtn =
        document.getElementById('plot-equation-btn') ||
        document.getElementById('plot-btn') ||
        Array.from(document.querySelectorAll('button')).find((btn) =>
            /plot\s*base/i.test(btn.textContent || '')
        ) ||
        document.querySelector('button:not([data-base-preset]):not([data-base-material]):not([data-front-wall-material]):not([data-back-wall-material])');

    if (plotBtn && inputEl) {
        plotBtn.addEventListener('click', (e) => {
            e.preventDefault();
            window.updateArchitectureBase(inputEl.value, getBaseMaterialSelected());
        });

        inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                window.updateArchitectureBase(inputEl.value, getBaseMaterialSelected());
            }
        });
    }

    const baseMatSelect = getBaseMaterialSelectEl();
    if (baseMatSelect) {
        baseMatSelect.addEventListener('change', (e) => {
            window.setBaseMaterial(e.target.value);
        });
    }

    const frontMatSelect = getWallMaterialSelectEl('front');
    if (frontMatSelect) {
        frontMatSelect.addEventListener('change', (e) => {
            window.setFrontWallMaterial(e.target.value);
        });
    }

    const backMatSelect = getWallMaterialSelectEl('back');
    if (backMatSelect) {
        backMatSelect.addEventListener('change', (e) => {
            window.setBackWallMaterial(e.target.value);
        });
    }

    const leftMatSelect = getWallMaterialSelectEl('left');
    if (leftMatSelect) {
        leftMatSelect.addEventListener('change', (e) => {
            window.setLeftWallMaterial(e.target.value);
        });
    }

    const rightMatSelect = getWallMaterialSelectEl('right');
    if (rightMatSelect) {
        rightMatSelect.addEventListener('change', (e) => {
            window.setRightWallMaterial(e.target.value);
        });
    }

    const breadthEl = ensureBreadthInputBeneathEquation();
    if (breadthEl) {
        breadthEl.addEventListener('input', (e) => {
            window.setBreadthB(e.target.value);
        });
        breadthEl.addEventListener('change', (e) => {
            window.setBreadthB(e.target.value);
        });
        breadthEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                window.setBreadthB(e.target.value);
            }
        });
    }

    const { inputEl: frontWallInput, btnEl: frontWallBtn } = getWallControls('front');
    if (frontWallBtn && frontWallInput) {
        const handleFrontSubmit = (e) => {
            e.preventDefault();
            const fSelect = getWallMaterialSelectEl('front');
            const fMat = fSelect && fSelect.value ? fSelect.value : currentFrontWallMaterial;
            if (window.updateFrontWall(frontWallInput.value, fMat)) {
                console.log('Front wall updated:', frontWallInput.value, fMat);
                highestUnlockedStep = Math.max(highestUnlockedStep, 3);
                goToBuildStep(3);
            }
        };
        frontWallBtn.addEventListener('click', handleFrontSubmit);
        frontWallInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') handleFrontSubmit(e);
        });
    }

    const { inputEl: backWallInput, btnEl: backWallBtn } = getWallControls('back');
    if (backWallBtn && backWallInput) {
        const handleBackSubmit = (e) => {
            e.preventDefault();
            const bSelect = getWallMaterialSelectEl('back');
            const bMat = bSelect && bSelect.value ? bSelect.value : currentBackWallMaterial;
            if (window.updateBackWall(backWallInput.value, bMat)) {
                console.log('Back wall updated:', backWallInput.value, bMat);
                highestUnlockedStep = Math.max(highestUnlockedStep, 4);
                goToBuildStep(4);
            }
        };
        backWallBtn.addEventListener('click', handleBackSubmit);
        backWallInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') handleBackSubmit(e);
        });
    }

    const { inputEl: leftWallInput, btnEl: leftWallBtn } = getWallControls('left');
    if (leftWallBtn && leftWallInput) {
        const handleLeftSubmit = (e) => {
            e.preventDefault();
            const lSelect = getWallMaterialSelectEl('left');
            const lMat = lSelect && lSelect.value ? lSelect.value : currentLeftWallMaterial;
            if (window.updateLeftWall(leftWallInput.value, lMat)) {
                console.log('Left wall updated:', leftWallInput.value, lMat);
                highestUnlockedStep = Math.max(highestUnlockedStep, 5);
                goToBuildStep(5);
            }
        };
        leftWallBtn.addEventListener('click', handleLeftSubmit);
        leftWallInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') handleLeftSubmit(e);
        });
    }

    const { inputEl: rightWallInput, btnEl: rightWallBtn } = getWallControls('right');
    if (rightWallBtn && rightWallInput) {
        const handleRightSubmit = (e) => {
            e.preventDefault();
            const rSelect = getWallMaterialSelectEl('right');
            const rMat = rSelect && rSelect.value ? rSelect.value : currentRightWallMaterial;
            if (window.updateRightWall(rightWallInput.value, rMat)) {
                console.log('Right wall updated:', rightWallInput.value, rMat);
            }
        };
        rightWallBtn.addEventListener('click', handleRightSubmit);
        rightWallInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') handleRightSubmit(e);
        });
    }

    document.querySelectorAll('.step-pill, .btn-step-back').forEach((btn) => {
        btn.addEventListener('click', () => {
            const targetStep = Number(btn.getAttribute('data-step-target'));
            if (!btn.disabled && targetStep <= highestUnlockedStep) {
                goToBuildStep(targetStep);
            }
        });
    });

    goToBuildStep(1);
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindControls, { once: true });
} else {
    bindControls();
}