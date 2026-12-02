import re
from datetime import date
import numpy as np
from sklearn.metrics.pairwise import cosine_similarity
from spacy.matcher import PhraseMatcher
from skills import extract_skills

PERSONAL = re.compile(r'\b(date of birth|dob|birth|gender|marital|religion|caste|nationality|citizenship|ethnicity|race|disability|pregnan|sexual orientation|father|mother|spouse|aadhar|aadhaar|passport|age\s*[:\d]|address|hobbies)\b', re.I)
HEADINGS = re.compile(r'^(?:professional )?(skills|technical skills|experience|work experience|employment|professional experience|projects|project experience|education(?:al)?(?: background| qualifications?| details)?|academic(?:s| background| qualifications?| details)?|qualifications|summary|professional summary|certifications)\s*[:\-]?$', re.I)


def professional_text(nlp, text, *, resume_header=True):
    """Drop personal-detail lines, contact details and detected names before embeddings."""
    lines = [line.strip() for line in text.splitlines() if line.strip() and not PERSONAL.search(line)]
    start = next((i for i, line in enumerate(lines) if HEADINGS.match(line)), None)
    if resume_header and start is not None:
        lines = lines[start:]
    elif resume_header:
        # No headings: exclude the contact/name header, if any, conservatively.
        lines = [line for line in lines if len(line.split()) >= 5 or re.search(r'\b(java|python|react|skills|experience|developer|degree|bachelor|master)\b', line, re.I)]
    clean = re.sub(r'\b[\w.+-]+@[\w.-]+\.[A-Za-z]+\b|https?://\S+|(?:\+?\d[\s()-]*){10,}', ' ', '\n'.join(lines))
    doc = nlp(clean)
    for ent in reversed(doc.ents):
        if ent.label_ == 'PERSON':
            clean = clean[:ent.start_char] + ' ' + clean[ent.end_char:]
    return clean.strip()


def sections(text, heading):
    active = False
    selected = []
    for line in text.splitlines():
        if HEADINGS.match(line.strip()):
            active = bool(re.search(heading, line, re.I))
        elif active and line.strip():
            selected.append(line.strip())
    return selected


def experience(text, requirement, identified):
    lines = sections(text, 'experience|employment')
    evidence = []
    years = None
    # Only explicit work-experience duration; never sum project durations or education dates.
    for line in lines + sections(text, 'summary'):
        match = re.search(r'\b(\d{1,2}(?:\.\d+)?)\+?\s*(years?|months?)\s+(?:of\s+)?(?:professional\s+|work\s+|relevant\s+)?experience\b', line, re.I)
        if match:
            value = float(match[1]) / (12 if match[2].lower().startswith('month') else 1)
            if value <= 60:
                years = max(years or 0, value)
                evidence.append(line[:350])
    relevant = any(skill.casefold() in '\n'.join(lines).casefold() for skill in identified)
    if requirement is None:
        status, score = 'Not Configured', None
    elif requirement == 0:
        status, score = 'Known', 100.0
    elif years is None or not relevant:
        status, score = 'Unknown', None
    else:
        status, score = 'Known', min(100, years / requirement * 100)
    return {'score': score, 'status': status, 'years': years, 'required_years': requirement,
            'evidence': evidence[:5], 'work_experience': lines[:12],
            'explanation': 'Uses explicit self-reported work-experience duration only, with a required-skill mention in the work section. Relevance and duration require HR verification; dates and projects are not converted into invented years.'}


DEGREES = {
    'bachelor': ['bachelor', 'bachelors', "bachelor's", 'b.tech', 'btech', 'b.e.', 'b.e', 'bsc', 'b.sc', 'bca', 'bcom', 'b.com'],
    'master': ['master', 'masters', "master's", 'm.tech', 'mtech', 'msc', 'm.sc', 'mca', 'mba', 'mcom'],
    'diploma': ['diploma'], 'doctorate': ['phd', 'ph.d', 'doctorate'],
}


def education(nlp, text, requirements):
    # Education must not pass through PERSON NER: short degree names can be
    # mistaken for names. Accept explicit qualifications even without a heading.
    degree_aliases = {
        'bachelor of engineering': [r'\bb\s*\.?\s*e\s*\.(?=\s|$)', r'\bb\s*\.\s*e\b', r'\bbachelor(?:s|\x27s)?\s+(?:of|in)\s+engineering\b'],
        'bachelor of technology': [r'\bb\s*\.?\s*tech\b', r'\bbachelor(?:s|\x27s)?\s+(?:of|in)\s+technology\b'],
        'bachelor of science': [r'\bb\s*\.?\s*sc\b', r'\bbachelor(?:s|\x27s)?\s+(?:of|in)\s+science\b'],
        'bachelor of computer applications': [r'\bb\.?c\.?a\b', r'\bbachelor(?:s|\x27s)?\s+(?:of|in)\s+computer\s+applications?\b'],
        'master of computer applications': [r'\bm\.?c\.?a\b', r'\bmaster(?:s|\x27s)?\s+(?:of|in)\s+computer\s+applications?\b'],
        'master of science': [r'\bm\s*\.?\s*sc\b'],
        'master of technology': [r'\bm\s*\.?\s*tech\b'],
        'master of business administration': [r'\bm\.?b\.?a\b'],
    }
    def normalize(value):
        value = re.sub(r'\bbachelor(?:s|\x27s)?\s+(?:of|in)\s+computer science\b', 'bachelor of science computer science', value, flags=re.I)
        value = re.sub(r'\bmaster(?:s|\x27s)?\s+(?:of|in)\s+computer science\b', 'master of science computer science', value, flags=re.I)
        for canonical, patterns in degree_aliases.items():
            for pattern in patterns:
                value = re.sub(pattern, canonical, value, flags=re.I)
        value = re.sub(r'\bcs\b', 'computer science', value, flags=re.I)
        return ' '.join(re.findall(r'\w+', value.lower()))
    safe_lines = [line.strip() for line in text.splitlines() if not PERSONAL.search(line)]
    lines = sections('\n'.join(safe_lines), 'education|qualification|academic')
    degree_line = re.compile(r'\b(bachelor|master|diploma|doctorate|phd)\b', re.I)
    lines = list(dict.fromkeys(lines + [line for line in safe_lines if degree_line.search(normalize(line))]))
    matcher = PhraseMatcher(nlp.vocab, attr='LOWER')
    for name, aliases in DEGREES.items():
        matcher.add(name, [nlp.make_doc(alias) for alias in aliases])
    doc = nlp.make_doc(normalize('\n'.join(lines)))
    detected = sorted({nlp.vocab.strings[m[0]] for m in matcher(doc)})
    matched = []
    partial_score = 0
    for requirement in requirements:
        key = requirement.strip().lower()
        alternatives = re.split(r'\s*/\s*|\s+or\s+', requirement, flags=re.I)
        # Do not turn a shorthand suffix (e.g. BSc CS/CS) into an
        # unconstrained subject-only alternative.
        if len(alternatives) > 1 and degree_line.search(normalize(alternatives[0])):
            alternatives = [part for part in alternatives if degree_line.search(normalize(part))]
        aliases = DEGREES.get(key, alternatives)
        criterion = PhraseMatcher(nlp.vocab, attr='LOWER')
        criterion.add('criterion', [nlp.make_doc(normalize(alias)) for alias in aliases])
        if criterion(doc):
            matched.append(requirement)
        else:
            # Compare a degree and its specialization within the same entry.
            for alternative in alternatives:
                target = normalize(alternative)
                for degree in degree_aliases:
                    if not target.startswith(degree + ' '):
                        continue
                    subjects = set(target[len(degree):].split()) - {'in', 'of', 'and', 'with'}
                    for line in lines:
                        evidence = normalize(line)
                        if re.search(r'\b' + degree + r'\b', evidence) and subjects:
                            coverage = len(subjects.intersection(evidence.split())) / len(subjects)
                            partial_score = max(partial_score, 50 + 40 * coverage)
    status = 'Not Configured' if not requirements else 'Unknown' if not lines or not detected and not matched else 'Known'
    score = None if status != 'Known' else (100 if matched else partial_score)
    return {'score': score, 'status': status, 'detected': detected, 'evidence': lines[:8], 'requirements': requirements,
            'matched': matched, 'explanation': 'Equivalent degree phrases match fully. For a specialized qualification, the same degree earns 50%, plus up to 40 percentage points for matching subject words in the same entry.'}


def identify(nlp, text, criteria):
    clean = professional_text(nlp, text)
    if len(clean) < 20:
        raise ValueError('No sufficient professional information was detected after excluding personal details.')
    skill_result = extract_skills(nlp, clean, criteria['required_skills'])
    return {'skills': skill_result, 'experience': experience(clean, criteria.get('experience_years'), skill_result['matched'] + skill_result['partial']),
            'education': education(nlp, text, criteria.get('education_requirements', [])),
            'project_analysis': {'evidence': sections(clean, 'project')[:12], 'explanation': 'Extracted project descriptions; not counted as employment years.'},
            'professional_text': clean,
            'warnings': [] if skill_result['identified'] else ['No configured technical skill phrases were detected. HR should review the original resume.']}


def semantic(model, nlp, text, description):
    # The worker passes the professional text already cleaned by identify().
    resume = text.strip()
    job = professional_text(nlp, description, resume_header=False)
    if len(job) < 20 or len(resume) < 20:
        raise ValueError('A meaningful professional resume and job description are required.')
    # Token-sized chunks prevent MiniLM silently truncating a long resume to its first 256 tokens.
    def chunks(value):
        tokens = model.tokenizer.encode(value, add_special_tokens=False)
        passages = []
        for offset in range(0, len(tokens), 64):
            passages.append(model.tokenizer.decode(tokens[offset:offset + 96]))
            if offset + 96 >= len(tokens) or len(passages) == 100:
                break
        return passages
    r, j = chunks(resume), chunks(job)
    re = model.encode(r, normalize_embeddings=True, show_progress_bar=False)
    je = model.encode(j, normalize_embeddings=True, show_progress_bar=False)
    # Mean over job chunks of the best matching resume chunk; no skills score folded into this component.
    score = float(np.clip(cosine_similarity(je, re).max(axis=1).mean(), 0, 1) * 100)
    return {'score': round(score, 4), 'status': 'Known', 'resume_chunks': len(r), 'job_chunks': len(j),
            'explanation': 'Cosine alignment of locally embedded professional text chunks. This is one component, not the final score or a hiring probability.'}
