#!/usr/bin/env python3
"""Regenerate the fixed score-aligned listening clips for the rating page."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CASES = ROOT / 'case-study' / 'cases.json'
CATALOG = ROOT / 'study-data.json'


def main() -> None:
    manifest = json.loads(CASES.read_text(encoding='utf-8'))
    catalog = json.loads(CATALOG.read_text(encoding='utf-8'))
    works = {
        f"{work['corpus']}/{work['rank']:02}": work
        for work in catalog['works']
    }

    for case in manifest['works']:
        key = f"{case['corpus']}/{case['rank']:02}"
        work = works[key]
        for method, clip in case['clips'].items():
            if 'midi' in clip:
                continue
            output = ROOT / clip['audio']
            output.parent.mkdir(parents=True, exist_ok=True)
            source = ROOT / work['audio'][method]
            subprocess.run([
                'ffmpeg', '-nostdin', '-hide_banner', '-loglevel', 'error', '-y',
                '-ss', str(clip['start']), '-i', str(source), '-t', str(clip['duration']),
                '-vn', '-codec:a', 'libmp3lame', '-q:a', '4', str(output),
            ], check=True)


if __name__ == '__main__':
    main()
