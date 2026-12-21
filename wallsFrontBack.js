import * as THREE from 'three';
import {
    scene,
    WALL_GLASS_TYPES,
    archState,
    registerArchitectureHooks,
    goToBuildStep,
    normalizeWallMaterial,
    createWallMaterial,
    showEquationError,
    prepareWallExpression,
    safeEvalY,
    disposeWallMesh
} from './sceneCore.js';

const DEFAULT_WALL_HEIGHT = 3.0;

function getFrontBackMaterialSelectEl(which) {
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

function getFrontBackWallControls(which) {
    const config = {
        front: {
            panelId: 'step-panel-2',
            inputId: 'front-wall-input',
            btnId: 'build-front-wall-btn',
            altBtnId: 'front-wall-btn',
            matAttr: '[data-front-wall-material]'
        },
        back: {
            panelId: 'step-panel-3',
            inputId: 'back-wall-input',
            btnId: 'build-back-wall-btn',
            altBtnId: 'back-wall-btn',
            matAttr: '[data-back-wall-material]'
        }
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

function normalizeMathBody(rawBody, allowedVars = ['x']) {
    if (!rawBody || typeof rawBody !== 'string') return null;

    let expr = rawBody
        .trim()
        .replace(/[−–—]/g, '-')
        .replace(/×/g, '*')
        .replace(/÷/g, '/')
        .replace(/\|([^|]+)\|/g, 'abs($1)')
        .replace(/\^/g, '**')
        .replace(/(\d)\s*([a-zA-Z(])/g, '$1*$2')
        .replace(/(\))\s*(\()/g, '$1*$2')
        .replace(/(\))\s*([a-zA-Z0-9])/g, '$1*$2')
        .replace(/\b([xyz])\s*(\()/gi, '$1*$2');

    const mathTokens = [
        'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2',
        'sinh', 'cosh', 'tanh', 'sqrt', 'cbrt', 'abs',
        'log', 'log10', 'log2', 'exp', 'pow', 'floor', 'ceil', 'round',
        'min', 'max', 'sign'
    ];
    for (const fnName of mathTokens) {
        const re = new RegExp(`(?<!Math\\.)\\b${fnName}\\b`, 'g');
        expr = expr.replace(re, `Math.${fnName}`);
    }

    expr = expr
        .replace(/(?<!Math\.)\bpi\b/gi, 'Math.PI')
        .replace(/(?<!Math\.|[a-zA-Z0-9_])e(?![a-zA-Z0-9_])/g, 'Math.E');

    try {
        // eslint-disable-next-line no-new-func
        const testFn = new Function(...allowedVars, `return (${expr});`);
        testFn(...allowedVars.map(() => 1));
        return expr;
    } catch {
        return null;
    }
}

function parseFrontBackEquation(rawInput, defaultZ) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) return null;

    const eqMatch = trimmed.match(/^([a-zA-Z](?:\s*\(\s*[a-zA-Z]\s*\))?)\s*=\s*(.+)$/);
    const lhs = eqMatch ? eqMatch[1].replace(/\s+/g, '').toLowerCase() : 'y';
    const rhs = eqMatch ? eqMatch[2].trim() : trimmed;

    // Case 1: z = ...
    if (lhs === 'z' || lhs === 'z(x)' || lhs === 'z(y)') {
        const usesY = lhs === 'z(y)' || (/\by\b/i.test(rhs) && !/\bx\b/i.test(rhs));
        if (usesY) {
            const jsExpr = normalizeMathBody(rhs, ['y']);
            return jsExpr ? { mode: 'profileY', jsExpr } : null;
        }

        const jsExpr = normalizeMathBody(rhs, ['x']);
        if (!jsExpr) return null;

        if (!/\bx\b/i.test(rhs)) {
            try {
                // eslint-disable-next-line no-new-func
                const val = Number(new Function(`return (${jsExpr});`)());
                if (Number.isFinite(val)) {
                    return { mode: 'plane', coordValue: val };
                }
            } catch {
                // fall through to floorCurve
            }
        }
        return { mode: 'floorCurve', jsExpr };
    }

    // Case 2: y = f(x), f(x) = ..., or bare expression in x
    if (lhs === 'y' || lhs === 'y(x)' || lhs === 'f(x)' || !eqMatch) {
        const jsExpr = normalizeMathBody(rhs, ['x']);
        if (jsExpr) {
            return { mode: 'heightCurve', jsExpr };
        }
    }

    const coreParsed = prepareWallExpression(trimmed, defaultZ);
    if (coreParsed) {
        if (coreParsed.mode === 'plane') return coreParsed;
        const jsExpr = normalizeMathBody(coreParsed.jsExpr, ['x']);
        if (jsExpr) return { ...coreParsed, mode: 'heightCurve', jsExpr };
    }

    return null;
}

function buildExtrudedFloorCurveMesh(pointsXZ, wallHeight, thickness, wallMat) {
    const halfThick = thickness / 2;
    const leftSide = [];
    const rightSide = [];

    for (let i = 0; i < pointsXZ.length; i++) {
        const prev = pointsXZ[Math.max(0, i - 1)];
        const next = pointsXZ[Math.min(pointsXZ.length - 1, i + 1)];
        let dx = next.x - prev.x;
        let dz = next.z - prev.z;
        const len = Math.hypot(dx, dz) || 1;
        dx /= len;
        dz /= len;

        const nx = dz;
        const ny = dx;

        const sx = pointsXZ[i].x;
        const sy = -pointsXZ[i].z;

        leftSide.push(new THREE.Vector2(sx + nx * halfThick, sy + ny * halfThick));
        rightSide.push(new THREE.Vector2(sx - nx * halfThick, sy - ny * halfThick));
    }

    const shape = new THREE.Shape();
    shape.moveTo(leftSide[0].x, leftSide[0].y);
    for (let i = 1; i < leftSide.length; i++) {
        shape.lineTo(leftSide[i].x, leftSide[i].y);
    }
    for (let i = rightSide.length - 1; i >= 0; i--) {
        shape.lineTo(rightSide[i].x, rightSide[i].y);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: wallHeight,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 1
    });

    geo.rotateX(-Math.PI / 2);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, wallMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}

export function clearFrontBackWall(which) {
    if (which === 'front' && archState.frontWallMesh) {
        disposeWallMesh(archState.frontWallMesh);
        archState.frontWallMesh = null;
    }
    if (which === 'back' && archState.backWallMesh) {
        disposeWallMesh(archState.backWallMesh);
        archState.backWallMesh = null;
    }
}

export function buildFrontBackWallMesh(parsed, defaultZ, wallMaterialType, isFront) {
    const {
        spanLength = 4,
        depthWidth = 4,
        halfSpan = 2,
        baseLength = spanLength
    } = archState.activeBaseMetrics || {};

    const wallMat = createWallMaterial(wallMaterialType, isFront);
    const thickness = WALL_GLASS_TYPES.has(normalizeWallMaterial(wallMaterialType)) ? 0.06 : 0.14;
    const halfDepth = Math.max(0.25, depthWidth / 2);
    const heightFactor = Number(archState.currentWallHeightFactor) || 1.0;

    // Full room height in world units (independent of base auto-scale)
    const wallHeight = Math.max(0.5, DEFAULT_WALL_HEIGHT * heightFactor);
    const effectiveSpan = baseLength > 0 ? baseLength : spanLength;

    // 1. Flat vertical plane (e.g. z = 3 or z = -3)
    if (parsed.mode === 'plane') {
        const rawCoord = parsed.coordValue ?? parsed.zValue ?? defaultZ;
        const clampedZ = Math.min(halfDepth, Math.max(-halfDepth, rawCoord));
        const geo = new THREE.BoxGeometry(spanLength, wallHeight, thickness);
        geo.translate(0, wallHeight / 2, clampedZ);
        const mesh = new THREE.Mesh(geo, wallMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    // 2. Floor-path curve in XZ plane (e.g. z = 0.25abs(x) - 3.5)
    if (parsed.mode === 'floorCurve') {
        // eslint-disable-next-line no-new-func
        const fn = new Function('x', `return (${parsed.jsExpr});`);
        const steps = 240;
        const pointsXZ = [];

        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const x3D = -halfSpan + t * spanLength;
            const xMath = -effectiveSpan / 2 + t * effectiveSpan;

            let zMath = safeEvalY(fn, xMath);
            if (!Number.isFinite(zMath) || Number.isNaN(zMath)) {
                zMath = defaultZ;
            }
            const clampedZ = Math.min(halfDepth, Math.max(-halfDepth, zMath));
            pointsXZ.push({ x: x3D, z: clampedZ });
        }

        return buildExtrudedFloorCurveMesh(pointsXZ, wallHeight, thickness, wallMat);
    }

    // 3. Sloped/curved profile along Y (e.g. z = 0.2y + 2)
    if (parsed.mode === 'profileY') {
        // eslint-disable-next-line no-new-func
        const fn = new Function('y', `return (${parsed.jsExpr});`);
        const steps = 120;
        const frontPts = [];
        const backPts = [];

        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const y3D = t * wallHeight;
            let zMath = Number(fn(y3D));
            if (!Number.isFinite(zMath) || Number.isNaN(zMath)) zMath = defaultZ;
            const clampedZ = Math.min(halfDepth, Math.max(-halfDepth, zMath));
            frontPts.push(new THREE.Vector2(-clampedZ - thickness / 2, y3D));
            backPts.push(new THREE.Vector2(-clampedZ + thickness / 2, y3D));
        }

        const shape = new THREE.Shape();
        shape.moveTo(frontPts[0].x, frontPts[0].y);
        for (let i = 1; i < frontPts.length; i++) shape.lineTo(frontPts[i].x, frontPts[i].y);
        for (let i = backPts.length - 1; i >= 0; i--) shape.lineTo(backPts[i].x, backPts[i].y);
        shape.closePath();

        const geo = new THREE.ExtrudeGeometry(shape, {
            depth: spanLength,
            bevelEnabled: false,
            steps: 1,
            curveSegments: 1
        });
        geo.rotateY(Math.PI / 2);
        geo.translate(-halfSpan, 0, 0);
        geo.computeVertexNormals();

        const mesh = new THREE.Mesh(geo, wallMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    // 4. Height Curve: y = f(x) extruded vertically from y = 0 up to y_wall * heightFactor
    // (Does NOT multiply by base auto-scale scaleY so walls keep full room height)
    // eslint-disable-next-line no-new-func
    const fn = new Function('x', `return (${parsed.jsExpr});`);
    const shape = new THREE.Shape();
    shape.moveTo(-halfSpan, 0);

    const steps = 240;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x3D = -halfSpan + t * spanLength;
        const xMath = -effectiveSpan / 2 + t * effectiveSpan;

        let evaluated = safeEvalY(fn, xMath);
        if (!Number.isFinite(evaluated) || Number.isNaN(evaluated)) {
            evaluated = DEFAULT_WALL_HEIGHT;
        }

        const clampedY = Math.min(20, Math.max(0, evaluated));
        const yVal = Math.max(0.25, clampedY * heightFactor);

        shape.lineTo(x3D, yVal);
    }

    shape.lineTo(halfSpan, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 24
    });

    const wallZ = isFront ? (halfDepth - thickness / 2) : (-halfDepth + thickness / 2);
    geo.translate(0, 0, wallZ);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, wallMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}

function applyFrontBackWallInternal(which, expr, materialType, showErrors = true) {
    const map = {
        front: {
            isFront: true,
            getDefault: () => archState.activeBaseMetrics.depthWidth / 2,
            setExpr: (v) => { archState.lastFrontWallExpr = v; },
            setMat: (m) => { archState.currentFrontWallMaterial = m; },
            getMat: () => archState.currentFrontWallMaterial,
            setMesh: (m) => { archState.frontWallMesh = m; },
            msg: 'Enter a valid equation in x (e.g. y = 4x + 5, z = 0.25abs(x) - 3.5, or z = 2).'
        },
        back: {
            isFront: false,
            getDefault: () => -archState.activeBaseMetrics.depthWidth / 2,
            setExpr: (v) => { archState.lastBackWallExpr = v; },
            setMat: (m) => { archState.currentBackWallMaterial = m; },
            getMat: () => archState.currentBackWallMaterial,
            setMesh: (m) => { archState.backWallMesh = m; },
            msg: 'Enter a valid equation in x (e.g. y = 4x + 5, z = 0.25abs(x) - 3.5, or z = -2).'
        }
    }[which];

    if (!map) return false;
    const { inputEl } = getFrontBackWallControls(which);
    const trimmed = String(expr || '').trim();

    if (!trimmed) {
        map.setExpr(null);
        clearFrontBackWall(which);
        return true;
    }

    const parsed = parseFrontBackEquation(trimmed, map.getDefault());
    if (!parsed) {
        if (showErrors) showEquationError(map.msg, inputEl);
        return false;
    }

    if (materialType) {
        map.setMat(normalizeWallMaterial(materialType, map.getMat()));
    }

    map.setExpr(trimmed);
    clearFrontBackWall(which);
    if (archState.baseMesh) {
        const mesh = buildFrontBackWallMesh(parsed, map.getDefault(), map.getMat(), map.isFront);
        map.setMesh(mesh);
        scene.add(mesh);
    }
    return true;
}

export function refreshFrontBackWalls() {
    if (!archState.baseMesh) return;

    if (archState.lastFrontWallExpr) {
        applyFrontBackWallInternal('front', archState.lastFrontWallExpr, archState.currentFrontWallMaterial, false);
    }

    if (archState.lastBackWallExpr) {
        applyFrontBackWallInternal('back', archState.lastBackWallExpr, archState.currentBackWallMaterial, false);
    }
}

window.setFrontWallMaterial = function (materialType) {
    archState.currentFrontWallMaterial = normalizeWallMaterial(materialType, archState.currentFrontWallMaterial);
    if (archState.lastFrontWallExpr) {
        return window.updateFrontWall(archState.lastFrontWallExpr, archState.currentFrontWallMaterial);
    }
    return true;
};

window.setBackWallMaterial = function (materialType) {
    archState.currentBackWallMaterial = normalizeWallMaterial(materialType, archState.currentBackWallMaterial);
    if (archState.lastBackWallExpr) {
        return window.updateBackWall(archState.lastBackWallExpr, archState.currentBackWallMaterial);
    }
    return true;
};

window.updateFrontWall = (expr, materialType) => applyFrontBackWallInternal('front', expr, materialType, true);
window.updateBackWall = (expr, materialType) => applyFrontBackWallInternal('back', expr, materialType, true);

registerArchitectureHooks({
    refreshFrontBackWalls,
    clearWall: (which) => {
        if (which === 'front' || which === 'back') clearFrontBackWall(which);
    }
});

function bindFrontBackWallControls() {
    const frontMatSelect = getFrontBackMaterialSelectEl('front');
    if (frontMatSelect) {
        frontMatSelect.addEventListener('change', (e) => {
            window.setFrontWallMaterial(e.target.value);
        });
    }

    const backMatSelect = getFrontBackMaterialSelectEl('back');
    if (backMatSelect) {
        backMatSelect.addEventListener('change', (e) => {
            window.setBackWallMaterial(e.target.value);
        });
    }

    const wireFrontBackWall = (which, nextStep) => {
        const { inputEl: wallInput, btnEl: wallBtn } = getFrontBackWallControls(which);
        if (!wallInput) return;

        let debounceTimer = null;
        const getMat = () => {
            const sel = getFrontBackMaterialSelectEl(which);
            return sel && sel.value ? normalizeWallMaterial(sel.value) : null;
        };

        wallInput.addEventListener('input', () => {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                applyFrontBackWallInternal(which, wallInput.value, getMat(), false);
            }, 140);
        });

        wallInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                clearTimeout(debounceTimer);
                const ok = applyFrontBackWallInternal(which, wallInput.value, getMat(), true);
                if (ok && nextStep) {
                    archState.highestUnlockedStep = Math.max(archState.highestUnlockedStep, nextStep);
                    goToBuildStep(nextStep);
                }
            }
        });

        if (wallBtn) {
            wallBtn.addEventListener('click', (e) => {
                e.preventDefault();
                clearTimeout(debounceTimer);
                const ok = applyFrontBackWallInternal(which, wallInput.value, getMat(), true);
                if (ok && nextStep) {
                    archState.highestUnlockedStep = Math.max(archState.highestUnlockedStep, nextStep);
                    goToBuildStep(nextStep);
                }
            });
        }
    };

    wireFrontBackWall('front', 3);
    wireFrontBackWall('back', 4);

    document.querySelectorAll('[data-front-wall-material]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            window.setFrontWallMaterial(btn.getAttribute('data-front-wall-material'));
        });
    });

    document.querySelectorAll('[data-back-wall-material]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            window.setBackWallMaterial(btn.getAttribute('data-back-wall-material'));
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindFrontBackWallControls, { once: true });
} else {
    bindFrontBackWallControls();
}