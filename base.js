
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

// Fix unary minus precedence before ^ (e.g., "-x^2 + 4" -> "-(x^2) + 4" instead of "(-x)^2 + 4")
function normalizeUnaryExponentPrecedence(expr, variableName = 'x') {
    const v = variableName;
    const regex = new RegExp(`(^|[+\\-*/=(,\\s])-(${v}(?:\\s*\\^\\s*(?:\\([^()]+\\)|[0-9.]+))+)`, 'gi');
    return String(expr || '').replace(regex, '$1-($2)');
}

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
            const rhsAsXExpr = normalizeUnaryExponentPrecedence(rhsRaw.replace(/\by\b/gi, 'x'), 'x');
            const jsExpr = prepareMathExpression(`y = ${rhsAsXExpr}`);
            if (!jsExpr) {
                return {
                    error: `Invalid equation #${idx + 1} ("${exprPart}"). Use expressions like x = y^2 or x = -2y + 3.`
                };
            }

            const yBodyJs = jsExpr.replace(/\bx\b/g, 'y');
            let gFn;
            try {
                gFn = new Function('y', `return (${yBodyJs});`);
            } catch (err) {
                return { error: `Syntax error in equation #${idx + 1} (${err.message}).` };
            }

            // Sample upper branch y >= 0 across [0, 40] for smooth, single-valued top profile
            const sampleCount = 2000;
            const yMax = 40;
            const ySamples = [];
            for (let i = 0; i <= sampleCount; i++) {
                const yVal = (i / sampleCount) * yMax;
                const xVal = safeEvalY(gFn, yVal);
                if (Number.isFinite(xVal)) {
                    ySamples.push({ xVal, yVal });
                }
            }
            if (!ySamples.length) {
                return { error: `Equation #${idx + 1} did not produce valid numeric values.` };
            }

            // Split into monotonic segments in x so upper/lower branches never interleave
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

                    // Skip segments where xMath is outside the real solution domain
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

                // Outside real domain (e.g., x < 0 for x = y^2), return 0 cleanly instead of spikes
                if (!roots.length) {
                    return 0;
                }

                // Always select the highest non-negative root y >= 0
                return Math.max(0, ...roots);
            };

            return {
                item: { expr: exprPart, jsExpr: yBodyJs, fn: fnFromX, axisType: 'x-of-y' }
            };
        }
    }

    const fixedExprPart = normalizeUnaryExponentPrecedence(cleaned, 'x');
    const jsExpr = prepareMathExpression(fixedExprPart);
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

    // Preserve true y >= 0 so sign flips (-x^2 + 4 vs x^2) and constant offsets (+4) render accurately
    const positiveVals = rawPoints.map((p) => Math.max(0, Number.isFinite(p.yRaw) ? p.yRaw : 0));
    const maxPositive = positiveVals.length ? Math.max(...positiveVals, 1e-6) : 1e-6;

    const hasXOfY = lastCompiledFns.some((item) => item.axisType === 'x-of-y');
    const autoScaleY = maxPositive > 60
        ? (4.8 / maxPositive)
        : (hasXOfY ? Math.max(0.275, 2.4 / maxPositive) : 0.08);
    const scaleY = archState.currentHeightScaleOverride !== null ? archState.currentHeightScaleOverride : autoScaleY;

    const evalTopY = (x3D) => {
        const clampedT = Math.min(1, Math.max(0, (x3D + halfSpan) / spanLength));
        const xMath = -baseLength / 2 + clampedT * baseLength;
        const rawY = safeEvalY(evalFn, xMath);
        return Math.max(0, Number.isFinite(rawY) ? rawY : 0) * scaleY;
    };

    let maxTopY = 0;
    for (let i = 0; i < positiveVals.length; i++) {
        const y3D = positiveVals[i] * scaleY;
        if (y3D > maxTopY) maxTopY = y3D;
    }

    return {
        rawPoints,
        spanLength,
        depthWidth,
        halfSpan,
        maxHeight: Math.max(0.02, maxTopY),
        lift: 0,
        scaleY,
        baseLength,
        evalTopY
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