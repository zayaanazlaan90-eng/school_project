import * as THREE from 'three';

const PYTHON_ROOF_API_URL = 'http://127.0.0.1:8000/api/evaluate-roof';

let sceneCoreMod = null;
try {
    sceneCoreMod = await import('./sceneCore.js');
} catch (err) {
    console.warn('sceneCore.js dynamic import fallback:', err);
}

let roofMesh = null;
let lastRoofExpr = null;
let lastRoofEvaluatedData = null;
let activeRoofFetchController = null;

let simultaneousRoofMode = 'sum'; // 'sum' or 'layered'
let roofComplexMode = 'real'; // 'real' | 'imag' | 'abs'
let currentRoofMaterial = 'wood';
let currentRoofThicknessFactor = 1.0;

// Track explicit roof slider mode so first 3 factors always work when Roof Only is selected
let roofSliderModeActive = false;

// Independent roof dimensions & elevation (completely decoupled from base equation/height)
let independentRoofElevation = 3.2;
let independentRoofSpan = 6.0;
let independentRoofDepth = 4.5;
let independentRoofBaseLength = 5.0;
let independentRoofScaleOverride = null;

function getSceneRef() {
    return (sceneCoreMod && sceneCoreMod.scene) || (window.archEngine && window.archEngine.scene) || null;
}

function getNormalizeMaterialRef() {
    if (sceneCoreMod && typeof sceneCoreMod.normalizeBaseMaterial === 'function') {
        return sceneCoreMod.normalizeBaseMaterial;
    }
    if (window.archEngine && typeof window.archEngine.normalizeBaseMaterial === 'function') {
        return window.archEngine.normalizeBaseMaterial;
    }
    return (mat, fallback = 'wood') => String(mat || fallback).toLowerCase();
}

function getMaterialParamsRef() {
    if (sceneCoreMod && typeof sceneCoreMod.getBaseMaterialParams === 'function') {
        return sceneCoreMod.getBaseMaterialParams;
    }
    if (window.archEngine && typeof window.archEngine.getBaseMaterialParams === 'function') {
        return window.archEngine.getBaseMaterialParams;
    }
    return (mat) => {
        const key = String(mat || '').toLowerCase();
        if (key.includes('glass')) return { color: 0x88ccee, roughness: 0.15, metalness: 0.1 };
        if (key.includes('steel') || key.includes('metal')) return { color: 0x9aa5b1, roughness: 0.35, metalness: 0.8 };
        if (key.includes('brick')) return { color: 0xa04030, roughness: 0.85, metalness: 0.05 };
        if (key.includes('concrete') || key.includes('stone')) return { color: 0xc8c5be, roughness: 0.85, metalness: 0.05 };
        return { color: 0x8b5a2b, roughness: 0.72, metalness: 0.05 };
    };
}

function getProceduralTextureRef() {
    if (sceneCoreMod && typeof sceneCoreMod.createProceduralTexture === 'function') {
        return sceneCoreMod.createProceduralTexture;
    }
    if (window.archEngine && typeof window.archEngine.createProceduralTexture === 'function') {
        return window.archEngine.createProceduralTexture;
    }
    return () => null;
}

function getIndependentRoofDims() {
    const spanLength = Math.min(Math.max(Math.abs(independentRoofSpan), 2.0), 24.0);
    const depthWidth = Math.min(Math.max(Math.abs(independentRoofDepth), 0.5), 24.0);
    const baseLength = Math.max(0.5, Math.abs(independentRoofBaseLength));
    return {
        spanLength,
        depthWidth,
        halfSpan: spanLength / 2,
        baseLength
    };
}

function buildRoofGeometryFromPoints(rawPoints, layout) {
    const { spanLength, depthWidth, halfSpan, scaleY, slabThickness } = layout;

    const topPts = rawPoints.map((p) => {
        const x3D = -halfSpan + p.t * spanLength;
        const clampedY = Math.max(0, Number.isFinite(p.yRaw) ? p.yRaw : 0);
        const yTop = clampedY * scaleY + slabThickness;
        return { x: x3D, y: yTop };
    });

    const shape = new THREE.Shape();
    shape.moveTo(topPts[0].x, topPts[0].y);

    for (let i = 1; i < topPts.length; i++) {
        shape.lineTo(topPts[i].x, topPts[i].y);
    }

    for (let i = topPts.length - 1; i >= 0; i--) {
        shape.lineTo(topPts[i].x, Math.max(0, topPts[i].y - slabThickness));
    }

    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: depthWidth,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 32
    });

    geo.translate(0, 0, -depthWidth / 2);
    geo.computeVertexNormals();
    return geo;
}

function disposeRoofObject() {
    const scene = getSceneRef();
    if (!roofMesh) return;
    if (scene) scene.remove(roofMesh);
    roofMesh.traverse((child) => {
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
    roofMesh = null;
}

function syncRoofSliderLabels(layout) {
    if (!isRoofSliderModeActive()) return;

    const breadthValEl =
        document.getElementById('breadth-value') ||
        document.getElementById('slider-breadth-val') ||
        document.querySelector('[data-slider-readout="breadth"]');
    const lengthValEl =
        document.getElementById('length-value') ||
        document.getElementById('slider-length-val') ||
        document.querySelector('[data-slider-readout="length"]');
    const scaleValEl =
        document.getElementById('height-scale-value') ||
        document.getElementById('slider-scale-val') ||
        document.querySelector('[data-slider-readout="scale"]');

    if (breadthValEl) breadthValEl.textContent = independentRoofDepth.toFixed(1);
    if (lengthValEl) lengthValEl.textContent = independentRoofBaseLength.toFixed(1);
    if (scaleValEl && layout) {
        const modeTag = independentRoofScaleOverride !== null ? '(roof/manual)' : '(roof/auto)';
        scaleValEl.textContent = `${layout.scaleY.toFixed(3)} ${modeTag}`;
    }
}

function renderEquationRoofFromData(evalData, materialType) {
    const scene = getSceneRef();
    if (!scene || !evalData || !evalData.rawPoints) {
        console.warn('Roof render skipped: Three.js scene or evaluated roof data missing.');
        return;
    }

    const normalizeMat = getNormalizeMaterialRef();
    const getParams = getMaterialParamsRef();
    const createTex = getProceduralTextureRef();

    const normalizedMat = normalizeMat(materialType, currentRoofMaterial);
    const params = getParams(normalizedMat);
    const layout = evalData.metrics;
    const layers = evalData.layers || [];

    disposeRoofObject();

    if (simultaneousRoofMode === 'layered' && layers.length > 1) {
        const group = new THREE.Group();
        group.name = 'EquationRoofGroup';
        const sliceDepth = Math.max(0.25, layout.depthWidth / layers.length);

        layers.forEach((layer, index) => {
            const geo = buildRoofGeometryFromPoints(layer.points, {
                ...layout,
                depthWidth: sliceDepth
            });
            const tex = createTex(normalizedMat, 0.35, 0.35);
            const mat = new THREE.MeshStandardMaterial({
                ...(tex ? { map: tex } : {}),
                color: params.color,
                roughness: params.roughness,
                metalness: params.metalness,
                side: THREE.DoubleSide
            });
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.z = -layout.depthWidth / 2 + sliceDepth / 2 + index * sliceDepth;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            group.add(mesh);
        });

        roofMesh = group;
        roofMesh.position.y = independentRoofElevation;
        scene.add(roofMesh);
    } else {
        const geo = buildRoofGeometryFromPoints(evalData.rawPoints, layout);
        const texture = createTex(normalizedMat, 0.35, 0.35);
        const mat = new THREE.MeshStandardMaterial({
            ...(texture ? { map: texture } : {}),
            color: params.color,
            roughness: params.roughness,
            metalness: params.metalness,
            side: THREE.DoubleSide
        });

        roofMesh = new THREE.Mesh(geo, mat);
        roofMesh.name = 'EquationRoofMesh';
        roofMesh.position.y = independentRoofElevation;
        roofMesh.castShadow = true;
        roofMesh.receiveShadow = true;
        scene.add(roofMesh);
    }

    syncRoofSliderLabels(layout);
}

function getRoofInputEl() {
    return (
        document.getElementById('roof-input') ||
        document.querySelector('#step-panel-6 input[type="text"], #step-panel-6 input:not([type="range"])')
    );
}

function getRoofSelectEl() {
    return (
        document.getElementById('roof-material-select') ||
        document.querySelector('#step-panel-6 select')
    );
}

function showRoofInputError(message) {
    const inputEl = getRoofInputEl();

    if (inputEl && typeof inputEl.setCustomValidity === 'function') {
        inputEl.setCustomValidity(message);

        if (typeof inputEl.reportValidity === 'function') {
            inputEl.reportValidity();
        }

        inputEl.addEventListener(
            'input',
            () => inputEl.setCustomValidity(''),
            { once: true }
        );
    }

    console.warn(message);
}


// Update roof elevation according to the number of additional floors
window.updateRoofForFloorCount = function (additionalFloorCount = 0) {
    const floorHeight = 3.0;
    const defaultRoofElevation = 3.2;

    const count = Math.max(0, Number(additionalFloorCount) || 0);

    independentRoofElevation =
        defaultRoofElevation + count * floorHeight;

    if (roofMesh) {
        roofMesh.position.y = independentRoofElevation;
    }

    return independentRoofElevation;
};


// Main roof equation update function
window.updateArchitectureRoof = async function (
    expr,
    materialType,
    options = {}
) {
    const { showErrors = true } = options;

    const trimmed = String(expr || '').trim();

    if (!trimmed) {
        lastRoofExpr = null;
        lastRoofEvaluatedData = null;
        disposeRoofObject();
        return true;
    }

    if (activeRoofFetchController) {
        activeRoofFetchController.abort();
    }

    activeRoofFetchController = new AbortController();

    const { spanLength, depthWidth, baseLength } =
        getIndependentRoofDims();

    try {
        const response = await fetch(PYTHON_ROOF_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            signal: activeRoofFetchController.signal,
            body: JSON.stringify({
                expr: trimmed,
                baseLength,
                spanLength,
                depthWidth,
                heightScaleOverride: independentRoofScaleOverride,
                thicknessFactor: currentRoofThicknessFactor,
                complexMode: roofComplexMode
            })
        });

        if (!response.ok) {
            throw new Error(
                `Server responded with status ${response.status}`
            );
        }

        const data = await response.json();

        if (data.error) {
            if (showErrors) {
                showRoofInputError(data.error);
            }

            return false;
        }

        const normalizeMat = getNormalizeMaterialRef();

        lastRoofExpr = trimmed;
        lastRoofEvaluatedData = data;

        if (materialType) {
            currentRoofMaterial = normalizeMat(
                materialType,
                currentRoofMaterial
            );
        }

        renderEquationRoofFromData(
            data,
            currentRoofMaterial
        );

        return true;

    } catch (err) {

        if (err.name === 'AbortError') {
            return false;
        }

        if (showErrors) {
            showRoofInputError(
                `Python math engine unreachable (${err.message}). Make sure server.py is running.`
            );
        }

        return false;
    }
};


// Create working roof
window.createWorkingRoof = function (expr, materialType) {
    return window.updateArchitectureRoof(
        expr,
        materialType,
        { showErrors: true }
    );
};


// Simultaneous roof mode
window.setSimultaneousRoofMode = function (mode) {
    if (mode !== 'sum' && mode !== 'layered') {
        return false;
    }

    simultaneousRoofMode = mode;

    if (lastRoofEvaluatedData) {
        renderEquationRoofFromData(
            lastRoofEvaluatedData,
            currentRoofMaterial
        );
    }

    return true;
};


window.setRoofComplexMode = function (mode) {
    if (mode !== 'real' && mode !== 'imag' && mode !== 'abs') return false;
    roofComplexMode = mode;
    if (lastRoofExpr) {
        window.updateArchitectureRoof(lastRoofExpr, currentRoofMaterial, { showErrors: true });
    }
    return true;
};

window.setRoofMaterial = function (materialType) {
    const normalizeMat = getNormalizeMaterialRef();
    currentRoofMaterial = normalizeMat(materialType, currentRoofMaterial);
    if (lastRoofEvaluatedData) {
        renderEquationRoofFromData(lastRoofEvaluatedData, currentRoofMaterial);
    }
    return true;
};

window.setRoofScaleFactor = function (factorVal) {
    const parsed = Number(factorVal);
    if (!Number.isFinite(parsed) || parsed <= 0) return false;
    currentRoofThicknessFactor = Math.min(Math.max(parsed, 0.25), 3.0);
    if (lastRoofExpr) {
        window.updateArchitectureRoof(lastRoofExpr, currentRoofMaterial, { showErrors: false });
    }
    return true;
};

window.setRoofDimensions = function ({ span, depth, baseLength, elevation, heightScale } = {}) {
    let needsRecompute = false;

    if (Number.isFinite(Number(span)) && Number(span) !== 0) {
        independentRoofSpan = Math.abs(Number(span));
        needsRecompute = true;
    }
    if (Number.isFinite(Number(depth)) && Number(depth) !== 0) {
        independentRoofDepth = Math.abs(Number(depth));
        needsRecompute = true;
    }
    if (Number.isFinite(Number(baseLength)) && Number(baseLength) !== 0) {
        independentRoofBaseLength = Math.max(0.5, Math.abs(Number(baseLength)));
        if (!Number.isFinite(Number(span))) {
            independentRoofSpan = Math.min(Math.max(independentRoofBaseLength * 1.2, 2.0), 24.0);
        }
        needsRecompute = true;
    }
    if (Number.isFinite(Number(elevation))) {
        independentRoofElevation = Number(elevation);
        if (roofMesh) {
            roofMesh.position.y = independentRoofElevation;
        }
    }
    if (heightScale === null) {
        independentRoofScaleOverride = null;
        needsRecompute = true;
    } else if (Number.isFinite(Number(heightScale)) && Number(heightScale) > 0) {
        independentRoofScaleOverride = Number(heightScale);
        needsRecompute = true;
    }

    if (needsRecompute && lastRoofExpr) {
        window.updateArchitectureRoof(lastRoofExpr, currentRoofMaterial, { showErrors: false });
    }
    return true;
};

// Keep roof independent from base changes: only re-render if a roof already exists
window.refreshAttachedRoof = function () {
    if (!lastRoofEvaluatedData) return;
    renderEquationRoofFromData(lastRoofEvaluatedData, currentRoofMaterial);
};

// Detect whether "Roof Only" is active in the Numeric Sliders panel
function isRoofSliderModeActive() {
    if (roofSliderModeActive) return true;

    const activeTab = document.querySelector(
        '[data-slider-target].is-active, [data-slider-mode].is-active, .slider-mode-btn.is-active, button[aria-pressed="true"]'
    );
    if (activeTab && /roof/i.test(activeTab.textContent || activeTab.dataset.sliderTarget || activeTab.dataset.sliderMode || '')) {
        roofSliderModeActive = true;
        return true;
    }
    const allButtons = Array.from(document.querySelectorAll('button'));
    const roofBtn = allButtons.find((b) => /^roof\s*only$/i.test((b.textContent || '').trim()));
    if (
        roofBtn &&
        (roofBtn.classList.contains('is-active') ||
            roofBtn.classList.contains('active') ||
            roofBtn.getAttribute('aria-pressed') === 'true' ||
            roofBtn.dataset.active === 'true')
    ) {
        roofSliderModeActive = true;
        return true;
    }
    return false;
}

function classifyNumericSlider(sliderEl) {
    const idAndName = `${sliderEl.id || ''} ${sliderEl.name || ''} ${sliderEl.dataset.sliderType || ''}`.toLowerCase();
    const wrapperText = (
        sliderEl.closest('label, .slider-row, .slider-group, .control-group, div')?.textContent || ''
    ).toLowerCase();

    if (/breadth|depth|z\s*depth/.test(idAndName) || /breadth\s*b|z\s*depth/.test(wrapperText)) {
        return 'breadth';
    }
    if (/length|span|x\s*span/.test(idAndName) || /base\s*length|x\s*span/.test(wrapperText)) {
        return 'length';
    }
    if (/scale|height\s*scale/.test(idAndName) || /height\s*scale/.test(wrapperText)) {
        return 'scale';
    }
    if (/wall/.test(idAndName) || /wall\s*height\s*factor/.test(wrapperText)) {
        return 'wall';
    }
    return null;
}

function applyNumericSliderToRoof(sliderEl) {
    const val = Number(sliderEl.value);
    if (!Number.isFinite(val)) return;

    const kind = classifyNumericSlider(sliderEl);

    if (kind === 'wall') {
        const baseMax =
            (sceneCoreMod && sceneCoreMod.archState?.activeBaseMetrics?.maxHeight) ||
            (window.archEngine && typeof window.archEngine.getMetrics === 'function' && window.archEngine.getMetrics().maxHeight) ||
            2.0;
        independentRoofElevation = Math.max(0.2, baseMax * val);
        if (roofMesh) {
            roofMesh.position.y = independentRoofElevation;
        }
        return;
    }

    if (!isRoofSliderModeActive()) return;

    if (kind === 'breadth') {
        window.setRoofDimensions({ depth: Math.abs(val) });
    } else if (kind === 'length') {
        window.setRoofDimensions({ baseLength: Math.max(0.5, Math.abs(val)) });
    } else if (kind === 'scale') {
        window.setRoofDimensions({ heightScale: Math.abs(val) });
    }
}

function syncSlidersToRoofValues() {
    const sliders = Array.from(document.querySelectorAll('input[type="range"]'));
    for (const s of sliders) {
        const kind = classifyNumericSlider(s);
        if (kind === 'breadth') {
            s.value = String(independentRoofDepth);
        } else if (kind === 'length') {
            s.value = String(independentRoofBaseLength);
        } else if (kind === 'scale' && independentRoofScaleOverride !== null) {
            s.value = String(independentRoofScaleOverride);
        }
    }
    syncRoofSliderLabels(lastRoofEvaluatedData ? lastRoofEvaluatedData.metrics : null);
}

function bindStep6RoofUI() {
    let debounceTimer = null;

    const handleSliderEvent = (target) => {
        if (!target || !target.matches || !target.matches('input[type="range"]')) return false;
        applyNumericSliderToRoof(target);
        return true;
    };

    document.addEventListener('input', (e) => {
        const target = e.target;

        if (handleSliderEvent(target)) return;

        const roofInput = getRoofInputEl();
        if (!roofInput || target !== roofInput) return;
        const roofSelect = getRoofSelectEl();
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
            window.updateArchitectureRoof(
                roofInput.value,
                roofSelect?.value || currentRoofMaterial,
                { showErrors: false }
            );
        }, 140);
    }, true);

    document.addEventListener('change', (e) => {
        const target = e.target;
        if (handleSliderEvent(target)) return;

        const roofSelect = getRoofSelectEl();
        if (roofSelect && target === roofSelect) {
            window.setRoofMaterial(target.value);
        }
    }, true);

    document.addEventListener('keydown', (e) => {
        const roofInput = getRoofInputEl();
        if (!roofInput || e.target !== roofInput) return;
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            clearTimeout(debounceTimer);
            const roofSelect = getRoofSelectEl();
            window.updateArchitectureRoof(
                roofInput.value,
                roofSelect?.value || currentRoofMaterial,
                { showErrors: true }
            );
        }
    });

    document.addEventListener('click', (e) => {
        const btn = e.target.closest('button');
        if (!btn) return;

        const label = (btn.textContent || '').trim();

        if (btn.id === 'build-roof-btn' || /build\s*roof/i.test(label)) {
            e.preventDefault();
            clearTimeout(debounceTimer);
            const roofInput = getRoofInputEl();
            const roofSelect = getRoofSelectEl();
            if (roofInput) {
                window.updateArchitectureRoof(
                    roofInput.value,
                    roofSelect?.value || currentRoofMaterial,
                    { showErrors: true }
                );
            }
            return;
        }

        if (btn.classList.contains('btn-step-back') && btn.closest('#step-panel-6')) {
            e.preventDefault();
            if (typeof window.goToBuildStep === 'function') {
                window.goToBuildStep(5);
            }
            return;
        }

        if (/^roof\s*only$/i.test(label) || btn.dataset.sliderTarget === 'roof' || btn.dataset.sliderMode === 'roof') {
            roofSliderModeActive = true;
            setTimeout(syncSlidersToRoofValues, 0);
            return;
        }

        if (/^base\s*only$/i.test(label) || btn.dataset.sliderTarget === 'base' || btn.dataset.sliderMode === 'base') {
            roofSliderModeActive = false;
            return;
        }

        if (/^auto\s*scale$/i.test(label) && isRoofSliderModeActive()) {
            window.setRoofDimensions({ heightScale: null });
        }
    }, true);
}

/*  bindStep6RoofUI();  */


// ============================================
// INDEPENDENT ROOFS FOR ADDITIONAL FLOORS
// ============================================

const additionalFloorRoofs = new Map();

async function updateAdditionalFloorRoof(
    floorId,
    expr,
    materialType,
    elevation
) {
    const id = String(floorId);
    const trimmed = String(expr || '').trim();

    let state = additionalFloorRoofs.get(id);

    if (!state) {
        state = {
            mesh: null,
            controller: null,
            expression: '',
            material: 'wood',
            evaluatedData: null,
            elevation: Number(elevation) || 0
        };

        additionalFloorRoofs.set(id, state);
    }

    if (state.controller) {
        state.controller.abort();
        state.controller = null;
    }

    state.elevation = Number(elevation) || 0;

    if (!trimmed) {
        disposeAdditionalFloorRoof(id);
        return true;
    }

    const controller = new AbortController();
    state.controller = controller;

    const normalizeMat = getNormalizeMaterialRef();

    const material = normalizeMat(
        materialType,
        state.material
    );

    const { spanLength, depthWidth, baseLength } =
        getIndependentRoofDims();

    try {
        const response = await fetch(PYTHON_ROOF_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            signal: controller.signal,
            body: JSON.stringify({
                expr: trimmed,
                baseLength,
                spanLength,
                depthWidth,
                heightScaleOverride: independentRoofScaleOverride,
                thicknessFactor: currentRoofThicknessFactor,
                complexMode: roofComplexMode
            })
        });

        if (!response.ok) {
            throw new Error(
                `Server responded with status ${response.status}`
            );
        }

        const data = await response.json();

        if (controller.signal.aborted) return false;

        if (data.error) {
            console.warn(
                `Floor ${Number(id) + 1} roof error:`,
                data.error
            );
            return false;
        }

        const scene = getSceneRef();

        if (!scene || !data.rawPoints) {
            console.warn('Additional roof could not be rendered.');
            return false;
        }

        // Remove only this floor's previous roof.
        disposeAdditionalFloorRoof(id);

        // Recreate the state after disposal.
        state = {
            mesh: null,
            controller: null,
            expression: trimmed,
            material,
            evaluatedData: data,
            elevation: Number(elevation) || 0
        };

        additionalFloorRoofs.set(id, state);

        const params = getMaterialParamsRef()(material);
        const createTex = getProceduralTextureRef();
        const layout = data.metrics;
        const layers = data.layers || [];

        let roofObject;

        if (simultaneousRoofMode === 'layered' && layers.length > 1) {
            const group = new THREE.Group();
            group.name = `AdditionalFloorRoof-${id}`;

            const sliceDepth = Math.max(
                0.25,
                layout.depthWidth / layers.length
            );

            layers.forEach((layer, index) => {
                const geometry = buildRoofGeometryFromPoints(
                    layer.points,
                    {
                        ...layout,
                        depthWidth: sliceDepth
                    }
                );

                const texture = createTex(
                    material,
                    0.35,
                    0.35
                );

                const mat = new THREE.MeshStandardMaterial({
                    ...(texture ? { map: texture } : {}),
                    color: params.color,
                    roughness: params.roughness,
                    metalness: params.metalness,
                    side: THREE.DoubleSide
                });

                const mesh = new THREE.Mesh(geometry, mat);

                mesh.position.z =
                    -layout.depthWidth / 2 +
                    sliceDepth / 2 +
                    index * sliceDepth;

                mesh.castShadow = true;
                mesh.receiveShadow = true;

                group.add(mesh);
            });

            roofObject = group;
        } else {
            const geometry = buildRoofGeometryFromPoints(
                data.rawPoints,
                layout
            );

            const texture = createTex(
                material,
                0.35,
                0.35
            );

            const mat = new THREE.MeshStandardMaterial({
                ...(texture ? { map: texture } : {}),
                color: params.color,
                roughness: params.roughness,
                metalness: params.metalness,
                side: THREE.DoubleSide
            });

            roofObject = new THREE.Mesh(geometry, mat);

            roofObject.castShadow = true;
            roofObject.receiveShadow = true;
        }

        roofObject.position.y = state.elevation;

        roofObject.name = `AdditionalFloorRoof-${id}`;

        scene.add(roofObject);

        state.mesh = roofObject;
        state.controller = null;

        return true;

    } catch (error) {
        if (error.name === 'AbortError') {
            return false;
        }

        console.error(
            `Could not build roof for floor ${Number(id) + 1}:`,
            error
        );

        return false;
    }
}


// Remove one additional floor's roof.
function disposeAdditionalFloorRoof(floorId) {
    const id = String(floorId);
    const state = additionalFloorRoofs.get(id);

    if (!state) return;

    if (state.controller) {
        state.controller.abort();
    }

    if (state.mesh) {
        const scene = getSceneRef();

        if (scene) {
            scene.remove(state.mesh);
        }

        state.mesh.traverse(child => {
            if (!child.isMesh) return;

            child.geometry?.dispose();

            if (Array.isArray(child.material)) {
                child.material.forEach(material => {
                    material.map?.dispose();
                    material.dispose();
                });
            } else if (child.material) {
                child.material.map?.dispose();
                child.material.dispose();
            }
        });
    }

    additionalFloorRoofs.delete(id);
}


// Public functions used by floor.js.
window.updateAdditionalFloorRoof = updateAdditionalFloorRoof;

window.setAdditionalFloorRoofElevation = function (
    floorId,
    elevation
) {
    const state = additionalFloorRoofs.get(String(floorId));

    if (!state) return false;

    state.elevation = Number(elevation) || 0;

    if (state.mesh) {
        state.mesh.position.y = state.elevation;
    }

    return true;
};

window.removeAdditionalFloorRoof = disposeAdditionalFloorRoof;

bindStep6RoofUI();
