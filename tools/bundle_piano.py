"""Pack stereo FLACs in 12 cacheable chunks. Pass layout, FLAC directory, destination, and optionally --mixed."""
from pathlib import Path
import argparse
import json
import hashlib

def bundle(layout, source, dest, mixed):
    dest.mkdir(parents=True, exist_ok=True)
    chunks = []
    for group in range(12):
        block = bytearray()
        lengths = []
        def add(path):
            data = path.read_bytes()
            lengths.append(len(data))
            block.extend(data)
        if not group:
            add(layout)
        for i in range(group * 40, group * 40 + 40):
            for suffix in (('-0','-1') if mixed else ('',)):
                add(source / f'{i}{suffix}.flac')
        name = hashlib.sha256(block).hexdigest()[:16]+'.bin'
        (dest / name).write_bytes(block)
        chunks.append(dict(name=name, size=len(block), lengths=lengths))
    (dest/'index.json').write_text(json.dumps(chunks))
    print(dest, sum(x['size'] for x in chunks))

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ('layout','source','dest'):
        parser.add_argument(arg, type=Path)
    parser.add_argument('--mixed',action='store_true')
    bundle(**vars(parser.parse_args()))
