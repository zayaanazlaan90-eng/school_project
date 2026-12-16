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
    prepareMathExpression,
    safeEvalY,
    createProceduralTexture,
    disposePlaceholderCube,
    refreshAttachedWalls,
    syncSliderReadouts,
    mountSimultaneousSliders,
    bindSharedFormAndNavControls
} from './sceneCore.js';

// Simultaneous equation mode: 'sum' or 'layered' (separate base meshes)
let simultaneousMode = 'sum';
let lastCompiledFns = [];

function splitSimultaneousExpressions(rawInput) {
    const text = String(rawInput || '').trim();
    if (!text) return [];

    // Split on semicolons, newlines, or multiple "y =" / "x =" / "f(x) =" segments
    const normalizedBreaks = text
        .replace(/;/g, '\n')
        .replace(/\s+(?=(?:y|x|f\(x\))\s*=)/gi, '\n');

    return normalizedBreaks
        .split(/\r?\n/)
        .map((part) => part.trim())
        .filter(Boolean);
}

// Parse either standard y = f(x) or x = g(y) without changing working y = f(x) behavior
function parseBaseEquationItem(exprPart, idx) {
    const cleaned = String(exprPart || '')
        .trim()
        .replace(/[\u2212\u2013\u2014]/g, '-');

    const xOfYMatch = cleaned.match(/^x\s*=\s*(.+)$/i);
    if (xOfYMatch) {
        const rhsRaw = xOfYMatch[1].trim();
        // Only treat as x = g(y) when rhs uses "y" and does not use "x"
        if (/\by\b/i.test(rhsRaw) && !/\bx\b/i.test(rhsRaw)) {
            const rhsAsXExpr = rhsRaw.replace(/\by\b/gi, 'x');
            const jsExpr = prepareMathExpression(rhsAsXExpr);
            if (!jsExpr) {
                return {
                    error: `Invalid equation #${idx + 1} ("${exprPart}"). Use expressions like x = y - 2 or y = x^2.`
                };
            }

            let gFn;
            try {
                gFn = new Function('y', `return (${jsExpr.replace(/\bx\b/g, 'y')});`);
            } catch (err) {
                return { error: `Syntax error in equation #${idx + 1} (${err.message}).` };
            }

            // Sample x = g(y) across y in [-10, 10] without clamping ends
            const sampleCount = 600;
            const ySamples = [];
            for (let i = 0; i <= sampleCount; i++) {
                const yVal = -10 + (i / sampleCount) * 20;
                const xVal = safeEvalY(gFn, yVal);
                if (Number.isFinite(xVal)) {
                    ySamples.push({ xVal, yVal });
                }
            }
            if (!ySamples.length) {
                return { error: `Equation #${idx + 1} did not produce valid numeric values.` };
            }

            const sortedPts = [...ySamples].sort((a, b) => a.xVal - b.xVal);
            const firstPt = sortedPts[0];
            const lastPt = sortedPts[sortedPts.length - 1];
            const dxTotal = lastPt.xVal - firstPt.xVal;
            const slopeYPerX = Math.abs(dxTotal) > 1e-9 ? (lastPt.yVal - firstPt.yVal) / dxTotal : 0;

            const fnFromX = (xMath) => {
                if (Math.abs(dxTotal) < 1e-9) {
                    return firstPt.yVal;
                }
                if (xMath <= firstPt.xVal) {
                    return firstPt.yVal + (xMath - firstPt.xVal) * slopeYPerX;
                }
                if (xMath >= lastPt.xVal) {
                    return lastPt.yVal + (xMath - lastPt.xVal) * slopeYPerX;
                }

                let lo = 0;
                let hi = sortedPts.length - 1;
                while (hi - lo > 1) {
                    const mid = (lo + hi) >> 1;
                    if (sortedPts[mid].xVal <= xMath) lo = mid;
                    else hi = mid;
                }

                const p0 = sortedPts[lo];
                const p1 = sortedPts[hi];
                const dx = p1.xVal - p0.xVal;
                if (Math.abs(dx) < 1e-9) return p0.yVal;

                const alpha = (xMath - p0.xVal) / dx;
                return p0.yVal + alpha * (p1.yVal - p0.yVal);
            };

            return {
                item: { expr: exprPart, jsExpr, fn: fnFromX, axisType: 'x-of-y' }
            };
        }
    }

    const jsExpr = prepareMathExpression(exprPart);
    if (!jsExpr) {
        return {
            error: `Invalid equation #${idx + 1} ("${exprPart}"). Use expressions in x like y = x^2 or y = 2x + 5.`
        };
    }

    let fn;
    try {
        fn = new Function('x', `return (${jsExpr});`);
    } catch (err) {
        return { error: `Syntax error in equation #${idx + 1} (${err.message}).` };
    }

    const testPoints = sampleEquationPoints(fn, 24, archState.currentBaseLength);
    const hasFinite = testPoints.some((p) => Number.isFinite(p.yRaw));
    if (!hasFinite) {
        return { error: `Equation #${idx + 1} did not produce valid numeric values.` };
    }

    return {
        item: { expr: exprPart, jsExpr, fn, axisType: 'y-of-x' }
    };
}

function compileSimultaneousEquations(rawInput) {
    const parts = splitSimultaneousExpressions(rawInput);
    if (!parts.length) {
        return { error: 'Type an equation in x (e.g. y = 2x + 1 or y = x^2; y = 3 sin(x)).' };
    }

    const compiled = [];
    for (let idx = 0; idx < parts.length; idx++) {
        const parsed = parseBaseEquationItem(parts[idx], idx);
        if (parsed.error) {
            return { error: parsed.error };
        }
        compiled.push(parsed.item);
    }

    const combinedFn = (xVal) => {
        let total = 0;
        for (const item of compiled) {
            total += safeEvalY(item.fn, xVal);
        }
        return total;
    };

    return {
        compiled,
        combinedFn,
        isSimultaneous: compiled.length > 1
    };
}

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

export function sampleEquationPoints(fn, segments = 320, baseLength = archState.currentBaseLength) {
    const points = [];
    const spanX = Math.max(0.5, Math.abs(Number(baseLength)) || 5);
    const halfSpanX = spanX / 2;
    for (let i = 0; i <= segments; i++) {
        const t = i / segments;
        const xMath = -halfSpanX + t * spanX;
        const rawY = safeEvalY(fn, xMath);
        points.push({ t, xMath, yRaw: rawY });
    }
    return points;
}

function computeBaseLayoutMetrics(evalFn, breadthB = archState.currentB) {
    const signedLength = Number(archState.currentBaseLength);
    const baseLength = Math.max(0.5, Math.abs(Number.isFinite(signedLength) && signedLength !== 0 ? signedLength : 5));
    const rawPoints = sampleEquationPoints(evalFn, 320, baseLength);

    const spanLength = Math.min(Math.max(baseLength * 1.2, 2.0), 24.0);
    const signedBreadth = Number(breadthB);
    const depthWidth = Math.min(Math.max(Math.abs(Number.isFinite(signedBreadth) && signedBreadth !== 0 ? signedBreadth : 4.5), 0.5), 24.0);
    const halfSpan = spanLength / 2;

    const minRawY = rawPoints.length ? Math.min(...rawPoints.map((p) => p.yRaw)) : 0;
    const lift = -minRawY;

    const shiftedVals = rawPoints.map((p) => Math.max(0, p.yRaw + lift));
    const maxShifted = shiftedVals.length ? Math.max(...shiftedVals, 1e-6) : 1e-6;
    const autoScaleY = maxShifted > 60 ? (4.8 / maxShifted) : 0.08;
    const scaleY = archState.currentHeightScaleOverride !== null ? archState.currentHeightScaleOverride : autoScaleY;

    const evalTopY = (x3D) => {
        const clampedT = Math.min(1, Math.max(0, (x3D + halfSpan) / spanLength));
        const xMath = -baseLength / 2 + clampedT * baseLength;
        const rawY = safeEvalY(evalFn, xMath);
        return Math.max(0, rawY + lift) * scaleY;
    };

    let maxTopY = 0;
    for (let i = 0; i < rawPoints.length; i++) {
        const shiftedY = Math.max(0, rawPoints[i].yRaw + lift);
        const y3D = shiftedY * scaleY;
        if (y3D > maxTopY) maxTopY = y3D;
    }

    return {
        rawPoints,
        spanLength,
        depthWidth,
        halfSpan,
        maxHeight: Math.max(0.02, maxTopY),
        lift,
        scaleY,
        baseLength,
        evalTopY
    };
}

function buildGeometryFromPoints(rawPoints, layout) {
    const { spanLength, depthWidth, halfSpan, lift, scaleY } = layout;
    const profileShape = new THREE.Shape();
    profileShape.moveTo(-halfSpan, 0);

    for (let i = 0; i < rawPoints.length; i++) {
        const x3D = -halfSpan + rawPoints[i].t * spanLength;
        const shiftedY = Math.max(0, rawPoints[i].yRaw + lift);
        const y3D = shiftedY * scaleY;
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

export function buildSculptedBaseGeometry(fn, breadthB = archState.currentB) {
    const layout = computeBaseLayoutMetrics(fn, breadthB);
    archState.activeBaseMetrics = {
        spanLength: layout.spanLength,
        depthWidth: layout.depthWidth,
        halfSpan: layout.halfSpan,
        maxHeight: layout.maxHeight,
        lift: layout.lift,
        scaleY: layout.scaleY,
        baseLength: layout.baseLength,
        evalTopY: layout.evalTopY
    };

    return buildGeometryFromPoints(layout.rawPoints, layout);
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

export function renderEquationBase(fn, materialType, breadthB = archState.currentB) {
    disposeBaseObject(archState.baseMesh);
    archState.baseMesh = null;

    disposePlaceholderCube();

    const normalizedMat = normalizeBaseMaterial(materialType);
    const params = getBaseMaterialParams(normalizedMat);

    const activeEquations = lastCompiledFns.length > 0 ? lastCompiledFns : [{ fn }];
    const effectiveFn = activeEquations.length > 1
        ? (xVal) => activeEquations.reduce((acc, item) => acc + safeEvalY(item.fn, xVal), 0)
        : fn;

    if (simultaneousMode === 'layered' && activeEquations.length > 1) {
        const layout = computeBaseLayoutMetrics(effectiveFn, breadthB);
        archState.activeBaseMetrics = {
            spanLength: layout.spanLength,
            depthWidth: layout.depthWidth,
            halfSpan: layout.halfSpan,
            maxHeight: layout.maxHeight,
            lift: layout.lift,
            scaleY: layout.scaleY,
            baseLength: layout.baseLength,
            evalTopY: layout.evalTopY
        };

        const group = new THREE.Group();
        const sliceDepth = Math.max(0.25, layout.depthWidth / activeEquations.length);

        activeEquations.forEach((item, index) => {
            const pts = sampleEquationPoints(item.fn, 320, layout.baseLength);
            const geo = buildGeometryFromPoints(pts, {
                ...layout,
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
            const zOffset = -layout.depthWidth / 2 + sliceDepth / 2 + index * sliceDepth;
            mesh.position.z = zOffset;
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            group.add(mesh);
        });

        archState.baseMesh = group;
        scene.add(group);
    } else {
        const sculptedGeometry = buildSculptedBaseGeometry(effectiveFn, breadthB);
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

window.setSimultaneousBaseMode = function (mode) {
    if (mode !== 'sum' && mode !== 'layered') return false;
    simultaneousMode = mode;
    if (archState.lastCompiledFn) {
        renderEquationBase(archState.lastCompiledFn, archState.currentMaterialType, archState.currentB);
    }
    return true;
};

window.setBaseMaterial = function (materialType) {
    const nextMaterial = normalizeBaseMaterial(materialType, archState.currentMaterialType);
    archState.currentMaterialType = nextMaterial;
    if (archState.lastCompiledFn) {
        renderEquationBase(archState.lastCompiledFn, nextMaterial, archState.currentB);
    }
    return true;
};

window.updateArchitectureBase = function (expr, materialType, options = {}) {
    const { showErrors = true, advanceStep = false } = options;
    const matSelect = getBaseMaterialSelectEl();
    const selectedMatFromUi = matSelect && matSelect.value ? matSelect.value : null;
    const nextMaterial = materialType
        ? normalizeBaseMaterial(materialType, archState.currentMaterialType)
        : normalizeBaseMaterial(selectedMatFromUi || archState.currentMaterialType, archState.currentMaterialType);

    const parsed = compileSimultaneousEquations(expr);
    if (parsed.error) {
        if (showErrors) {
            showEquationError(parsed.error);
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

    lastCompiledFns = parsed.compiled;
    archState.lastCompiledFn = parsed.combinedFn;
    renderEquationBase(parsed.combinedFn, nextMaterial, archState.currentB);
    archState.lastEquation = expr;

    if (advanceStep) {
        archState.highestUnlockedStep = Math.max(archState.highestUnlockedStep, 2);
        goToBuildStep(2);
    }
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