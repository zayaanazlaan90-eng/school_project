import * as THREE from 'three';
import {
    scene,
    WALL_GLASS_TYPES,
    archState,
    getEffectiveWallMetrics,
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

function getLeftRightMaterialSelectEl(which) {
    const config = {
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

function getLeftRightWallControls(which) {
    const config = {
        left: {
            panelId: 'step-panel-4',
            inputId: 'left-wall-input',
            btnId: 'build-left-wall-btn',
            altBtnId: 'left-wall-btn',
            matAttr: '[data-left-wall-material]'
        },
        right: {
            panelId: 'step-panel-5',
            inputId: 'right-wall-input',
            btnId: 'build-right-wall-btn',
            altBtnId: 'right-wall-btn',
            matAttr: '[data-right-wall-material]'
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

function normalizeMathBody(rawBody, allowedVars = ['z']) {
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

function parseLeftRightEquation(rawInput, defaultX) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) return null;

    const eqMatch = trimmed.match(/^([a-zA-Z](?:\s*\(\s*[a-zA-Z]\s*\))?)\s*=\s*(.+)$/);
    const lhs = eqMatch ? eqMatch[1].replace(/\s+/g, '').toLowerCase() : 'y';
    const rhs = eqMatch ? eqMatch[2].trim() : trimmed;

    // Case 1: x = ...
    if (lhs === 'x' || lhs === 'x(z)' || lhs === 'x(y)') {
        const usesY = lhs === 'x(y)' || (/\by\b/i.test(rhs) && !/\bz\b/i.test(rhs));
        if (usesY) {
            const jsExpr = normalizeMathBody(rhs, ['y']);
            return jsExpr ? { mode: 'profileY', jsExpr } : null;
        }

        const jsExpr = normalizeMathBody(rhs, ['z']);
        if (!jsExpr) return null;

        if (!/\bz\b/i.test(rhs)) {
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

    // Case 2: y = f(z), f(z) = ..., or bare expression in z
    if (lhs === 'y' || lhs === 'y(z)' || lhs === 'f(z)' || !eqMatch) {
        const jsExpr = normalizeMathBody(rhs, ['z']);
        if (jsExpr) {
            return { mode: 'heightCurve', jsExpr };
        }
    }

    const coreParsed = prepareWallExpression(trimmed, defaultX);
    if (coreParsed) {
        if (coreParsed.mode === 'plane') return coreParsed;
        const jsExpr = normalizeMathBody(coreParsed.jsExpr, ['z']);
        if (jsExpr) return { ...coreParsed, mode: 'heightCurve', jsExpr };
    }

    return null;
}

function buildExtrudedFloorCurveMesh(pointsXZ, signedWallHeight, thickness, wallMat) {
    const absHeight = Math.max(0.25, Math.abs(signedWallHeight));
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
        depth: absHeight,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 1
    });

    geo.rotateX(-Math.PI / 2);
    if (signedWallHeight < 0) {
        geo.translate(0, -absHeight, 0);
    }
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, wallMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}

export function clearLeftRightWall(which) {
    if (which === 'left' && archState.leftWallMesh) {
        disposeWallMesh(archState.leftWallMesh);
        archState.leftWallMesh = null;
    }
    if (which === 'right' && archState.rightWallMesh) {
        disposeWallMesh(archState.rightWallMesh);
        archState.rightWallMesh = null;
    }
}

export function buildLeftRightWallMesh(parsed, defaultX, wallMaterialType, isLeft) {
    const {
        spanLength,
        halfSpan,
        halfDepth,
        absLen,
        lenSign,
        breadthSign,
        verticalSign,
        absVerticalScale
    } = getEffectiveWallMetrics();

    const wallMat = createWallMaterial(wallMaterialType, isLeft);
    const thickness = WALL_GLASS_TYPES.has(normalizeWallMaterial(wallMaterialType)) ? 0.06 : 0.14;

    const absWallHeight = Math.max(0.4, DEFAULT_WALL_HEIGHT * absVerticalScale);
    const signedWallHeight = verticalSign * absWallHeight;
    const effectiveDefaultX = (isLeft ? -halfDepth : halfDepth) * breadthSign;

    // 1. Flat vertical plane (e.g. x = 3 or x = -3) — clamped to halfDepth like front/back
    if (parsed.mode === 'plane') {
        const rawCoord = (parsed.coordValue ?? parsed.xValue ?? effectiveDefaultX) * breadthSign;
        const clampedX = Math.min(halfDepth, Math.max(-halfDepth, rawCoord));
        const geo = new THREE.BoxGeometry(thickness, absWallHeight, spanLength);
        geo.translate(clampedX, signedWallHeight / 2, 0);
        const mesh = new THREE.Mesh(geo, wallMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    // 2. Floor-path curve in XZ plane (e.g. x = 0.25abs(z) - 3.5)
    if (parsed.mode === 'floorCurve') {
        // eslint-disable-next-line no-new-func
        const fn = new Function('z', `return (${parsed.jsExpr});`);
        const steps = 240;
        const pointsXZ = [];

        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const z3D = -halfSpan + t * spanLength;
            const zMath = (-absLen / 2 + t * absLen) * lenSign;

            let xMath = safeEvalY(fn, zMath);
            if (!Number.isFinite(xMath) || Number.isNaN(xMath)) {
                xMath = effectiveDefaultX;
            } else {
                xMath *= breadthSign;
            }
            const clampedX = Math.min(halfDepth, Math.max(-halfDepth, xMath));
            pointsXZ.push({ x: clampedX, z: z3D });
        }

        return buildExtrudedFloorCurveMesh(pointsXZ, signedWallHeight, thickness, wallMat);
    }

    // 3. Sloped/curved profile along Y (e.g. x = 0.2y + 2)
    if (parsed.mode === 'profileY') {
        // eslint-disable-next-line no-new-func
        const fn = new Function('y', `return (${parsed.jsExpr});`);
        const steps = 120;
        const leftPts = [];
        const rightPts = [];

        for (let i = 0; i <= steps; i++) {
            const t = i / steps;
            const y3D = t * signedWallHeight;
            let xMath = Number(fn(y3D));
            if (!Number.isFinite(xMath) || Number.isNaN(xMath)) {
                xMath = effectiveDefaultX;
            } else {
                xMath *= breadthSign;
            }
            const clampedX = Math.min(halfDepth, Math.max(-halfDepth, xMath));
            leftPts.push(new THREE.Vector2(clampedX - thickness / 2, y3D));
            rightPts.push(new THREE.Vector2(clampedX + thickness / 2, y3D));
        }

        const shape = new THREE.Shape();
        shape.moveTo(leftPts[0].x, leftPts[0].y);
        for (let i = 1; i < leftPts.length; i++) shape.lineTo(leftPts[i].x, leftPts[i].y);
        for (let i = rightPts.length - 1; i >= 0; i--) shape.lineTo(rightPts[i].x, rightPts[i].y);
        shape.closePath();

        const geo = new THREE.ExtrudeGeometry(shape, {
            depth: spanLength,
            bevelEnabled: false,
            steps: 1,
            curveSegments: 1
        });
        geo.translate(0, 0, -halfSpan);
        geo.computeVertexNormals();

        const mesh = new THREE.Mesh(geo, wallMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    // 4. Height Curve: y = f(z) extruded vertically
    // eslint-disable-next-line no-new-func
    const fn = new Function('z', `return (${parsed.jsExpr});`);
    const shape = new THREE.Shape();
    shape.moveTo(-halfSpan, 0);

    const steps = 240;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const z3D = -halfSpan + t * spanLength;
        const zMath = (-absLen / 2 + t * absLen) * lenSign;

        let evaluated = safeEvalY(fn, zMath);
        if (!Number.isFinite(evaluated) || Number.isNaN(evaluated)) {
            evaluated = DEFAULT_WALL_HEIGHT;
        }

        const clampedY = Math.min(20, Math.max(-20, evaluated));
        const signedY = clampedY * absVerticalScale * verticalSign;
        const yVal = Math.abs(signedY) < 0.25 ? (verticalSign * 0.25) : signedY;

        shape.lineTo(z3D, yVal);
    }

    shape.lineTo(halfSpan, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 24
    });

    geo.rotateY(Math.PI / 2);
    const wallX = (isLeft ? (-halfDepth + thickness / 2) : (halfDepth - thickness / 2)) * breadthSign;
    geo.translate(wallX, 0, 0);
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, wallMat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
}

function applyLeftRightWallInternal(which, expr, materialType, showErrors = true) {
    const map = {
        left: {
            isLeft: true,
            getDefault: () => {
                const { halfDepth, breadthSign } = getEffectiveWallMetrics();
                return -halfDepth * breadthSign;
            },
            setExpr: (v) => { archState.lastLeftWallExpr = v; },
            setMat: (m) => { archState.currentLeftWallMaterial = m; },
            getMat: () => archState.currentLeftWallMaterial,
            setMesh: (m) => { archState.leftWallMesh = m; },
            msg: 'Enter a valid equation in z (e.g. y = 4z + 5, x = 0.25abs(z) - 3.5, or x = -2).'
        },
        right: {
            isLeft: false,
            getDefault: () => {
                const { halfDepth, breadthSign } = getEffectiveWallMetrics();
                return halfDepth * breadthSign;
            },
            setExpr: (v) => { archState.lastRightWallExpr = v; },
            setMat: (m) => { archState.currentRightWallMaterial = m; },
            getMat: () => archState.currentRightWallMaterial,
            setMesh: (m) => { archState.rightWallMesh = m; },
            msg: 'Enter a valid equation in z (e.g. y = 4z + 5, x = 0.25abs(z) - 3.5, or x = 2).'
        }
    }[which];

    if (!map) return false;
    const { inputEl } = getLeftRightWallControls(which);
    const trimmed = String(expr || '').trim();

    if (!trimmed) {
        map.setExpr(null);
        clearLeftRightWall(which);
        return true;
    }

    const parsed = parseLeftRightEquation(trimmed, map.getDefault());
    if (!parsed) {
        if (showErrors) showEquationError(map.msg, inputEl);
        return false;
    }

    if (materialType) {
        map.setMat(normalizeWallMaterial(materialType, map.getMat()));
    }

    map.setExpr(trimmed);
    clearLeftRightWall(which);
    const mesh = buildLeftRightWallMesh(parsed, map.getDefault(), map.getMat(), map.isLeft);
    map.setMesh(mesh);
    scene.add(mesh);
    return true;
}

export function refreshLeftRightWalls() {
    if (archState.lastLeftWallExpr) {
        applyLeftRightWallInternal('left', archState.lastLeftWallExpr, archState.currentLeftWallMaterial, false);
    }

    if (archState.lastRightWallExpr) {
        applyLeftRightWallInternal('right', archState.lastRightWallExpr, archState.currentRightWallMaterial, false);
    }
}

window.setLeftWallMaterial = function (materialType) {
    archState.currentLeftWallMaterial = normalizeWallMaterial(materialType, archState.currentLeftWallMaterial);
    if (archState.lastLeftWallExpr) {
        return window.updateLeftWall(archState.lastLeftWallExpr, archState.currentLeftWallMaterial);
    }
    return true;
};

window.setRightWallMaterial = function (materialType) {
    archState.currentRightWallMaterial = normalizeWallMaterial(materialType, archState.currentRightWallMaterial);
    if (archState.lastRightWallExpr) {
        return window.updateRightWall(archState.lastRightWallExpr, archState.currentRightWallMaterial);
    }
    return true;
};

window.updateLeftWall = (expr, materialType) => applyLeftRightWallInternal('left', expr, materialType, true);
window.updateRightWall = (expr, materialType) => applyLeftRightWallInternal('right', expr, materialType, true);

registerArchitectureHooks({
    refreshLeftRightWalls,
    clearWall: (which) => {
        if (which === 'left' || which === 'right') clearLeftRightWall(which);
    }
});

function bindLeftRightWallControls() {
    const leftMatSelect = getLeftRightMaterialSelectEl('left');
    if (leftMatSelect) {
        leftMatSelect.addEventListener('change', (e) => {
            window.setLeftWallMaterial(e.target.value);
        });
    }

    const rightMatSelect = getLeftRightMaterialSelectEl('right');
    if (rightMatSelect) {
        rightMatSelect.addEventListener('change', (e) => {
            window.setRightWallMaterial(e.target.value);
        });
    }

    const wireLeftRightWall = (which, nextStep) => {
        const { inputEl: wallInput, btnEl: wallBtn } = getLeftRightWallControls(which);
        if (!wallInput) return;

        let debounceTimer = null;
        const getMat = () => {
            const sel = getLeftRightMaterialSelectEl(which);
            return sel && sel.value ? normalizeWallMaterial(sel.value) : null;
        };

        wallInput.addEventListener('input', () => {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                applyLeftRightWallInternal(which, wallInput.value, getMat(), false);
            }, 140);
        });

        wallInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                clearTimeout(debounceTimer);
                const ok = applyLeftRightWallInternal(which, wallInput.value, getMat(), true);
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
                const ok = applyLeftRightWallInternal(which, wallInput.value, getMat(), true);
                if (ok && nextStep) {
                    archState.highestUnlockedStep = Math.max(archState.highestUnlockedStep, nextStep);
                    goToBuildStep(nextStep);
                }
            });
        }
    };

    wireLeftRightWall('left', 5);
    wireLeftRightWall('right', 6);

    document.querySelectorAll('[data-left-wall-material]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            window.setLeftWallMaterial(btn.getAttribute('data-left-wall-material'));
        });
    });

    document.querySelectorAll('[data-right-wall-material]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            window.setRightWallMaterial(btn.getAttribute('data-right-wall-material'));
        });
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindLeftRightWallControls, { once: true });
} else {
    bindLeftRightWallControls();
}