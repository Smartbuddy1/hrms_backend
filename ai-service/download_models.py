"""Explicit one-time model provisioning. Never called on an upload request."""
from pathlib import Path
from sentence_transformers import SentenceTransformer

target = Path(__file__).resolve().parent / 'models' / 'all-MiniLM-L6-v2'
if (target / 'modules.json').exists():
    SentenceTransformer(str(target), local_files_only=True)
    print('Local MiniLM model already exists and loads successfully.')
else:
    model = SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2', device='cpu')
    model.save(str(target))
    print('MiniLM downloaded and saved locally. Subsequent service starts use local files only.')
