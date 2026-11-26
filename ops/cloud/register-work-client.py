"""Manual pilot registration for one verified OpenAI native client document."""
import json
import re
import sys
import urllib.parse
import urllib.request

def require(condition):
    if not condition:
        raise ValueError("invalid_openai_client_metadata")

client_id = sys.argv[1]
require(re.fullmatch(r'https://chatgpt\.com/oauth/codex/(?:[A-Za-z0-9_-]+/)?client\.json', client_id))
with urllib.request.urlopen(client_id, timeout=15) as response:
    require(response.geturl() == client_id)
    raw = response.read(16385)
    require(len(raw) <= 16384)
    metadata = json.loads(raw)
require(metadata['client_id'] == client_id)
require(metadata['token_endpoint_auth_method'] == 'none')
require(set(metadata['grant_types']) == {'authorization_code', 'refresh_token'})
redirects = metadata['redirect_uris']
require(1 <= len(redirects) <= 4)
for redirect in redirects:
    require(re.fullmatch(r'http://(?:127\.0\.0\.1|localhost)/callback(?:/[A-Za-z0-9_-]+)?', redirect))
from keycloak_admin import api
if not api('GET', '/clients?clientId=' + urllib.parse.quote(client_id, safe='')):
    api('POST', '/clients', {'clientId': client_id, 'name': 'OpenAI Work pilot', 'enabled': True,
        'protocol': 'openid-connect', 'publicClient': True, 'standardFlowEnabled': True,
        'directAccessGrantsEnabled': False, 'implicitFlowEnabled': False, 'serviceAccountsEnabled': False,
        'redirectUris': redirects, 'attributes': {'pkce.code.challenge.method': 'S256'},
        'defaultClientScopes': ['basic'], 'optionalClientScopes': ['classroom'],
        'protocolMappers': [{'name': 'classroom-resource', 'protocol': 'openid-connect',
            'protocolMapper': 'oidc-audience-mapper', 'config': {'included.client.audience': 'classroom-api',
                'access.token.claim': 'true', 'id.token.claim': 'false'}}]})
print('Registered one verified OpenAI native client with PKCE; no tokens emitted.')
