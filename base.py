import re
import numpy as np
import sympy as sp
from sympy.parsing.sympy_parser import (
    parse_expr,
    standard_transformations,
    implicit_multiplication_application,
    convert_xor,
)


class ArchitectureBaseMathEngine:
    def __init__(self):
        self.x, self.y = sp.symbols("x y")
        self.local_dict = {
            "x": self.x,
            "y": self.y,
            "i": sp.I,
            "e": sp.E,
            "pi": sp.pi,
            "ln": sp.log,
            "sqrt": sp.sqrt,
            "sin": sp.sin,
            "cos": sp.cos,
            "tan": sp.tan,
            "abs": sp.Abs,
        }
        self.transformations = standard_transformations + (
            implicit_multiplication_application,
            convert_xor,
        )

    # 1. Exact port of splitSimultaneousExpressions()
    def split_simultaneous_expressions(self, raw_input: str) -> list[str]:
        text = str(raw_input or "").strip()
        if not text:
            return []

        normalized = text.replace(";", "\n")
        normalized = re.sub(r"\s+(?=(?:y|x|f\(x\))\s*=)", "\n", normalized, flags=re.IGNORECASE)
        return [part.strip() for part in normalized.splitlines() if part.strip()]

    def _clean_unicode_and_prefix(self, expr_part: str) -> str:
        # Replace Unicode minus signs (\u2212, \u2013, \u2014) just like JS
        cleaned = re.sub(r"[\u2212\u2013\u2014]", "-", str(expr_part or "").strip())
        # Strip leading "y =" or "f(x) ="
        cleaned = re.sub(r"^(?:y|f\(x\))\s*=\s*", "", cleaned, flags=re.IGNORECASE)
        return cleaned

    def _to_numpy_complex_fn(self, sym_expr, var_symbol):
        """Compiles a SymPy expression into a fast vectorized NumPy function supporting complex numbers."""
        raw_fn = sp.lambdify(var_symbol, sym_expr, modules=["numpy"])

        def safe_complex_eval(vals):
            arr = np.asarray(vals, dtype=np.complex128)
            with np.errstate(all="ignore"):
                res = raw_fn(arr)
            if np.ndim(res) == 0:
                res = np.full_like(arr, res, dtype=np.complex128)
            else:
                res = np.asarray(res, dtype=np.complex128)
            return res

        return safe_complex_eval

    # 2. Exact port of parseBaseEquationItem() (supports y = f(x), x = g(y), and complex equations)
    def parse_base_equation_item(self, expr_part: str, idx: int, base_length: float = 5.0):
        cleaned = re.sub(r"[\u2212\u2013\u2014]", "-", str(expr_part or "").strip())

        # Case A: x = g(y) inverse profile solver (exact match to your JS monotonic segment solver)
        x_of_y_match = re.match(r"^x\s*=\s*(.+)$", cleaned, flags=re.IGNORECASE)
        if x_of_y_match:
            rhs_raw = x_of_y_match.group(1).strip()
            if re.search(r"\by\b", rhs_raw, re.IGNORECASE) and not re.search(r"\bx\b", rhs_raw, re.IGNORECASE):
                try:
                    sym_rhs = parse_expr(
                        rhs_raw,
                        local_dict=self.local_dict,
                        transformations=self.transformations,
                    )
                except Exception as err:
                    return {"error": f'Invalid equation #{idx + 1} ("{expr_part}"): {err}'}

                g_fn = self._to_numpy_complex_fn(sym_rhs, self.y)

                # Sample y in [0, 40] with 2000 steps just like JS
                sample_count = 2000
                y_max = 40.0
                y_grid = np.linspace(0.0, y_max, sample_count + 1)
                x_complex = g_fn(y_grid)

                # Keep real finite samples for physical x-axis mapping
                valid_mask = np.isfinite(x_complex.real) & (np.abs(x_complex.imag) < 1e-7)
                y_samples = list(zip(x_complex.real[valid_mask], y_grid[valid_mask]))

                if not y_samples:
                    return {"error": f"Equation #{idx + 1} did not produce valid numeric values."}

                # Split into monotonic segments in x
                segments = []
                current_seg = [y_samples[0]]
                prev_dir = 0

                for i in range(1, len(y_samples)):
                    prev_x, prev_y = y_samples[i - 1]
                    curr_x, curr_y = y_samples[i]
                    dx = curr_x - prev_x
                    direction = prev_dir if abs(dx) < 1e-12 else (1 if dx > 0 else -1)

                    if prev_dir != 0 and direction != 0 and direction != prev_dir:
                        segments.append(current_seg)
                        current_seg = [(prev_x, prev_y), (curr_x, curr_y)]
                    else:
                        current_seg.append((curr_x, curr_y))

                    if direction != 0:
                        prev_dir = direction

                if current_seg:
                    segments.append(current_seg)

                sorted_segments = [
                    seg if seg[0][0] <= seg[-1][0] else list(reversed(seg))
                    for seg in segments
                ]

                def fn_from_x(x_vals):
                    x_arr = np.asarray(x_vals, dtype=np.float64)
                    out_y = np.zeros_like(x_arr, dtype=np.float64)

                    for idx_x, x_math in np.ndenumerate(x_arr):
                        roots = []
                        for seg in sorted_segments:
                            min_x, max_x = seg[0][0], seg[-1][0]
                            if x_math < min_x - 1e-6 or x_math > max_x + 1e-6:
                                continue
                            if len(seg) == 1 or abs(max_x - min_x) < 1e-12:
                                roots.append(seg[0][1])
                                continue

                            # Binary search segment
                            lo, hi = 0, len(seg) - 1
                            while hi - lo > 1:
                                mid = (lo + hi) >> 1
                                if seg[mid][0] <= x_math:
                                    lo = mid
                                else:
                                    hi = mid

                            x0, y0 = seg[lo]
                            x1, y1 = seg[hi]
                            dx = x1 - x0
                            alpha = 0.0 if abs(dx) < 1e-12 else min(1.0, max(0.0, (x_math - x0) / dx))
                            roots.append(y0 + alpha * (y1 - y0))

                        out_y[idx_x] = max(0.0, *roots) if roots else 0.0

                    return out_y.astype(np.complex128)

                return {
                    "item": {
                        "expr": expr_part,
                        "sym_expr": str(sym_rhs),
                        "fn": fn_from_x,
                        "axisType": "x-of-y",
                    }
                }

        # Case B: Standard y = f(x) or Complex expression in x
        rhs_cleaned = self._clean_unicode_and_prefix(cleaned)
        try:
            sym_expr = parse_expr(
                rhs_cleaned,
                local_dict=self.local_dict,
                transformations=self.transformations,
            )
        except Exception as err:
            return {"error": f'Invalid equation #{idx + 1} ("{expr_part}"): {err}'}

        fn = self._to_numpy_complex_fn(sym_expr, self.x)

        # Validate that at least one finite value (real OR complex) exists
        test_pts = self.sample_equation_points(fn, segments=24, base_length=base_length)
        has_finite = any(np.isfinite(p["yReal"]) or np.isfinite(p["yImag"]) for p in test_pts)
        if not has_finite:
            return {"error": f"Equation #{idx + 1} did not produce valid numeric values."}

        return {
            "item": {
                "expr": expr_part,
                "sym_expr": str(sym_expr),
                "fn": fn,
                "axisType": "y-of-x",
            }
        }

    # 3. Exact port of sampleEquationPoints() + Complex components
    def sample_equation_points(
        self,
        fn,
        segments: int = 320,
        base_length: float = 5.0,
        complex_mode: str = "real",  # "real" | "imag" | "abs"
    ) -> list[dict]:
        span_x = max(0.5, abs(float(base_length)) or 5.0)
        half_span_x = span_x / 2.0

        t_vals = np.linspace(0.0, 1.0, segments + 1)
        x_vals = -half_span_x + t_vals * span_x
        y_complex = fn(x_vals)

        y_real = np.where(np.isfinite(y_complex.real), y_complex.real, 0.0)
        y_imag = np.where(np.isfinite(y_complex.imag), y_complex.imag, 0.0)
        y_abs = np.where(np.isfinite(np.abs(y_complex)), np.abs(y_complex), 0.0)

        if complex_mode == "imag":
            y_selected = y_imag
        elif complex_mode == "abs":
            y_selected = y_abs
        else:
            y_selected = y_real

        return [
            {
                "t": float(t),
                "xMath": float(xm),
                "yRaw": float(yr),       # Used directly by Three.js profile builder
                "yReal": float(yre),     # Real component Re(f(x))
                "yImag": float(yim),     # Imaginary component Im(f(x))
                "yMagnitude": float(ya), # Complex modulus |f(x)|
            }
            for t, xm, yr, yre, yim, ya in zip(t_vals, x_vals, y_selected, y_real, y_imag, y_abs)
        ]

    # 4. Exact port of compileSimultaneousEquations() + computeBaseLayoutMetrics()
    def evaluate_architecture_base(
        self,
        raw_input: str,
        base_length: float = 5.0,
        breadth_b: float = 4.5,
        height_scale_override: float | None = None,
        complex_mode: str = "real",
    ) -> dict:
        parts = self.split_simultaneous_expressions(raw_input)
        if not parts:
            return {"error": "Type an equation in x (e.g. y = 2x + 1 or y = x^2; y = 3 sin(x))."}

        compiled = []
        for idx, part in enumerate(parts):
            parsed = self.parse_base_equation_item(part, idx, base_length)
            if "error" in parsed:
                return {"error": parsed["error"]}
            compiled.append(parsed["item"])

        def combined_fn(x_vals):
            total = np.zeros_like(np.asarray(x_vals, dtype=np.complex128))
            for item in compiled:
                total += item["fn"](x_vals)
            return total

        # Layout metrics (identical clamping and autoScaleY logic to JS)
        safe_length = max(0.5, abs(float(base_length)) if base_length else 5.0)
        raw_points = self.sample_equation_points(combined_fn, 320, safe_length, complex_mode)

        span_length = min(max(safe_length * 1.2, 2.0), 24.0)
        safe_breadth = abs(float(breadth_b)) if breadth_b else 4.5
        depth_width = min(max(safe_breadth, 0.5), 24.0)
        half_span = span_length / 2.0

        positive_vals = [max(0.0, p["yRaw"]) for p in raw_points]
        max_positive = max(positive_vals, default=1e-6)
        max_positive = max(max_positive, 1e-6)

        has_x_of_y = any(item["axisType"] == "x-of-y" for item in compiled)
        if max_positive > 60:
            auto_scale_y = 4.8 / max_positive
        elif has_x_of_y:
            auto_scale_y = max(0.275, 2.4 / max_positive)
        else:
            auto_scale_y = 0.08

        scale_y = height_scale_override if height_scale_override is not None else auto_scale_y
        max_top_y = max((val * scale_y for val in positive_vals), default=0.0)

        # Individual layers for simultaneousMode == 'layered'
        layers = [
            {
                "expr": item["expr"],
                "axisType": item["axisType"],
                "points": self.sample_equation_points(item["fn"], 320, safe_length, complex_mode),
            }
            for item in compiled
        ]

        return {
            "isSimultaneous": len(compiled) > 1,
            "rawPoints": raw_points,
            "layers": layers,
            "metrics": {
                "spanLength": span_length,
                "depthWidth": depth_width,
                "halfSpan": half_span,
                "maxHeight": max(0.02, max_top_y),
                "lift": 0.0,
                "scaleY": scale_y,
                "baseLength": safe_length,
            },
        }

    # 5. Bonus: Symbolic Complex Root & Derivative Analyzer
    def solve_complex_roots(self, expr_part: str) -> list[str]:
        cleaned = re.sub(r"[\u2212\u2013\u2014]", "-", str(expr_part or "").strip())
        if "=" in cleaned:
            lhs_s, rhs_s = cleaned.split("=", 1)
            eq_expr = parse_expr(lhs_s, local_dict=self.local_dict, transformations=self.transformations) - parse_expr(
                rhs_s, local_dict=self.local_dict, transformations=self.transformations
            )
        else:
            eq_expr = parse_expr(cleaned, local_dict=self.local_dict, transformations=self.transformations)

        roots = sp.solve(eq_expr, self.x)
        return [str(sp.simplify(r)) for r in roots]