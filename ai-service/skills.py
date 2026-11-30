import json
import re
from pathlib import Path
from spacy.matcher import PhraseMatcher

DICTIONARY = json.loads(Path(__file__).with_name('skills.json').read_text(encoding='utf-8'))


def canonical(value):
    clean = value.strip().casefold()
    return next((name for name, aliases in DICTIONARY.items() if clean == name.casefold() or clean in aliases), value.strip())


def extract_skills(nlp, text, required):
    names = list(dict.fromkeys(canonical(item) for item in required))
    dictionary = {**DICTIONARY, **{name: DICTIONARY.get(name, [name]) for name in names}}
    matcher = PhraseMatcher(nlp.vocab, attr='LOWER')
    for name, aliases in dictionary.items():
        matcher.add(name, [nlp.make_doc(alias) for alias in aliases])
    doc = nlp.make_doc(text)
    found, introductory = set(), set()
    for match_id, start, end in matcher(doc):
        name = nlp.vocab.strings[match_id]
        line_start = text.rfind('\n', 0, doc[start].idx) + 1
        context = text[max(line_start, doc[start].idx - 65):doc[end - 1].idx + len(doc[end - 1])]
        if re.search(r'\b(no|without|not familiar with|never used)\s+(?:experience (?:in|with)\s+)?' + re.escape(doc[start:end].text), context, re.I):
            continue
        if re.search(r'\b(basic|beginner|learning|introductory|familiarity)\b', context, re.I):
            introductory.add(name)
        else:
            found.add(name)
    introductory -= found
    matched = [name for name in names if name in found]
    partial = [name for name in names if name in introductory]
    missing = [name for name in names if name not in found | introductory]
    score = 100 * (len(matched) + 0.5 * len(partial)) / len(names) if names else None
    return {'score': score, 'status': 'Known' if names else 'Not Configured',
            'matched': matched, 'partial': partial, 'missing': missing,
            'identified': sorted(found | introductory),
            'explanation': 'Exact normalized phrase matches receive full credit; explicit introductory mentions receive half credit. Mentions are not verified proficiency.'}
