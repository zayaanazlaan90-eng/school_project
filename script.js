import * as THREE from 'three';

let sceneCoreMod = null;
try {
    sceneCoreMod = await import('./sceneCore.js');
} catch (err) {
    console.warn('sceneCore.js dynamic import fallback:', err);
}

let roofMesh = null;
let lastRoofExpr = null;
let lastRoofCompiledFn = null;
let lastCompiledRoofFns = [];
let simultaneousRoofMode = 'sum'; // 'sum' or 'layered'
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

function getSafeEvalYRef() {
    if (sceneCoreMod && typeof sceneCoreMod.safeEvalY === 'function') return sceneCoreMod.safeEvalY;
    if (window.archEngine && typeof window.archEngine.safeEvalY === 'function') return window.archEngine.safeEvalY;
    return (fn, x) => {
        try {
            const v = fn(x);
            return Number.isFinite(v) ? v : NaN;
        } catch {
            return NaN;
        }
    };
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

function normalizeUnaryExponentPrecedence(expr, variableName = 'x') {
    const v = variableName;
    const regex = new RegExp(`(^|[+\\-*/=(,\\s])-(${v}(?:\\s*\\^\\s*(?:\\([^()]+\\)|[0-9.]+))+)`, 'gi');
    return String(expr || '').replace(regex, '$1-($2)');
}

function prepareRoofMathExpression(rawExpr) {
    let cleaned = String(rawExpr || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-');

    cleaned = cleaned.replace(/^(?:y|f\s*\(\s*x\s*\))\s*=\s*/i, '').trim();
    if (!cleaned) return null;

    cleaned = normalizeUnaryExponentPrecedence(cleaned, 'x');

    if (sceneCoreMod && typeof sceneCoreMod.prepareMathExpression === 'function') {
        const res = sceneCoreMod.prepareMathExpression(`y = ${cleaned}`);
        if (res) return res;
    }
    if (window.archEngine && typeof window.archEngine.prepareMathExpression === 'function') {
        const res = window.archEngine.prepareMathExpression(`y = ${cleaned}`);
        if (res) return res;
    }

    return cleaned
        .replace(/\^/g, '**')
        .replace(/(\d)(x|\()/gi, '$1*$2')
        .replace(/(\))(\d|x|\()/gi, '$1*$2')
        .replace(/\b(sin|cos|tan|sqrt|abs|log|exp|pow|min|max|PI|E)\b/gi, (m) => {
            const up = m.toUpperCase();
            if (up === 'PI' || up === 'E') return `Math.${up}`;
            return `Math.${m.toLowerCase()}`;
        });
}

function splitSimultaneousRoofExpressions(rawInput) {
    const text = String(rawInput || '').trim();
    if (!text) return [];

    const normalizedBreaks = text
        .replace(/;/g, '\n')
        .replace(/\s+(?=(?:y|x|f\(x\))\s*=)/gi, '\n');

    return normalizedBreaks
        .split(/\r?\n/)
        .map((part) => part.trim())
        .filter(Boolean);
}

function parseRoofEquationItem(exprPart, idx) {
    const safeEval = getSafeEvalYRef();
    const cleaned = String(exprPart || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-');

    const xOfYMatch = cleaned.match(/^x\s*=\s*(.+)$/i);
    if (xOfYMatch) {
        const rhsRaw = xOfYMatch[1].trim();
        if (/\by\b/i.test(rhsRaw) && !/\bx\b/i.test(rhsRaw)) {
            const rhsAsXExpr = normalizeUnaryExponentPrecedence(rhsRaw.replace(/\by\b/gi, 'x'), 'x');
            const jsExpr = prepareRoofMathExpression(rhsAsXExpr);
            if (!jsExpr) {
                return {
                    error: `Invalid roof equation #${idx + 1} ("${exprPart}"). Use expressions like x = y^2 or x = -2y + 3.`
                };
            }

            const yBodyJs = jsExpr.replace(/\bx\b/g, 'y');
            let gFn;
            try {
                gFn = new Function('y', `return (${yBodyJs});`);
            } catch (err) {
                return { error: `Syntax error in roof equation #${idx + 1} (${err.message}).` };
            }

            const sampleCount = 2000;
            const yMax = 40;
            const ySamples = [];
            for (let i = 0; i <= sampleCount; i++) {
                const yVal = (i / sampleCount) * yMax;
                const xVal = safeEval(gFn, yVal);
                if (Number.isFinite(xVal)) {
                    ySamples.push({ xVal, yVal });
                }
            }
            if (!ySamples.length) {
                return { error: `Roof equation #${idx + 1} did not produce valid numeric values.` };
            }

            const segments = [];
            let currentSeg = [ySamples[0]];
            let prevDir = 0;

            for (let i = 1; i < ySamples.length; i++) {
                const prev = ySamples[i - 1];
                const curr = ySamples[i];
                const dx = curr.xVal - prev.xVal;
                const dir = Math.abs(dx) < 1e-12 ? prevDir : (dx > 0 ? 1 : -1);

                if (prevDir !== 0 && dir !== 0 && dir !== prevDir) {
                    segments.push(currentSeg);
                    currentSeg = [prev, curr];
                } else {
                    currentSeg.push(curr);
                }
                if (dir !== 0) prevDir = dir;
            }
            if (currentSeg.length) segments.push(currentSeg);

            const sortedSegments = segments.map((seg) =>
                seg[0].xVal <= seg[seg.length - 1].xVal ? seg : [...seg].reverse()
            );

            const fnFromX = (xMath) => {
                const roots = [];

                for (let s = 0; s < sortedSegments.length; s++) {
                    const seg = sortedSegments[s];
                    const minSegX = seg[0].xVal;
                    const maxSegX = seg[seg.length - 1].xVal;

                    if (xMath < minSegX - 1e-6 || xMath > maxSegX + 1e-6) {
                        continue;
                    }

                    if (seg.length === 1 || Math.abs(maxSegX - minSegX) < 1e-12) {
                        roots.push(seg[0].yVal);
                        continue;
                    }

                    let lo = 0;
                    let hi = seg.length - 1;
                    while (hi - lo > 1) {
                        const mid = (lo + hi) >> 1;
                        if (seg[mid].xVal <= xMath) lo = mid;
                        else hi = mid;
                    }

                    const p0 = seg[lo];
                    const p1 = seg[hi];
                    const dx = p1.xVal - p0.xVal;
                    const alpha = Math.abs(dx) < 1e-12
                        ? 0
                        : Math.min(1, Math.max(0, (xMath - p0.xVal) / dx));
                    roots.push(p0.yVal + alpha * (p1.yVal - p0.yVal));
                }

                if (!roots.length) {
                    return 0;
                }

                return Math.max(0, ...roots);
            };

            return {
                item: { expr: exprPart, jsExpr: yBodyJs, fn: fnFromX, axisType: 'x-of-y' }
            };
        }
    }

    const fixedExprPart = normalizeUnaryExponentPrecedence(cleaned, 'x');
    const jsExpr = prepareRoofMathExpression(fixedExprPart);
    if (!jsExpr) {
        return {
            error: `Invalid roof equation #${idx + 1} ("${exprPart}"). Use expressions in x like y = -x^2 + 4 or y = 2x + 3.`
        };
    }

    let fn;
    try {
        fn = new Function('x', `return (${jsExpr});`);
    } catch (err) {
        return { error: `Syntax error in roof equation #${idx + 1} (${err.message}).` };
    }

    const testPoints = sampleRoofEquationPoints(fn, 24, independentRoofBaseLength);
    const hasFinite = testPoints.some((p) => Number.isFinite(p.yRaw));
    if (!hasFinite) {
        return { error: `Roof equation #${idx + 1} did not produce valid numeric values.` };
    }

    return {
        item: { expr: exprPart, jsExpr, fn, axisType: 'y-of-x' }
    };
}

function compileSimultaneousRoofEquations(rawInput) {
    const safeEval = getSafeEvalYRef();
    const parts = splitSimultaneousRoofExpressions(rawInput);
    if (!parts.length) {
        return { error: 'Enter a valid equation (e.g. y = -x^2 + 4, x = y^2, or x = -2y + 3).' };
    }

    const compiled = [];
    for (let idx = 0; idx < parts.length; idx++) {
        const parsed = parseRoofEquationItem(parts[idx], idx);
        if (parsed.error) {
            return { error: parsed.error };
        }
        compiled.push(parsed.item);
    }

    const combinedFn = (xVal) => {
        let total = 0;
        for (const item of compiled) {
            total += safeEval(item.fn, xVal);
        }
        return total;
    };

    return {
        compiled,
        combinedFn,
        isSimultaneous: compiled.length > 1
    };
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

function sampleRoofEquationPoints(fn, segments = 320, baseLength = independentRoofBaseLength) {
    const safeEval = getSafeEvalYRef();
    const points = [];
    const spanX = Math.max(0.5, Math.abs(Number(baseLength)) || 5);
    const halfSpanX = spanX / 2;
    for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const xMath = -halfSpanX + t * spanX;
        const yRaw = safeEval(fn, xMath);
        points.push({ t, xMath, yRaw });
    }
    return points;
}

function computeRoofLayoutMetrics(evalFn) {
    const { spanLength, depthWidth, halfSpan, baseLength } = getIndependentRoofDims();
    const rawPoints = sampleRoofEquationPoints(evalFn, 320, baseLength);

    const positiveVals = rawPoints.map((p) => Math.max(0, Number.isFinite(p.yRaw) ? p.yRaw : 0));
    const maxPositive = positiveVals.length ? Math.max(...positiveVals, 1e-6) : 1e-6;

    const hasXOfY = lastCompiledRoofFns.some((item) => item.axisType === 'x-of-y');
    const autoScaleY = maxPositive > 60
        ? (4.8 / maxPositive)
        : (hasXOfY ? Math.max(0.275, 2.4 / maxPositive) : 0.25);

    const scaleY = (independentRoofScaleOverride !== null ? independentRoofScaleOverride : autoScaleY) *
        currentRoofThicknessFactor;

    const slabThickness = Math.max(0.14, Math.min(0.32, depthWidth * 0.04));

    return {
        rawPoints,
        spanLength,
        depthWidth,
        halfSpan,
        baseLength,
        scaleY,
        slabThickness,
        autoScaleY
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

function renderEquationRoof(fn, materialType) {
    const scene = getSceneRef();
    if (!scene || !fn) {
        console.warn('Roof render skipped: Three.js scene not found yet.');
        return;
    }

    const safeEval = getSafeEvalYRef();
    const normalizeMat = getNormalizeMaterialRef();
    const getParams = getMaterialParamsRef();
    const createTex = getProceduralTextureRef();

    const normalizedMat = normalizeMat(materialType, currentRoofMaterial);
    const params = getParams(normalizedMat);

    const activeEquations = lastCompiledRoofFns.length > 0 ? lastCompiledRoofFns : [{ fn }];
    const effectiveFn = activeEquations.length > 1
        ? (xVal) => activeEquations.reduce((acc, item) => acc + safeEval(item.fn, xVal), 0)
        : fn;

    const layout = computeRoofLayoutMetrics(effectiveFn);
    disposeRoofObject();

    if (simultaneousRoofMode === 'layered' && activeEquations.length > 1) {
        const group = new THREE.Group();
        group.name = 'EquationRoofGroup';
        const sliceDepth = Math.max(0.25, layout.depthWidth / activeEquations.length);

        activeEquations.forEach((item, index) => {
            const pts = sampleRoofEquationPoints(item.fn, 320, layout.baseLength);
            const geo = buildRoofGeometryFromPoints(pts, {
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
        const geo = buildRoofGeometryFromPoints(layout.rawPoints, layout);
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
        inputEl.addEventListener('input', () => inputEl.setCustomValidity(''), { once: true });
    }
    console.warn(message);
}

window.updateArchitectureRoof = function (expr, materialType, options = {}) {
    const { showErrors = true } = options;

    const trimmed = String(expr || '').trim();
    if (!trimmed) {
        lastRoofExpr = null;
        lastRoofCompiledFn = null;
        lastCompiledRoofFns = [];
        disposeRoofObject();
        return true;
    }

    const parsed = compileSimultaneousRoofEquations(trimmed);
    if (parsed.error) {
        if (showErrors) {
            showRoofInputError(parsed.error);
        }
        return false;
    }

    const normalizeMat = getNormalizeMaterialRef();
    lastRoofExpr = trimmed;
    lastCompiledRoofFns = parsed.compiled;
    lastRoofCompiledFn = parsed.combinedFn;
    if (materialType) {
        currentRoofMaterial = normalizeMat(materialType, currentRoofMaterial);
    }

    renderEquationRoof(parsed.combinedFn, currentRoofMaterial);
    return true;
};

window.createWorkingRoof = function (expr, materialType) {
    return window.updateArchitectureRoof(expr, materialType, { showErrors: true });
};

window.setSimultaneousRoofMode = function (mode) {
    if (mode !== 'sum' && mode !== 'layered') return false;
    simultaneousRoofMode = mode;
    if (lastRoofCompiledFn) {
        renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
    }
    return true;
};

window.setRoofMaterial = function (materialType) {
    const normalizeMat = getNormalizeMaterialRef();
    currentRoofMaterial = normalizeMat(materialType, currentRoofMaterial);
    if (lastRoofCompiledFn) {
        renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
    }
    return true;
};

window.setRoofScaleFactor = function (factorVal) {
    const parsed = Number(factorVal);
    if (!Number.isFinite(parsed) || parsed <= 0) return false;
    currentRoofThicknessFactor = Math.min(Math.max(parsed, 0.25), 3.0);
    if (lastRoofCompiledFn) {
        renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
    }
    return true;
};

window.setRoofDimensions = function ({ span, depth, baseLength, elevation, heightScale } = {}) {
    if (Number.isFinite(Number(span)) && Number(span) !== 0) {
        independentRoofSpan = Math.abs(Number(span));
    }
    if (Number.isFinite(Number(depth)) && Number(depth) !== 0) {
        independentRoofDepth = Math.abs(Number(depth));
    }
    if (Number.isFinite(Number(baseLength)) && Number(baseLength) !== 0) {
        independentRoofBaseLength = Math.max(0.5, Math.abs(Number(baseLength)));
        if (!Number.isFinite(Number(span))) {
            independentRoofSpan = Math.min(Math.max(independentRoofBaseLength * 1.2, 2.0), 24.0);
        }
    }
    if (Number.isFinite(Number(elevation))) {
        independentRoofElevation = Number(elevation);
    }
    if (heightScale === null) {
        independentRoofScaleOverride = null;
    } else if (Number.isFinite(Number(heightScale)) && Number(heightScale) > 0) {
        independentRoofScaleOverride = Number(heightScale);
    }

    if (lastRoofCompiledFn) {
        renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
    }
    return true;
};

// Keep roof independent from base changes: only re-render if a roof already exists
window.refreshAttachedRoof = function () {
    if (!lastRoofCompiledFn) return;
    renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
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
        if (lastRoofCompiledFn) {
            renderEquationRoof(lastRoofCompiledFn, currentRoofMaterial);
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
    syncRoofSliderLabels(lastCompiledRoofFns.length ? computeRoofLayoutMetrics(lastCompiledRoofFns[0].fn) : null);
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

bindStep6RoofUI();