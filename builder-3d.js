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

// Lightweight procedural grass ground texture (low GPU cost)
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

// Single green ground instance for 3D depth (no blade particles)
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

// Placeholder spinning cube before an equation is plotted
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

let baseMesh = null;
let lastEquation = null;
let lastCompiledFn = null;
let currentMaterialType = 'concrete'; // 'concrete' | 'wood'
let currentBaseLength = 5;
let currentB = 4.5; // Breadth parameter B in 0 <= z <= B

function showEquationError(message) {
    const inputEl = document.getElementById('equation-input');
    if (inputEl) {
        inputEl.setCustomValidity(message);
        inputEl.reportValidity();
        inputEl.addEventListener('input', () => inputEl.setCustomValidity(''), { once: true });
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

/**
 * Normalizes math expressions across linear, quadratic, polynomial,
 * trig, exponential, logarithmic, and root functions into safe JS.
 */
function prepareMathExpression(expr) {
    let cleaned = String(expr || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-')
        .replace(/(?:,\s*|\s+|\b)B\s*=\s*\d+(?:\.\d+)?/g, '')
        .replace(/\bbase(?:\s*length)?\s*(?:=|:|is)?\s*\d+(?:\.\d+)?/gi, '')
        .replace(/=\s*-?\d+(?:\.\d+)?\s*$/, '')
        .replace(/^(y|f\(x\))\s*=\s*/i, '')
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

    // Disambiguate unary +/- before ** so JS does not throw a SyntaxError
    cleaned = cleaned.replace(
        /(^|[+\-*/(])\s*([+\-])\s*([a-zA-Z0-9_.]+|\([^()]+\))\s*\*\*/g,
        (_, prefix, sign, base) => `${prefix}(${sign}${base})**`
    );

    if (!hasBalancedParentheses(cleaned)) {
        return null;
    }

    if (!/\bx\b/i.test(cleaned)) {
        return null;
    }

    const remainder = cleaned
        .replace(/\b(sin|cos|tan|asin|acos|atan|sqrt|cbrt|abs|log|log10|log2|exp|pow|pi|e|x)\b/gi, '')
        .replace(/[0-9+\-*/().\s]/g, '');

    if (remainder.length > 0) {
        return null;
    }

    return cleaned
        .replace(
            /\b(sin|cos|tan|asin|acos|atan|sqrt|cbrt|abs|log|log10|log2|exp|pow)\b/gi,
            (_, fn) => `Math.${fn.toLowerCase()}`
        )
        .replace(/\bpi\b/gi, 'Math.PI')
        .replace(/\be\b/gi, 'Math.E');
}

function createProceduralTexture(type, repeatX = 0.35, repeatY = 0.35) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    if (type === 'concrete') {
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

/**
 * Evaluates fn(x) safely across [0, baseLength] and compresses extreme spikes
 * while preserving shape differences.
 */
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
    const baseLength = currentBaseLength;
    const rawPoints = sampleEquationPoints(fn, 200, baseLength);

    // 0 <= z <= B maps to extrusion depth B along Z without altering X length or Y height/slope
    const spanLength = Math.min(Math.max(baseLength * 1.2, 2.0), 24.0);
    const depthWidth = Math.min(Math.max(Number(breadthB) || 4.5, 0.5), 24.0);
    const halfSpan = spanLength / 2;

    const minRawY = Math.min(...rawPoints.map(p => p.yRaw));
    const lift = minRawY < 0 ? -minRawY : 0;

    const shiftedVals = rawPoints.map(p => p.yRaw + lift);
    const maxShifted = Math.max(...shiftedVals, 1e-6);
    const scaleY = maxShifted > 60 ? (4.8 / maxShifted) : 0.08;

    const profileShape = new THREE.Shape();
    profileShape.moveTo(-halfSpan, 0);

    for (let i = 0; i < rawPoints.length; i++) {
        const x3D = -halfSpan + rawPoints[i].t * spanLength;
        const y3D = Math.max(0.05, (rawPoints[i].yRaw + lift) * scaleY);
        profileShape.lineTo(x3D, y3D);
    }

    profileShape.lineTo(halfSpan, 0);
    profileShape.closePath();

    const geo = new THREE.ExtrudeGeometry(profileShape, {
        depth: depthWidth,
        bevelEnabled: false,
        steps: 1
    });

    geo.translate(0, 0, -depthWidth / 2);
    return geo;
}

function disposePlaceholderCube() {
    if (!cube.visible) return;
    cube.visible = false;
    scene.remove(cube);
    cubeGeometry.dispose();
    cubeMaterial.dispose();
}

function renderEquationBase(fn, materialType, breadthB = currentB) {
    if (baseMesh) {
        scene.remove(baseMesh);
        baseMesh.geometry.dispose();
        baseMesh.material.map?.dispose();
        baseMesh.material.dispose();
    }

    disposePlaceholderCube();

    const sculptedGeometry = buildSculptedBaseGeometry(fn, breadthB);
    const isWood = materialType === 'wood';
    const texture = createProceduralTexture(materialType, 0.35, 0.35);

    const baseMaterial = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: isWood ? 0.72 : 0.90,
        metalness: isWood ? 0.02 : 0.04
    });

    baseMesh = new THREE.Mesh(sculptedGeometry, baseMaterial);
    scene.add(baseMesh);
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
    const nextMaterial = materialType === 'wood' ? 'wood' : 'concrete';
    currentMaterialType = nextMaterial;
    if (lastEquation) {
        return window.updateArchitectureBase(lastEquation, nextMaterial);
    }
    return true;
};

window.updateArchitectureBase = function (expr, materialType) {
    const nextMaterial = materialType
        ? (materialType === 'wood' ? 'wood' : 'concrete')
        : currentMaterialType;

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

    lastCompiledFn = fn;
    renderEquationBase(fn, nextMaterial, currentB);
    currentMaterialType = nextMaterial;
    lastEquation = expr;
    console.log('Plotted:', expr, '-> base:', currentBaseLength, '-> B:', currentB, '->', jsExpr);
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

function bindControls() {
    const inputEl = document.getElementById('equation-input');
    const plotBtn = document.getElementById('plot-btn') || document.querySelector('button:not([data-base-preset]):not([data-base-material])');

    if (plotBtn && inputEl) {
        plotBtn.addEventListener('click', (e) => {
            e.preventDefault();
            window.updateArchitectureBase(inputEl.value, currentMaterialType);
        });

        inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                window.updateArchitectureBase(inputEl.value, currentMaterialType);
            }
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

    document.querySelectorAll('[data-base-preset]').forEach((el) => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            const presetKey = el.getAttribute('data-base-preset');
            window.applyBasePreset(presetKey, currentMaterialType);
        });
    });

    document.querySelectorAll('[data-base-material]').forEach((el) => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            const mat = el.getAttribute('data-base-material');
            window.setBaseMaterial(mat);
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindControls);
} else {
    bindControls();
}

window.dispatchEvent(new CustomEvent('builder3d:ready'));