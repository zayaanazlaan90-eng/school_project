import * as THREE from 'three';
import {
    scene,
    BASE_PRESETS,
    archState,
    registerArchitectureHooks,
    goToBuildStep,
    normalizeBaseMaterial,
    getBaseMaterialParams,
    showEquationError,
    createProceduralTexture,
    disposePlaceholderCube,
    refreshAttachedWalls,
    syncSliderReadouts,
    mountSimultaneousSliders,
    bindSharedFormAndNavControls
} from './sceneCore.js';

const PYTHON_MATH_API_URL = 'http://127.0.0.1:8000/api/evaluate-base';

// Simultaneous equation mode: 'sum' or 'layered' (separate base meshes)
let simultaneousMode = 'sum';
// Complex evaluation mode: 'real' | 'imag' | 'abs'
let complexMode = 'real';
// Cache last Python evaluation payload so material/mode toggles re-render without extra network calls
let lastEvaluatedData = null;
let activeFetchController = null;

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

export function getBaseMaterialSelected() {
    const selectEl = getBaseMaterialSelectEl();
    if (selectEl && selectEl.value) {
        return normalizeBaseMaterial(selectEl.value, archState.currentMaterialType);
    }
    return archState.currentMaterialType;
}
window.getBaseMaterialSelected = getBaseMaterialSelected;

function buildEvalTopYFromPoints(rawPoints, metrics) {
    const { spanLength, halfSpan, scaleY } = metrics;
    return (x3D) => {
        if (!rawPoints || !rawPoints.length) return 0;
        const clampedT = Math.min(1, Math.max(0, (x3D + halfSpan) / spanLength));
        const exactIdx = clampedT * (rawPoints.length - 1);
        const lo = Math.floor(exactIdx);
        const hi = Math.min(rawPoints.length - 1, lo + 1);
        const alpha = exactIdx - lo;

        const y0 = Math.max(0, Number.isFinite(rawPoints[lo].yRaw) ? rawPoints[lo].yRaw : 0);
        const y1 = Math.max(0, Number.isFinite(rawPoints[hi].yRaw) ? rawPoints[hi].yRaw : 0);
        return (y0 + alpha * (y1 - y0)) * scaleY;
    };
}

function buildGeometryFromPoints(rawPoints, layout) {
    const { spanLength, depthWidth, halfSpan, scaleY } = layout;
    const profileShape = new THREE.Shape();
    profileShape.moveTo(-halfSpan, 0);

    for (let i = 0; i < rawPoints.length; i++) {
        const x3D = -halfSpan + rawPoints[i].t * spanLength;
        const clampedY = Math.max(0, Number.isFinite(rawPoints[i].yRaw) ? rawPoints[i].yRaw : 0);
        const y3D = clampedY * scaleY;
        profileShape.lineTo(x3D, y3D);
    }

    profileShape.lineTo(halfSpan, 0);
    profileShape.closePath();

    const geo = new THREE.ExtrudeGeometry(profileShape, {
        depth: depthWidth,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 32
    });

    geo.translate(0, 0, -depthWidth / 2);
    geo.computeVertexNormals();
    return geo;
}

export function buildSculptedBaseGeometryFromData(evalData, breadthB = archState.currentB) {
    const signedBreadth = Number(breadthB);
    const depthWidth = Math.min(
        Math.max(Math.abs(Number.isFinite(signedBreadth) && signedBreadth !== 0 ? signedBreadth : 4.5), 0.5),
        24.0
    );

    const metrics = {
        ...evalData.metrics,
        depthWidth
    };
    metrics.evalTopY = buildEvalTopYFromPoints(evalData.rawPoints, metrics);
    archState.activeBaseMetrics = metrics;

    return buildGeometryFromPoints(evalData.rawPoints, metrics);
}

function disposeBaseObject(obj) {
    if (!obj) return;
    scene.remove(obj);
    obj.traverse((child) => {
        if (child.isMesh) {
            child.geometry?.dispose();
            if (Array.isArray(child.material)) {
                child.material.forEach((m) => {
                    m.map?.dispose();
                    m.dispose();
                });
            } else if (child.material) {
                child.material.map?.dispose();
                child.material.dispose();
            }
        }
    });
}

export function renderEquationBaseFromData(evalData, materialType, breadthB = archState.currentB) {
    if (!evalData || !evalData.rawPoints) return;

    disposeBaseObject(archState.baseMesh);
    archState.baseMesh = null;
    disposePlaceholderCube();

    const normalizedMat = normalizeBaseMaterial(materialType);
    const params = getBaseMaterialParams(normalizedMat);

    const signedBreadth = Number(breadthB);
    const depthWidth = Math.min(
        Math.max(Math.abs(Number.isFinite(signedBreadth) && signedBreadth !== 0 ? signedBreadth : 4.5), 0.5),
        24.0
    );

    const metrics = {
        ...evalData.metrics,
        depthWidth
    };
    metrics.evalTopY = buildEvalTopYFromPoints(evalData.rawPoints, metrics);
    archState.activeBaseMetrics = metrics;

    const layers = evalData.layers || [];

    if (simultaneousMode === 'layered' && layers.length > 1) {
        const group = new THREE.Group();
        const sliceDepth = Math.max(0.25, depthWidth / layers.length);

        layers.forEach((layer, index) => {
            const geo = buildGeometryFromPoints(layer.points, {
                ...metrics,
                depthWidth: sliceDepth
            });
            const tex = createProceduralTexture(normalizedMat, 0.35, 0.35);
            const mat = new THREE.MeshStandardMaterial({
                map: tex,
                color: params.color,
                roughness: params.roughness,
                metalness: params.metalness
            });
            const mesh = new THREE.Mesh(geo, mat);
            const zOffset = -depthWidth / 2 + sliceDepth / 2 + index * sliceDepth;
            mesh.position.z = zOffset;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            group.add(mesh);
        });

        archState.baseMesh = group;
        scene.add(group);
    } else {
        const sculptedGeometry = buildGeometryFromPoints(evalData.rawPoints, metrics);
        const texture = createProceduralTexture(normalizedMat, 0.35, 0.35);
        const baseMaterial = new THREE.MeshStandardMaterial({
            map: texture,
            color: params.color,
            roughness: params.roughness,
            metalness: params.metalness
        });

        archState.baseMesh = new THREE.Mesh(sculptedGeometry, baseMaterial);
        archState.baseMesh.castShadow = true;
        archState.baseMesh.receiveShadow = true;
        scene.add(archState.baseMesh);
    }

    refreshAttachedWalls(false);
    syncSliderReadouts();
}

// Compatibility hook if sceneCore.js calls renderBase when sliders (like baseLength or breadthB) change
export function renderEquationBase(_unusedFn, materialType, breadthB = archState.currentB) {
    if (archState.lastEquation) {
        window.updateArchitectureBase(archState.lastEquation, materialType, {
            showErrors: false,
            advanceStep: false
        });
    } else if (lastEvaluatedData) {
        renderEquationBaseFromData(lastEvaluatedData, materialType, breadthB);
    }
}

window.setSimultaneousBaseMode = function (mode) {
    if (mode !== 'sum' && mode !== 'layered') return false;
    simultaneousMode = mode;
    if (lastEvaluatedData) {
        renderEquationBaseFromData(lastEvaluatedData, archState.currentMaterialType, archState.currentB);
    }
    return true;
};

window.setComplexBaseMode = function (mode) {
    if (mode !== 'real' && mode !== 'imag' && mode !== 'abs') return false;
    complexMode = mode;
    if (archState.lastEquation) {
        window.updateArchitectureBase(archState.lastEquation, archState.currentMaterialType, {
            showErrors: true,
            advanceStep: false
        });
    }
    return true;
};

window.setBaseMaterial = function (materialType) {
    const nextMaterial = normalizeBaseMaterial(materialType, archState.currentMaterialType);
    archState.currentMaterialType = nextMaterial;
    if (lastEvaluatedData) {
        renderEquationBaseFromData(lastEvaluatedData, nextMaterial, archState.currentB);
    }
    return true;
};

window.updateArchitectureBase = async function (expr, materialType, options = {}) {
    const { showErrors = true, advanceStep = false } = options;
    const matSelect = getBaseMaterialSelectEl();
    const selectedMatFromUi = matSelect && matSelect.value ? matSelect.value : null;
    const nextMaterial = materialType
        ? normalizeBaseMaterial(materialType, archState.currentMaterialType)
        : normalizeBaseMaterial(selectedMatFromUi || archState.currentMaterialType, archState.currentMaterialType);

    if (activeFetchController) {
        activeFetchController.abort();
    }
    activeFetchController = new AbortController();

    try {
        const response = await fetch(PYTHON_MATH_API_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: activeFetchController.signal,
            body: JSON.stringify({
                expr: String(expr || ''),
                baseLength: Number(archState.currentBaseLength) || 5.0,
                breadthB: Number(archState.currentB) || 4.5,
                heightScaleOverride: archState.currentHeightScaleOverride,
                complexMode
            })
        });

        if (!response.ok) {
            throw new Error(`Server responded with status ${response.status}`);
        }

        const data = await response.json();
        if (data.error) {
            if (showErrors) {
                showEquationError(data.error);
            }
            return false;
        }

        archState.currentMaterialType = nextMaterial;
        if (matSelect && matSelect.value !== nextMaterial) {
            const optionMatch = Array.from(matSelect.options).find(
                (opt) => opt.value.toLowerCase() === nextMaterial
            );
            if (optionMatch) matSelect.value = optionMatch.value;
        }

        lastEvaluatedData = data;
        archState.lastEquation = expr;
        renderEquationBaseFromData(data, nextMaterial, archState.currentB);

        if (advanceStep) {
            archState.highestUnlockedStep = Math.max(archState.highestUnlockedStep, 2);
            goToBuildStep(2);
        }
        return true;
    } catch (err) {
        if (err.name === 'AbortError') return false;
        if (showErrors) {
            showEquationError(`Python math engine unreachable (${err.message}). Make sure server.py is running.`);
        }
        return false;
    }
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
        if (typeof inputEl.setCustomValidity === 'function') {
            inputEl.setCustomValidity('');
        }
    }

    return window.updateArchitectureBase(expr, materialType, { showErrors: true, advanceStep: false });
};

registerArchitectureHooks({
    renderBase: renderEquationBase
});

function bindBaseControls() {
    const inputEl = document.getElementById('equation-input');
    const plotBtn =
        document.getElementById('plot-equation-btn') ||
        document.getElementById('plot-btn') ||
        Array.from(document.querySelectorAll('button')).find((btn) =>
            /plot\s*base/i.test(btn.textContent || '')
        ) ||
        document.querySelector('button:not([data-base-preset]):not([data-base-material]):not([data-front-wall-material]):not([data-back-wall-material])');

    let eqDebounce = null;
    if (inputEl) {
        inputEl.addEventListener('input', () => {
            clearTimeout(eqDebounce);
            eqDebounce = setTimeout(() => {
                window.updateArchitectureBase(inputEl.value, getBaseMaterialSelected(), {
                    showErrors: false,
                    advanceStep: false
                });
            }, 140);
        });

        inputEl.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                clearTimeout(eqDebounce);
                window.updateArchitectureBase(inputEl.value, getBaseMaterialSelected(), {
                    showErrors: true,
                    advanceStep: true
                });
            }
        });
    }

    if (plotBtn && inputEl) {
        plotBtn.addEventListener('click', (e) => {
            e.preventDefault();
            clearTimeout(eqDebounce);
            window.updateArchitectureBase(inputEl.value, getBaseMaterialSelected(), {
                showErrors: true,
                advanceStep: true
            });
        });
    }

    const baseMatSelect = getBaseMaterialSelectEl();
    if (baseMatSelect) {
        baseMatSelect.addEventListener('change', (e) => {
            window.setBaseMaterial(e.target.value);
        });
    }

    document.querySelectorAll('[data-base-preset]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const preset = btn.getAttribute('data-base-preset');
            window.applyBasePreset(preset, getBaseMaterialSelected());
        });
    });

    document.querySelectorAll('[data-base-material]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const mat = btn.getAttribute('data-base-material');
            window.setBaseMaterial(mat);
        });
    });

    // Optional UI buttons for switching complex mode ('real', 'imag', 'abs')
    document.querySelectorAll('[data-complex-mode]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const mode = btn.getAttribute('data-complex-mode');
            window.setComplexBaseMode(mode);
        });
    });
}

function initBaseModule() {
    bindSharedFormAndNavControls();
    bindBaseControls();
    mountSimultaneousSliders();
    goToBuildStep(1);

    const eqInput = document.getElementById('equation-input');
    const initialExpr = (eqInput && eqInput.value && eqInput.value.trim()) || BASE_PRESETS.parabola;
    if (eqInput && !eqInput.value.trim()) {
        eqInput.value = initialExpr;
    }
    window.updateArchitectureBase(initialExpr, getBaseMaterialSelected(), {
        showErrors: false,
        advanceStep: false
    });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initBaseModule, { once: true });
} else {
    initBaseModule();
}