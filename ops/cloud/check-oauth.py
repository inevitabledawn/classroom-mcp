"""Real issuer-token smoke check; creates and removes a disposable service client."""
import json
import secrets
import urllib.error
import urllib.parse
import urllib.request
import keycloak_admin as setup

client_id = 'isolation-check-' + secrets.token_hex(6)
secret = secrets.token_urlsafe(32)
setup.api('POST', '/clients', {'clientId': client_id, 'secret': secret, 'enabled': True,
    'protocol': 'openid-connect', 'publicClient': False, 'serviceAccountsEnabled': True,
    'standardFlowEnabled': False, 'directAccessGrantsEnabled': False,
    'defaultClientScopes': ['basic', 'classroom']})
client = setup.api('GET', '/clients?clientId=' + client_id)[0]
try:
    body = urllib.parse.urlencode({'grant_type': 'client_credentials', 'client_id': client_id, 'client_secret': secret}).encode()
    with urllib.request.urlopen(urllib.request.Request(setup.base + '/realms/classroom/protocol/openid-connect/token', data=body), timeout=15) as response:
        token = json.load(response)['access_token']
    for value, expected in [('invalid-token', 401), (token, 403)]:
        request = urllib.request.Request('https://classroom.example.com/mcp', headers={'Authorization': 'Bearer ' + value})
        try:
            urllib.request.urlopen(request, timeout=15)
            raise AssertionError('unauthorized_token_accepted')
        except urllib.error.HTTPError as error:
            assert error.code == expected, (error.code, expected)
    print('Verified HTTPS, forged-token rejection and real Keycloak wrong-subject rejection.')
finally:
    setup.api('DELETE', '/clients/' + client['id'])
