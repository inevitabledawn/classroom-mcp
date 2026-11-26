"""Bind an existing Keycloak user to an existing isolated worker, without rebinding."""
import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import urllib.parse


def binding(tenant, subject, worker, routes):
    if not re.fullmatch(r'[a-z][a-z0-9]{0,19}', tenant) or not re.fullmatch(r'[a-zA-Z0-9-]{1,128}', subject):
        raise ValueError('invalid_binding')
    port = int(worker['CLASSROOM_PORT'])
    if not 47231 <= port <= 47233:
        raise ValueError('invalid_worker_port')
    gateway = port + 100
    if subject in routes and routes[subject] != gateway:
        raise ValueError('subject_already_bound')
    if any(other != subject and value == gateway for other, value in routes.items()):
        raise ValueError('worker_already_bound')
    return {**routes, subject: gateway}


def atomic(path, text, mode):
    fd, temporary = tempfile.mkstemp(dir=path.parent)
    try:
        os.fchmod(fd, mode)
        with os.fdopen(fd, 'w') as out:
            out.write(text)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def main():
    if os.getuid() != 0 or len(sys.argv) != 3:
        raise ValueError('usage: sudo bind-user.py TENANT EXISTING_KEYCLOAK_USERNAME')
    tenant, username = sys.argv[1:]
    if not re.fullmatch(r'[a-z][a-z0-9]{0,19}', tenant):
        raise ValueError('invalid_tenant')
    from keycloak_admin import api
    users = api('GET', '/users?exact=true&username=' + urllib.parse.quote(username, safe=''))
    if len(users) != 1 or not users[0].get('enabled'):
        raise ValueError('enabled_user_required')
    subject = users[0]['id']
    directory = Path('/etc/classroom')
    with (directory / 'bindings.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        worker = dict(line.split('=', 1) for line in (directory / f'{tenant}.env').read_text().splitlines() if '=' in line)
        routes_path = directory / 'routes.json'
        routes = json.loads(routes_path.read_text()) if routes_path.exists() else {}
        routes = binding(tenant, subject, worker, routes)
        config_path = directory / f'{tenant}-oauth.env'
        if config_path.exists():
            old = dict(line.split('=', 1) for line in config_path.read_text().splitlines() if '=' in line)
            if old.get('CLASSROOM_SUBJECT') != subject:
                raise ValueError('worker_already_bound')
        resource = 'https://classroom.example.com/mcp'
        issuer = 'https://classroom.example.com/auth/realms/classroom'
        atomic(config_path, f'CLASSROOM_REMOTE_PORT={routes[subject]}\nCLASSROOM_RESOURCE={resource}\nCLASSROOM_ISSUER={issuer}\nCLASSROOM_JWKS={issuer}/protocol/openid-connect/certs\nCLASSROOM_SUBJECT={subject}\n', 0o600)
        subprocess.run(['systemctl', 'enable', '--now', f'classroom-mcp@{tenant}'], check=True)
        subprocess.run(['systemctl', 'restart', f'classroom-mcp@{tenant}'], check=True)
        atomic(routes_path, json.dumps(routes) + '\n', 0o644)
        subprocess.run(['systemctl', 'restart', 'classroom-router'], check=True)
    print('Bound isolated worker. Connect using https://classroom.example.com/mcp; Google sign-in is separate.')


if __name__ == '__main__':
    os.umask(0o077)
    main()
