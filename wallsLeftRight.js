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
    const { depthWidth, halfSpan, maxHeight, lift, scaleY, baseLength } = archState.activeBaseMetrics;
    const wallMat = createWallMaterial(wallMaterialType, isLeft);
    const thickness = WALL_GLASS_TYPES.has(normalizeWallMaterial(wallMaterialType)) ? 0.06 : 0.14;
    const halfDepth = Math.max(0.25, depthWidth / 2);

    if (parsed.mode === 'plane') {
        const clampedX = Math.min(halfSpan, Math.max(-halfSpan, parsed.coordValue ?? parsed.zValue));
        const wallHeight = Math.max(0.15, maxHeight * archState.currentWallHeightFactor);
        const geo = new THREE.BoxGeometry(thickness, wallHeight, depthWidth);
        geo.translate(clampedX, wallHeight / 2, 0);
        const mesh = new THREE.Mesh(geo, wallMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    const fn = new Function('x', `return (${parsed.jsExpr});`);
    const shape = new THREE.Shape();
    shape.moveTo(-halfDepth, 0);

    const steps = 200;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const z3D = -halfDepth + t * depthWidth;
        const xMath = -baseLength / 2 + t * baseLength;
        const evaluated = safeEvalY(fn, xMath);
        const yVal = Math.max(0.02, Math.max(0, evaluated + lift) * scaleY * archState.currentWallHeightFactor);
        shape.lineTo(z3D, yVal);
    }

    shape.lineTo(halfDepth, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: thickness,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 24
    });
    geo.rotateY(Math.PI / 2);
    const wallX = isLeft ? (-halfSpan + thickness / 2) : (halfSpan - thickness / 2);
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
            getDefault: () => -archState.activeBaseMetrics.halfSpan,
            setExpr: (v) => { archState.lastLeftWallExpr = v; },
            setMat: (m) => { archState.currentLeftWallMaterial = m; },
            getMat: () => archState.currentLeftWallMaterial,
            setMesh: (m) => { archState.leftWallMesh = m; },
            msg: 'Enter a valid equation in x (e.g. y = 4x + 5) or plane (e.g. x = -3).'
        },
        right: {
            isLeft: false,
            getDefault: () => archState.activeBaseMetrics.halfSpan,
            setExpr: (v) => { archState.lastRightWallExpr = v; },
            setMat: (m) => { archState.currentRightWallMaterial = m; },
            getMat: () => archState.currentRightWallMaterial,
            setMesh: (m) => { archState.rightWallMesh = m; },
            msg: 'Enter a valid equation in x (e.g. y = 4x + 5) or plane (e.g. x = 3).'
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

    const parsed = prepareWallExpression(trimmed, map.getDefault());
    if (!parsed) {
        if (showErrors) showEquationError(map.msg, inputEl);
        return false;
    }

    if (materialType) {
        map.setMat(normalizeWallMaterial(materialType, map.getMat()));
    }

    map.setExpr(trimmed);
    clearLeftRightWall(which);
    if (archState.baseMesh) {
        const mesh = buildLeftRightWallMesh(parsed, map.getDefault(), map.getMat(), map.isLeft);
        map.setMesh(mesh);
        scene.add(mesh);
    }
    return true;
}

export function refreshLeftRightWalls() {
    if (!archState.baseMesh) return;
    const defaultLeftX = -archState.activeBaseMetrics.halfSpan;
    const defaultRightX = archState.activeBaseMetrics.halfSpan;

    if (archState.lastLeftWallExpr) {
        const parsedLeft = prepareWallExpression(archState.lastLeftWallExpr, defaultLeftX);
        if (parsedLeft) {
            clearLeftRightWall('left');
            archState.leftWallMesh = buildLeftRightWallMesh(
                parsedLeft,
                defaultLeftX,
                archState.currentLeftWallMaterial,
                true
            );
            scene.add(archState.leftWallMesh);
        }
    }

    if (archState.lastRightWallExpr) {
        const parsedRight = prepareWallExpression(archState.lastRightWallExpr, defaultRightX);
        if (parsedRight) {
            clearLeftRightWall('right');
            archState.rightWallMesh = buildLeftRightWallMesh(
                parsedRight,
                defaultRightX,
                archState.currentRightWallMaterial,
                false
            );
            scene.add(archState.rightWallMesh);
        }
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
    wireLeftRightWall('right', null);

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