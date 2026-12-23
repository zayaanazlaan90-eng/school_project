import numpy as np
from base import ArchitectureBaseMathEngine


class ArchitectureRoofMathEngine(ArchitectureBaseMathEngine):
    """Dedicated math engine for 3D roof equations, inheriting complex & inverse solvers from base.py."""

    def evaluate_architecture_roof(
        self,
        raw_input: str,
        base_length: float = 5.0,
        span_length: float = 6.0,
        depth_width: float = 4.5,
        height_scale_override: float | None = None,
        thickness_factor: float = 1.0,
        complex_mode: str = "real",
    ) -> dict:
        parts = self.split_simultaneous_expressions(raw_input)
        if not parts:
            return {"error": "Enter a valid equation (e.g. y = -x^2 + 4, x = y^2, or y = e^(i*x) + 3)."}

        compiled = []
        for idx, part in enumerate(parts):
            parsed = self.parse_base_equation_item(part, idx, base_length)
            if "error" in parsed:
                return {"error": parsed["error"].replace("equation #", "roof equation #")}
            compiled.append(parsed["item"])

        def combined_fn(x_vals):
            total = np.zeros_like(np.asarray(x_vals, dtype=np.complex128))
            for item in compiled:
                total += item["fn"](x_vals)
            return total

        safe_length = max(0.5, abs(float(base_length)) if base_length else 5.0)
        safe_span = min(max(abs(float(span_length)) if span_length else safe_length * 1.2, 2.0), 24.0)
        safe_depth = min(max(abs(float(depth_width)) if depth_width else 4.5, 0.5), 24.0)
        half_span = safe_span / 2.0

        raw_points = self.sample_equation_points(combined_fn, 320, safe_length, complex_mode)
        positive_vals = [max(0.0, p["yRaw"]) for p in raw_points]
        max_positive = max(max(positive_vals, default=1e-6), 1e-6)

        # Roof autoScaleY defaults to 0.25 (matching roof.js)
        has_x_of_y = any(item["axisType"] == "x-of-y" for item in compiled)
        if max_positive > 60:
            auto_scale_y = 4.8 / max_positive
        elif has_x_of_y:
            auto_scale_y = max(0.275, 2.4 / max_positive)
        else:
            auto_scale_y = 0.25

        base_scale = height_scale_override if height_scale_override is not None else auto_scale_y
        scale_y = base_scale * float(thickness_factor or 1.0)
        slab_thickness = max(0.14, min(0.32, safe_depth * 0.04))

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
                "spanLength": safe_span,
                "depthWidth": safe_depth,
                "halfSpan": half_span,
                "baseLength": safe_length,
                "scaleY": scale_y,
                "slabThickness": slab_thickness,
                "autoScaleY": auto_scale_y,
            },
        }