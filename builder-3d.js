import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const container = document.querySelector('.checker-frame') || document.body;
if (getComputedStyle(container).position === 'static') {
    container.style.position = 'relative';
}

const scene = new THREE.Scene();

function getAspect() {
    return container.clientWidth / Math.max(1, container.clientHeight);
}

const camera = new THREE.PerspectiveCamera(60, getAspect(), 0.1, 1000);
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

scene.add(new THREE.AmbientLight(0xffffff, 0.85));

const dirLight = new THREE.DirectionalLight(0x38bdf8, 1.5);
dirLight.position.set(4, 8, 5);
scene.add(dirLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0.6);
fillLight.position.set(-5, 3, -4);
scene.add(fillLight);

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
let currentMaterialType = 'concrete'; // 'concrete' | 'wood'

function showEquationError(message) {
    const inputEl = document.getElementById('equation-input');
    if (inputEl) {
        inputEl.setCustomValidity(message);
        inputEl.reportValidity();
        inputEl.addEventListener('input', () => inputEl.setCustomValidity(''), { once: true });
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

/**
 * Normalizes math expressions across linear, quadratic, polynomial,
 * trig, exponential, logarithmic, and root functions into safe JS.
 */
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
        ctx.fillStyle = '#9aa0a8';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        for (let i = 0; i < 4500; i++) {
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

            ctx.fillStyle = 'rgba(35, 14, 3, 0.65)';
            ctx.fillRect(x0, 0, 2, canvas.height);

            ctx.fillStyle = 'rgba(255, 195, 130, 0.14)';
            ctx.fillRect(x0 + 2, 0, 1.5, canvas.height);
        }
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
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

    const baseThickness = 1.4;
    const dynamicMaxRise = Math.min(Math.max(0.8 + Math.log1p(maxAbsY) * 1.15, 0.4), 3.5);
    const scaleY = dynamicMaxRise / maxAbsY;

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

function renderEquationBase(fn, materialType) {
    if (baseMesh) {
        scene.remove(baseMesh);
        baseMesh.geometry.dispose();
        baseMesh.material.map?.dispose();
        baseMesh.material.dispose();
    }

    disposePlaceholderCube();

    const sculptedGeometry = buildSculptedBaseGeometry(fn);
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

window.setBaseMaterial = function (materialType) {
    const nextMaterial = materialType === 'wood' ? 'wood' : 'concrete';
    currentMaterialType = nextMaterial;
    if (lastEquation) {
        window.updateArchitectureBase(lastEquation, nextMaterial);
    }
};

window.updateArchitectureBase = function (expr, materialType) {
    const nextMaterial = materialType
        ? (materialType === 'wood' ? 'wood' : 'concrete')
        : currentMaterialType;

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
    console.log('Plotted:', expr, '->', jsExpr);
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
    const plotBtn = document.getElementById('plot-btn') || document.querySelector('button:not([data-base-preset])');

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

    document.querySelectorAll('[data-base-preset]').forEach((el) => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            const presetKey = el.getAttribute('data-base-preset');
            window.applyBasePreset(presetKey, currentMaterialType);
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindControls);
} else {
    bindControls();
}