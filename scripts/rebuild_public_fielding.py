"""Rebuild only optional 2026 defensive plans from public pre-game history.

Use a clean public-data directory. Outputs go to a new directory for review.
This does not retrain the published models or change candidate eligibility.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'src'))
os.environ.setdefault('BASEBALL_RUNTIME_CONFIG', str(ROOT / 'config/site-2026.json'))

from engine import situation
from load import DATA
from roster import fielding_rearrangement
from runtime_config import settings
from source_registry import fielding_registry


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rebuild(day):
    index = json.loads((day / 'index.json').read_bytes())
    date = index['date']
    if day.name != 'day-' + date or not date.startswith('2026-'):
        raise ValueError(f'Unexpected replay date in {day}')
    sources = fielding_registry(date)[1]['source_hashes']
    if set(sources) != {'ldkrsi:2023', 'ldkrsi:2024'}:
        raise ValueError('Use public 2023 and 2024 fielding files only')
    counts = dict(unknown_pas=0, unknown_late_pas=0, pas_with_plan=0,
                  late_pas_with_plan=0, candidate_plans=0)
    plans = {}
    for pid, filename in index['files'].items():
        path = day / filename
        if path.parent != day or filename != pid + '.json' or digest(path) != index['sha256'][pid]:
            raise ValueError(f'Invalid replay file for {pid}')
        bundle = json.loads(path.read_bytes())
        if bundle['date'] != date or bundle['batch_id'] != index['batch_id'] or bundle['pa_id'] != pid:
            raise ValueError(f'Replay mismatch at {pid}')
        candidates = [c for c in bundle['ph']['candidates'] if c['角色'] == '代打']
        if any(c['守備'] in ('ok', 'warn') for c in candidates):
            continue
        state = situation(pid)
        if str(state['row']['date'].date()) != date:
            raise ValueError(f'Source date mismatch at {pid}')
        late = int(state['row']['inning']) >= 6
        counts['unknown_pas'] += 1
        counts['unknown_late_pas'] += int(late)
        for candidate in candidates:
            if candidate['守備'] != 'unknown':
                continue
            name = candidate['球員']
            plan = fielding_rearrangement(state['positions'], state['due'], name, date)
            if plan:
                plans.setdefault(pid, {})[name] = plan
        if pid in plans:
            counts['pas_with_plan'] += 1
            counts['late_pas_with_plan'] += int(late)
            counts['candidate_plans'] += len(plans[pid])
    return dict(schema_version=1, training_version=index['training_version'],
                engine_contract=index['engine_contract'], batch_id=index['batch_id'],
                date=date, status='conditional_only',
                source='2023–2024 ldkrsi fielding history; cutoff-safe catcher pitch history',
                source_hashes=sources, replay_index_sha256=digest(day / 'index.json'),
                counts=counts, plans=plans)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, type=Path)
    args = parser.parse_args()
    if settings().season != 2026 or (Path(DATA) / 'cpbl/positions_2025.csv').exists():
        parser.error('Use the 2026 site configuration and a separate public-only data directory')
    replay = ROOT / 'docs/data/replay'
    days = sorted(replay.glob('day-*/index.json'))
    if not days:
        raise ValueError('No published replay indexes')
    args.out.mkdir(parents=True, exist_ok=False)
    for path in days:
        result = rebuild(path.parent)
        dest = args.out / path.parent.name / 'fielding-plans.json'
        dest.parent.mkdir()
        dest.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        print(result['date'], result['counts'], flush=True)


if __name__ == '__main__':
    main()
