import math
import numpy as np

DEFAULT_WEIGHTS = {'semantic': 0.40, 'skills': 0.35, 'experience': 0.15, 'education': 0.10}


def weighted_score(components, weights=None):
    weights = DEFAULT_WEIGHTS if weights is None else weights
    if set(weights) != set(DEFAULT_WEIGHTS) or any(not isinstance(v, (float, int)) or isinstance(v, bool) or not math.isfinite(v) or v < 0 for v in weights.values()) or not math.isclose(sum(weights.values()), 1, abs_tol=0.00001):
        raise ValueError('Weights must include semantic, skills, experience and education and sum to 1.')
    active = {}
    for name in DEFAULT_WEIGHTS:
        component = components[name]
        score = component.get('score')
        if score is not None:
            if isinstance(score, bool) or not isinstance(score, (float, int)) or not math.isfinite(score) or not 0 <= score <= 100:
                raise ValueError('Component scores must be between 0 and 100.')
            active[name] = weights[name]
    coverage = sum(active.values())
    if coverage <= 0:
        raise ValueError('No configured, measurable scoring components are available.')
    effective = {name: active.get(name, 0) / coverage for name in weights}
    total = float(np.sum([components[name]['score'] * effective[name] for name in active]))
    breakdown = {name: {**components[name], 'configured_weight': weights[name], 'effective_weight': effective[name],
                        'contribution': round((components[name].get('score') or 0) * effective[name], 2)} for name in weights}
    return {'final_score': round(total, 2), 'breakdown': breakdown, 'coverage_percent': round(coverage * 100, 2),
            'provisional': any(c.get('status') == 'Unknown' for c in components.values()),
            'analysis_summary': 'Indicative job-criteria alignment, not a hiring probability. Unknown and unconfigured components are excluded and remaining weights are normalized. HR must verify the evidence and make the decision.'}
