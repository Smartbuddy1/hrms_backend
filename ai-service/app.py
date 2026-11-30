import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Literal
import spacy
from fastapi import FastAPI, UploadFile, File, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ConfigDict
from sentence_transformers import SentenceTransformer
from parser import extract_resume, MAX_BYTES
from matcher import identify, semantic
from scoring import weighted_score

BASE = Path(__file__).resolve().parent


@asynccontextmanager
async def lifespan(app):
    secret = os.environ.get('AI_SERVICE_TOKEN', '')
    if len(secret) < 32:
        raise RuntimeError('Set AI_SERVICE_TOKEN to at least 32 random characters.')
    app.state.ready = False
    try:
        app.state.nlp = spacy.load('en_core_web_sm', disable=['parser', 'lemmatizer'])
        app.state.model = SentenceTransformer(str(BASE / 'models' / 'all-MiniLM-L6-v2'), local_files_only=True, device='cpu')
        app.state.ready = True
    except Exception:
        # No credentials, uploaded text, paths or exception contents in logs.
        print('AI model unavailable. Run download_models.py and install en_core_web_sm, then restart.')
    yield


app = FastAPI(title='HRMS Resume Matching', lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.middleware('http')
async def internal_only(request: Request, call_next):
    actual = request.headers.get('x-ai-service-token', '')
    expected = os.environ.get('AI_SERVICE_TOKEN', '')
    if not expected or not hmac.compare_digest(actual, expected):
        return JSONResponse({'detail': 'Unauthorized AI service request.'}, status_code=401)
    try:
        if int(request.headers.get('content-length', '0')) > MAX_BYTES + 100000:
            return JSONResponse({'detail': 'Resume is too large.'}, status_code=413)
    except ValueError:
        return JSONResponse({'detail': 'Invalid content length.'}, status_code=400)
    if request.url.path != '/health' and not app.state.ready:
        return JSONResponse({'detail': 'AI model is unavailable. Ask the administrator to install the local models.'}, status_code=503)
    return await call_next(request)


class Criteria(BaseModel):
    model_config = ConfigDict(extra='forbid')
    job_description: str = Field(min_length=30, max_length=20000)
    required_skills: list[str] = Field(max_length=100)
    experience_years: float | None = Field(default=None, ge=0, le=60)
    education_requirements: list[str] = Field(default_factory=list, max_length=30)
    weights: dict[str, float]


class TextRequest(BaseModel):
    text: str = Field(min_length=20, max_length=60000)
    criteria: Criteria


class ScoreRequest(BaseModel):
    components: dict
    weights: dict[str, float]


@app.exception_handler(ValueError)
async def invalid(request, error):
    return JSONResponse({'detail': str(error)}, status_code=422)


@app.get('/health')
def health():
    return JSONResponse({'ready': app.state.ready, 'model': 'sentence-transformers/all-MiniLM-L6-v2'}, status_code=200 if app.state.ready else 503)


@app.post('/extract')
async def extract(file: UploadFile = File(...)):
    try:
        data = await file.read(MAX_BYTES + 1)
        # Parsing on the thread pool avoids blocking health checks.
        from starlette.concurrency import run_in_threadpool
        return await run_in_threadpool(extract_resume, data, file.filename or '')
    finally:
        await file.close()


@app.post('/identify')
def identify_endpoint(body: TextRequest):
    return identify(app.state.nlp, body.text, body.criteria.model_dump())


@app.post('/compare')
def compare_endpoint(body: TextRequest):
    return semantic(app.state.model, app.state.nlp, body.text, body.criteria.job_description)


@app.post('/score')
def score_endpoint(body: ScoreRequest):
    result = weighted_score(body.components, body.weights)
    result['model'] = 'sentence-transformers/all-MiniLM-L6-v2'
    result['algorithm_version'] = '1.0.0'
    return result
