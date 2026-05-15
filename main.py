from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

from mod.api import router
from mod.core.workflow_metadata import initialize_workflow_metadata


class SPAStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code == 404:
                return await super().get_response("index.html", scope)
            raise


app = FastAPI(title="mod-workflow-api")
app.include_router(router)


@app.on_event("startup")
def startup() -> None:
    initialize_workflow_metadata()

FRONTEND_DIST_DIR = Path(__file__).resolve().parent / "frontend" / "dist"
if FRONTEND_DIST_DIR.exists():
    app.mount("/ui", SPAStaticFiles(directory=FRONTEND_DIST_DIR, html=True), name="ui")

EXAMPLES_DIR = Path(__file__).resolve().parent / "examples"
if EXAMPLES_DIR.exists():
    app.mount("/demo", StaticFiles(directory=EXAMPLES_DIR), name="demo")
