import uvicorn
from typing import Optional
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from base import ArchitectureBaseMathEngine
from roof import ArchitectureRoofMathEngine

app = FastAPI(title="3D Architecture Math Engine", version="1.0.0")

# Allow requests from Live Server (port 5500) or any local frontend origin
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

base_engine = ArchitectureBaseMathEngine()
roof_engine = ArchitectureRoofMathEngine()


class BaseEquationRequest(BaseModel):
    expr: str = Field(..., description="Base equation(s) in x or y, e.g., 'y = x^2' or 'y = e^(i*x)'")
    baseLength: float = 5.0
    breadthB: float = 4.5
    heightScaleOverride: Optional[float] = None
    complexMode: str = "real"  # "real", "imag", or "abs"


class RoofEquationRequest(BaseModel):
    expr: str = Field(..., description="Roof equation(s) in x or y")
    baseLength: float = 5.0
    spanLength: float = 6.0
    depthWidth: float = 4.5
    heightScaleOverride: Optional[float] = None
    thicknessFactor: float = 1.0
    complexMode: str = "real"  # "real", "imag", or "abs"


class RootSolveRequest(BaseModel):
    expr: str


@app.get("/api/health")
def health_check():
    """Quick check in browser to confirm the Python math server is running."""
    return {"status": "online", "engines": ["base", "roof"]}


@app.post("/api/evaluate-base")
def evaluate_base(req: BaseEquationRequest):
    """Evaluates real, simultaneous, inverse (x = g(y)), and complex equations for the 3D base."""
    try:
        mode = req.complexMode if req.complexMode in ("real", "imag", "abs") else "real"
        return base_engine.evaluate_architecture_base(
            raw_input=req.expr,
            base_length=req.baseLength,
            breadth_b=req.breadthB,
            height_scale_override=req.heightScaleOverride,
            complex_mode=mode,
        )
    except Exception as exc:
        return {"error": f"Base calculation error: {str(exc)}"}


@app.post("/api/evaluate-roof")
def evaluate_roof(req: RoofEquationRequest):
    """Evaluates real, simultaneous, inverse (x = g(y)), and complex equations for the 3D roof."""
    try:
        mode = req.complexMode if req.complexMode in ("real", "imag", "abs") else "real"
        return roof_engine.evaluate_architecture_roof(
            raw_input=req.expr,
            base_length=req.baseLength,
            span_length=req.spanLength,
            depth_width=req.depthWidth,
            height_scale_override=req.heightScaleOverride,
            thickness_factor=req.thicknessFactor,
            complex_mode=mode,
        )
    except Exception as exc:
        return {"error": f"Roof calculation error: {str(exc)}"}


@app.post("/api/solve-roots")
def solve_roots(req: RootSolveRequest):
    """Returns symbolic real and complex roots of an equation."""
    try:
        roots = base_engine.solve_complex_roots(req.expr)
        return {"expr": req.expr, "roots": roots}
    except Exception as exc:
        return {"error": f"Could not solve roots: {str(exc)}"}


# Serve builder.html, index.html, CSS, JS, and Three.js assets from this folder
app.mount("/", StaticFiles(directory=".", html=True), name="static")


if __name__ == "__main__":
    uvicorn.run("server:app", host="127.0.0.1", port=8000, reload=True)