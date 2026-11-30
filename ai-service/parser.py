"""Bounded, in-memory parsing. No OCR or third-party document services."""
from io import BytesIO
from zipfile import ZipFile, BadZipFile
import re
import pymupdf
from docx import Document

MAX_BYTES = 8 * 1024 * 1024
MAX_TEXT = 60000


def extract_resume(data: bytes, filename: str) -> dict:
    if not data or len(data) > MAX_BYTES:
        raise ValueError('Choose a non-empty resume up to 8 MiB.')
    extension = filename.lower().rsplit('.', 1)[-1]
    warnings = []
    try:
        if extension == 'pdf':
            if not data.startswith(b'%PDF-'):
                raise ValueError('File contents do not match PDF format.')
            with pymupdf.open(stream=data, filetype='pdf') as doc:
                if doc.needs_pass:
                    raise ValueError('Password-protected PDFs are not supported.')
                if not 1 <= len(doc) <= 50:
                    raise ValueError('Resumes must contain between 1 and 50 pages.')
                pages = [page.get_text('text', sort=True) for page in doc]
                blank = sum(len(re.sub(r'\s', '', text)) < 20 for text in pages)
                if blank:
                    warnings.append(f'{blank} page(s) contain little or no extractable text; OCR is not configured.')
                text = '\n'.join(pages)
                if len(re.sub(r'\s', '', text)) < 30:
                    raise ValueError('This PDF is scanned or has no usable text. OCR is not configured; upload a text-based PDF or DOCX.')
        elif extension == 'docx':
            with ZipFile(BytesIO(data)) as archive:
                infos = archive.infolist()
                if len(infos) > 2000 or sum(i.file_size for i in infos) > 32 * 1024 * 1024:
                    raise ValueError('The DOCX expands beyond the allowed size.')
                if 'word/document.xml' not in archive.namelist() or any('vbaproject' in i.filename.lower() for i in infos):
                    raise ValueError('Choose a standard DOCX without macros.')
            document = Document(BytesIO(data))
            text = '\n'.join([p.text for p in document.paragraphs] +
                             [' '.join(cell.text for cell in row.cells) for table in document.tables for row in table.rows])
        else:
            raise ValueError('Only PDF and DOCX resumes are supported.')
    except ValueError:
        raise
    except (BadZipFile, Exception) as error:
        raise ValueError('The resume is corrupted or cannot be read. Upload a valid PDF or DOCX.') from error
    text = text.replace('\x00', '').strip()
    if len(text) < 30:
        raise ValueError('The resume contains insufficient readable text.')
    if len(text) > MAX_TEXT:
        raise ValueError('Resume text exceeds 60,000 characters. Upload a shorter resume.')
    return {'text': text, 'warnings': warnings}
