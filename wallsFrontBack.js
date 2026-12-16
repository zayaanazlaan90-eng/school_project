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
    const { spanLength, depthWidth, halfSpan, maxHeight, lift, scaleY, baseLength } = archState.activeBaseMetrics;
    const wallMat = createWallMaterial(wallMaterialType, isFront);
    const thickness = WALL_GLASS_TYPES.has(normalizeWallMaterial(wallMaterialType)) ? 0.06 : 0.14;
    const halfDepth = Math.max(0.25, depthWidth / 2);

    if (parsed.mode === 'plane') {
        const clampedZ = Math.min(halfDepth, Math.max(-halfDepth, parsed.coordValue ?? parsed.zValue));
        const wallHeight = Math.max(0.15, maxHeight * archState.currentWallHeightFactor);
        const geo = new THREE.BoxGeometry(spanLength, wallHeight, thickness);
        geo.translate(0, wallHeight / 2, clampedZ);
        const mesh = new THREE.Mesh(geo, wallMat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        return mesh;
    }

    const fn = new Function('x', `return (${parsed.jsExpr});`);
    const shape = new THREE.Shape();
    shape.moveTo(-halfSpan, 0);

    const steps = 200;
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x3D = -halfSpan + t * spanLength;
        const xMath = -baseLength / 2 + t * baseLength;
        const evaluated = safeEvalY(fn, xMath);
        const yVal = Math.max(0.02, Math.max(0, evaluated + lift) * scaleY * archState.currentWallHeightFactor);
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
            msg: 'Enter a valid equation in x (e.g. y = 4x + 5) or plane (e.g. z = 2).'
        },
        back: {
            isFront: false,
            getDefault: () => -archState.activeBaseMetrics.depthWidth / 2,
            setExpr: (v) => { archState.lastBackWallExpr = v; },
            setMat: (m) => { archState.currentBackWallMaterial = m; },
            getMat: () => archState.currentBackWallMaterial,
            setMesh: (m) => { archState.backWallMesh = m; },
            msg: 'Enter a valid equation in x (e.g. y = 4x + 5) or plane (e.g. z = -2).'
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

    const parsed = prepareWallExpression(trimmed, map.getDefault());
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
    const defaultFrontZ = archState.activeBaseMetrics.depthWidth / 2;
    const defaultBackZ = -archState.activeBaseMetrics.depthWidth / 2;

    if (archState.lastFrontWallExpr) {
        const parsedFront = prepareWallExpression(archState.lastFrontWallExpr, defaultFrontZ);
        if (parsedFront) {
            clearFrontBackWall('front');
            archState.frontWallMesh = buildFrontBackWallMesh(
                parsedFront,
                defaultFrontZ,
                archState.currentFrontWallMaterial,
                true
            );
            scene.add(archState.frontWallMesh);
        }
    }

    if (archState.lastBackWallExpr) {
        const parsedBack = prepareWallExpression(archState.lastBackWallExpr, defaultBackZ);
        if (parsedBack) {
            clearFrontBackWall('back');
            archState.backWallMesh = buildFrontBackWallMesh(
                parsedBack,
                defaultBackZ,
                archState.currentBackWallMaterial,
                false
            );
            scene.add(archState.backWallMesh);
        }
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