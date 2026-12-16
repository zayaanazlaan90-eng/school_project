import * as THREE from 'three';

let roofMesh = null;
let lastRoofExpr = null;
let lastRoofCompiledFn = null;
let currentRoofMaterial = 'wood';
let currentRoofThicknessFactor = 1.0;

const DEFAULT_SLIDER_ROOF_EXPR = 'y = 2x + 3';

function getRoofMetricsSafe(engine) {
    if (typeof engine.getRoofMetrics === 'function') {
        return engine.getRoofMetrics();
    }
    const m = engine.getMetrics();
    return {
        spanLength: m.spanLength || 6,
        depthWidth: m.depthWidth || 4.5,
        halfSpan: m.halfSpan || 3,
        baseLength: m.baseLength || 5,
        scaleY: m.scaleY || 0.08,
        wallFactor: typeof engine.getWallHeightFactor === 'function' ? engine.getWallHeightFactor() : 1.0,
        maxHeight: m.maxHeight || 0.02
    };
}

function getRoofTopBaseY(engine, dims) {
    const wallFactor =
        dims.wallFactor ??
        (typeof engine.getWallHeightFactor === 'function' ? engine.getWallHeightFactor() : 1.0);
    return Math.max(0.02, (dims.maxHeight || 0.02) * wallFactor);
}

function sampleRoofEquationPoints(fn, engine, segments = 240, baseLength = 5) {
    const points = [];
    const spanX = Math.max(0.5, Math.abs(Number(baseLength)) || 5);
    const halfSpanX = spanX / 2;
    for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const xMath = -halfSpanX + t * spanX;
        const yRaw = engine.safeEvalY(fn, xMath);
        points.push({ t, xMath, yRaw });
    }
    return points;
}

function buildSculptedRoofGeometry(fn, engine, dims) {
    const { spanLength, depthWidth, halfSpan, baseLength, heightScale } = dims;

    const rawPoints = sampleRoofEquationPoints(fn, engine, 240, baseLength);
    const minRawY = rawPoints.length ? Math.min(...rawPoints.map((p) => p.yRaw)) : 0;
    const maxRawY = rawPoints.length ? Math.max(...rawPoints.map((p) => p.yRaw)) : 0;
    const spanY = maxRawY - minRawY;

    const normalized = rawPoints.map((p) => {
        if (spanY < 1e-6) return 0.5;
        return (p.yRaw - minRawY) / spanY;
    });

    const riseAmount =
        Math.min(Math.max(spanLength * 0.25 * (heightScale / 0.08), 0.35), 4.5) *
        currentRoofThicknessFactor;
    const slabThickness = Math.max(0.12, Math.min(0.28, depthWidth * 0.035));
    const baseLift = 0.15;

    const topPts = rawPoints.map((p, idx) => {
        const x3D = -halfSpan + p.t * spanLength;
        const yTop = baseLift + normalized[idx] * riseAmount + slabThickness;
        return { x: x3D, y: yTop };
    });

    const shape = new THREE.Shape();
    shape.moveTo(topPts[0].x, topPts[0].y);

    for (let i = 1; i < topPts.length; i++) {
        shape.lineTo(topPts[i].x, topPts[i].y);
    }

    for (let i = topPts.length - 1; i >= 0; i--) {
        shape.lineTo(topPts[i].x, Math.max(0.02, topPts[i].y - slabThickness));
    }

    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
        depth: depthWidth,
        bevelEnabled: false,
        steps: 1,
        curveSegments: 24
    });

    geo.translate(0, 0, -depthWidth / 2);
    geo.computeVertexNormals();
    return geo;
}

function disposeRoofMesh(scene) {
    if (!roofMesh) return;
    if (scene) scene.remove(roofMesh);
    roofMesh.geometry?.dispose();
    roofMesh.material?.map?.dispose();
    roofMesh.material?.dispose();
    roofMesh = null;
}

function renderEquationRoof(fn, materialType) {
    const engine = window.archEngine;
    if (!engine || !engine.scene || !fn) return;

    const normalizedMat = engine.normalizeBaseMaterial(materialType, currentRoofMaterial);
    const roofMetrics = getRoofMetricsSafe(engine);
    const dims = {
        spanLength: roofMetrics.spanLength,
        depthWidth: roofMetrics.depthWidth,
        halfSpan: roofMetrics.halfSpan,
        baseLength: roofMetrics.baseLength,
        heightScale: roofMetrics.scaleY,
        wallFactor: roofMetrics.wallFactor,
        maxHeight: roofMetrics.maxHeight
    };

    const geo = buildSculptedRoofGeometry(fn, engine, dims);
    const texture = engine.createProceduralTexture(normalizedMat, 0.35, 0.35);
    const params = engine.getBaseMaterialParams(normalizedMat);

    const mat = new THREE.MeshStandardMaterial({
        map: texture,
        color: params.color,
        roughness: params.roughness,
        metalness: params.metalness,
        side: THREE.DoubleSide
    });

    disposeRoofMesh(engine.scene);

    roofMesh = new THREE.Mesh(geo, mat);
    roofMesh.name = 'EquationRoofMesh';
    roofMesh.position.y = getRoofTopBaseY(engine, dims);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;

    engine.scene.add(roofMesh);
}

function showRoofInputError(message) {
    const inputEl = document.getElementById('roof-input');
    if (inputEl && typeof inputEl.setCustomValidity === 'function') {
        inputEl.setCustomValidity(message);
        if (typeof inputEl.reportValidity === 'function') {
            inputEl.reportValidity();
        }
        inputEl.addEventListener('input', () => inputEl.setCustomValidity(''), { once: true });
    }
    console.warn(message);
}

window.updateArchitectureRoof = function (expr, materialType, options = {}) {
    const { showErrors = true } = options;
    const engine = window.archEngine;
    if (!engine) return false;

    const trimmed = String(expr || '').trim();
    if (!trimmed) {
        lastRoofExpr = null;
        lastRoofCompiledFn = null;
        disposeRoofMesh(engine.scene);
        return true;
    }

    const jsExpr = engine.prepareMathExpression(trimmed);
    if (!jsExpr) {
        if (showErrors) {
            showRoofInputError('Enter a valid equation in x (e.g. y = x, y = 2x + 3, or y = -x^2 + 25).');
        }
        return false;
    }

    let fn;
    try {
        fn = new Function('x', `return (${jsExpr});`);
    } catch (err) {
        if (showErrors) showRoofInputError(`Invalid equation syntax (${err.message}).`);
        return false;
    }

    const testY = engine.safeEvalY(fn, 0);
    if (!Number.isFinite(testY)) {
        if (showErrors) showRoofInputError('Equation did not produce valid numeric values.');
        return false;
    }

    lastRoofExpr = trimmed;
    lastRoofCompiledFn = fn;
    if (materialType) {
        currentRoofMaterial = engine.normalizeBaseMaterial(materialType, currentRoofMaterial);
    }

    renderEquationRoof(fn, currentRoofMaterial);
    return true;
};

window.createWorkingRoof = function (expr, materialType) {
    return window.updateArchitectureRoof(expr, materialType, { showErrors: true });
};

window.setRoofMaterial = function (materialType) {
    const engine = window.archEngine;
    if (!engine) return false;
    currentRoofMaterial = engine.normalizeBaseMaterial(materialType, currentRoofMaterial);
    if (lastRoofCompiledFn) {
        renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
    }
    return true;
};

window.setRoofScaleFactor = function (factorVal) {
    const parsed = Number(factorVal);
    if (!Number.isFinite(parsed) || parsed <= 0) return false;
    currentRoofThicknessFactor = Math.min(Math.max(parsed, 0.25), 3.0);
    window.refreshAttachedRoof();
    return true;
};

window.refreshAttachedRoof = function () {
    if (!lastRoofCompiledFn) {
        const inputVal = document.getElementById('roof-input')?.value?.trim();
        const exprToUse = inputVal || DEFAULT_SLIDER_ROOF_EXPR;
        window.updateArchitectureRoof(exprToUse, currentRoofMaterial, { showErrors: false });
        return;
    }
    renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
};

function bindStep6RoofUI() {
    const step6Panel = document.getElementById('step-panel-6');
    if (!step6Panel) return;

    const roofInput = document.getElementById('roof-input');
    const roofSelect = document.getElementById('roof-material-select');
    const backBtn = step6Panel.querySelector('.btn-step-back');
    const buildBtn = document.getElementById('build-roof-btn');

    if (backBtn) {
        backBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (typeof window.goToBuildStep === 'function') {
                window.goToBuildStep(5);
            }
        });
    }

    let debounceTimer = null;
    if (roofInput) {
        roofInput.addEventListener('input', () => {
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                window.updateArchitectureRoof(
                    roofInput.value,
                    roofSelect?.value || currentRoofMaterial,
                    { showErrors: false }
                );
            }, 140);
        });

        roofInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                clearTimeout(debounceTimer);
                window.updateArchitectureRoof(
                    roofInput.value,
                    roofSelect?.value || currentRoofMaterial,
                    { showErrors: true }
                );
            }
        });
    }

    if (roofSelect) {
        roofSelect.addEventListener('change', (e) => {
            window.setRoofMaterial(e.target.value);
        });
    }

    if (buildBtn && roofInput) {
        buildBtn.addEventListener('click', (e) => {
            e.preventDefault();
            clearTimeout(debounceTimer);
            window.updateArchitectureRoof(
                roofInput.value,
                roofSelect?.value || currentRoofMaterial,
                { showErrors: true }
            );
        });
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindStep6RoofUI, { once: true });
} else {
    bindStep6RoofUI();
}