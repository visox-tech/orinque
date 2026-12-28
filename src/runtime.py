# SPDX-License-Identifier: AGPL-3.0-or-later
"""Read-only probe. Never return command lines, conversation text or environment dumps."""
import json
import sqlite3
import sys
import time
from pathlib import Path

import psutil


def inspect(home, ids):
    rows = {}
    with sqlite3.connect((home / 'state.db').as_uri() + '?mode=ro', uri=True, timeout=1) as db:
        for sid in ids:
            row = db.execute('SELECT id FROM sessions WHERE id=?', (sid,)).fetchone()
            if row:
                active = db.execute('SELECT 1 FROM session_turn_leases WHERE conversation_id=? AND expires_at>?',
                                    (sid, time.time())).fetchone()
                rows[sid] = {'busy': bool(active)}
    for proc in psutil.process_iter(['name']):
        if (proc.info['name'] or '').lower() not in ('hermes.exe', 'hermes'):
            continue
        try:
            args = proc.cmdline()
            for flag, sid in zip(args, args[1:]):
                if flag not in ('--resume', '-r', '--continue', '-c') or sid not in rows:
                    continue
                handle = proc.environ().get('ORCA_TERMINAL_HANDLE', '')
                if handle.startswith('term_'):
                    rows[sid]['terminal'] = handle
                else:
                    rows[sid]['unbound'] = True
        except psutil.NoSuchProcess:
            continue
    return rows


if __name__ == '__main__':
    print(json.dumps(inspect(Path(sys.argv[1]), json.loads(sys.stdin.readline()))))
