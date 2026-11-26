"""Local operator-only Keycloak admin client. Never log credentials or tokens."""
import json
import os
import urllib.request
import urllib.parse

assert os.getuid() == 0
env = dict(line.rstrip().split('=', 1) for line in open('/etc/classroom/keycloak.env') if '=' in line)
base = 'http://127.0.0.1:8180/auth'
form = urllib.parse.urlencode({'grant_type': 'password', 'client_id': 'admin-cli',
    'username': env['KC_BOOTSTRAP_ADMIN_USERNAME'], 'password': env['KC_BOOTSTRAP_ADMIN_PASSWORD']}).encode()
with urllib.request.urlopen(urllib.request.Request(base + '/realms/master/protocol/openid-connect/token', data=form), timeout=15) as response:
    token = json.load(response)['access_token']

def api(method, path, data=None):
    request = urllib.request.Request(base + '/admin/realms/classroom' + path,
        data=json.dumps(data).encode() if data is not None else None, method=method,
        headers={'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json'})
    with urllib.request.urlopen(request, timeout=15) as response:
        body = response.read()
        return json.loads(body) if body else None
