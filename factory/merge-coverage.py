#!/usr/bin/env python3
"""Resolve a merge conflict in factory/coverage.tsv row by row.

Rows are keyed by requirement id. A row changed on one side wins. A row changed on both sides
to different values is reported and the incoming side is kept.
Usage, during a conflicted merge: python3 factory/merge-coverage.py
"""
import subprocess, sys

PATH = 'factory/coverage.tsv'

def show(rev):
    text = subprocess.run(['git', 'show', f'{rev}:{PATH}'], capture_output=True, text=True, check=True).stdout
    lines = text.rstrip('\n').split('\n')
    return lines[0], {line.split('\t', 1)[0]: line for line in lines[1:]}, [line.split('\t', 1)[0] for line in lines[1:]]

base_rev = subprocess.run(['git', 'merge-base', 'HEAD', 'MERGE_HEAD'], capture_output=True, text=True, check=True).stdout.strip()
header, base, _ = show(base_rev)
_, ours, order = show('HEAD')
_, theirs, _ = show('MERGE_HEAD')

out, both = [header], []
for key in order:
    b, o, t = base.get(key), ours[key], theirs.get(key, ours[key])
    if o == t or t == b:
        out.append(o)
    elif o == b:
        out.append(t)
    else:
        both.append(key)
        out.append(t)
open(PATH, 'w').write('\n'.join(out) + '\n')
print(f'merged {len(order)} rows; changed on both sides, incoming kept: {", ".join(both) or "none"}')
