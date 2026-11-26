"""Write non-secret per-gateway resource snapshots independently of browser workers."""
import datetime
import json
import os
from pathlib import Path
import re
import subprocess

OUTPUT = Path('/run/classroom-memory')


def number(value):
    try:
        n = int(value)
        return n if 0 <= n < 2**53 else None
    except (ValueError, TypeError):
        return None


def report(properties, previous, observed_at, oom_at=None):
    current = number(properties.get('MemoryCurrent'))
    limit = number(properties.get('MemoryMax'))
    ratio = current / limit if current is not None and limit else None
    return {'observedAt': observed_at, 'state': properties.get('ActiveState', 'unknown'),
            'result': properties.get('Result', 'unknown'), 'usedBytes': current, 'limitBytes': limit,
            'percent': round(ratio * 100, 1) if ratio is not None else None,
            'pressure': 'unknown' if ratio is None else 'critical' if ratio >= .95 else 'warning' if ratio >= .85 else 'normal',
            'lastOomAt': oom_at or previous.get('lastOomAt')}


def main():
    OUTPUT.mkdir(mode=0o755, exist_ok=True)
    for config in Path('/etc/classroom').glob('*.env'):
        tenant = config.stem
        if not re.fullmatch(r'[a-z][a-z0-9]{0,19}', tenant):
            continue
        env = dict(line.split('=', 1) for line in config.read_text().splitlines() if '=' in line)
        port = number(env.get('CLASSROOM_PORT'))
        if port not in (47231, 47232, 47233):
            continue
        unit = f'classroom@{tenant}.service'
        output = subprocess.check_output(['systemctl', 'show', unit, '--property=ActiveState,Result,MemoryCurrent,MemoryMax'], text=True, timeout=5)
        properties = dict(line.split('=', 1) for line in output.splitlines() if '=' in line)
        target = OUTPUT / f'{port + 100}.json'
        try:
            previous = json.loads(target.read_text())
        except (OSError, ValueError):
            previous = {}
        # systemd Result can be overwritten by a failed restart; retain the OOM event timestamp.
        logs = subprocess.check_output(['journalctl', '-u', unit, '--since=-10min', '-n', '100', '-o', 'json', '--no-pager'], text=True, timeout=5)
        oom_at = None
        for line in logs.splitlines():
            entry = json.loads(line)
            message = entry.get('MESSAGE', '')
            if 'killed by the OOM killer' in message or "result 'oom-kill'" in message:
                oom_at = datetime.datetime.fromtimestamp(int(entry['__REALTIME_TIMESTAMP']) / 1e6, datetime.timezone.utc).isoformat()
        value = report(properties, previous, datetime.datetime.now(datetime.timezone.utc).isoformat(), oom_at)
        temporary = target.with_suffix('.tmp')
        temporary.write_text(json.dumps(value) + '\n')
        temporary.chmod(0o644)
        os.replace(temporary, target)


if __name__ == '__main__':
    main()
