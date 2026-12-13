"""Summarize the strict intake audit without publishing individual records."""
import argparse
import os
from pathlib import Path

from audit_season_intake import ROOT, audit

# The downloader pins complete CPBL regular-season archives.
EXPECTED_GAMES = {2024: 360, 2025: 360, 2026: 360}


def report(root):
    result = audit(root, EXPECTED_GAMES)
    errors = len(result['errors'])
    valid_counts = all(row['games'] == EXPECTED_GAMES[row['season']]
                       for row in result['seasons'])
    unresolved = sum(sum(row['unresolved_pa_names'].values()) for row in result['seasons'])
    passed = result['structural_passed'] and valid_counts and not unresolved
    lines = [
        '## Public data audit',
        '',
        f"**Result** {('Passed' if passed else 'Findings require review')}",
        '',
        '| Season | Game files | Parsed games | Expected games | Plate appearances | Pitches |',
        '| --- | ---: | ---: | ---: | ---: | ---: |',
    ]
    for row in result['seasons']:
        lines.append(f"| {row['season']} | {row['files']} | {row['games']} | "
                     f"{EXPECTED_GAMES[row['season']]} | {row['plate_appearances']} | {row['pitches']} |")
    invalid_velocity = sum(row['invalid_pitch_values'].get('velocity', 0)
                           for row in result['seasons'])
    lines.extend([
        '',
        f'- Structural errors: {errors}',
        f'- Invalid pitch velocities: {invalid_velocity}',
        f'- Unresolved plate-appearance player names: {unresolved}',
        f"- Season game counts match: {'yes' if valid_counts else 'no'}",
        '',
        'Scope: Rebas regular-season intake. Model and publication validation are separate.',
    ])
    return '\n'.join(lines) + '\n', passed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', type=Path, default=ROOT / 'data' / 'rebas')
    args = parser.parse_args()
    summary, passed = report(args.root)
    print(summary, end='')
    if path := os.environ.get('GITHUB_STEP_SUMMARY'):
        with Path(path).open('a', encoding='utf-8') as stream:
            stream.write(summary)
    return 0 if passed else 1


if __name__ == '__main__':
    raise SystemExit(main())
