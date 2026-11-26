"""Configure the private pilot's OAuth client policy without printing credentials."""
import json
import os
import secrets
from pathlib import Path
import urllib.request
import urllib.parse

from keycloak_admin import api

resource = 'https://classroom.example.com/mcp'
if not api('GET', '/clients?clientId=classroom-api'):
    api('POST', '/clients', {'clientId': 'classroom-api', 'enabled': True, 'bearerOnly': True,
        'protocol': 'openid-connect', 'attributes': {'resource_url': resource}})
scopes = api('GET', '/client-scopes')
if not any(scope['name'] == 'classroom' for scope in scopes):
    api('POST', '/client-scopes', {'name': 'classroom', 'protocol': 'openid-connect',
        'attributes': {'include.in.token.scope': 'true', 'display.on.consent.screen': 'true'},
        'protocolMappers': [{'name': 'classroom-audience', 'protocol': 'openid-connect',
            'protocolMapper': 'oidc-audience-mapper', 'config': {'included.custom.audience': resource,
                'access.token.claim': 'true', 'id.token.claim': 'false'}}]})
scope = next(s for s in api('GET', '/client-scopes') if s['name'] == 'classroom')
if not any(s['id'] == scope['id'] for s in api('GET', '/default-optional-client-scopes')):
    api('PUT', '/default-optional-client-scopes/' + scope['id'])

profile_name = 'classroom-openai-cimd'
profiles = api('GET', '/client-policies/profiles').get('profiles', [])
profiles = [p for p in profiles if p['name'] != profile_name]
profiles.append({'name': profile_name, 'executors': [{'executor': 'client-id-metadata-document', 'configuration': {
    'cimd-allow-http-scheme': False, 'cimd-allow-permitted-domains': ['chatgpt.com', 'persistent.oaistatic.com', '127.0.0.1', 'localhost'],
    'cimd-restrict-same-domain': False, 'only-allow-confidential-client': False,
    'cimd-resource-indicator-allow-list': [resource],
    'cimd-required-properties': ['client_id', 'redirect_uris', 'token_endpoint_auth_method']}}]})
api('PUT', '/client-policies/profiles', {'profiles': profiles})
policies = api('GET', '/client-policies/policies').get('policies', [])
policies = [p for p in policies if p['name'] != profile_name]
policies.append({'name': profile_name, 'enabled': False, 'conditions': [{'condition': 'client-id-uri',
    'configuration': {'client-id-uri-scheme': ['https'], 'client-id-uri-allow-permitted-domains': ['chatgpt.com']}}],
    'profiles': [profile_name]})
api('PUT', '/client-policies/policies', {'policies': policies})
# Keycloak 26.8.1 rejects an extra field in OpenAI's CIMD document. Pre-register
# that exact official client instead; keep arbitrary registration disabled.
client_id = 'https://chatgpt.com/oauth/codex/client.json'
if not api('GET', '/clients?clientId=' + urllib.parse.quote(client_id, safe='')):
    api('POST', '/clients', {'clientId': client_id, 'name': 'OpenAI Codex / Work', 'enabled': True,
        'protocol': 'openid-connect', 'publicClient': True, 'standardFlowEnabled': True,
        'directAccessGrantsEnabled': False, 'implicitFlowEnabled': False, 'serviceAccountsEnabled': False,
        'redirectUris': ['http://127.0.0.1/callback', 'http://localhost/callback'],
        'attributes': {'pkce.code.challenge.method': 'S256'},
        'defaultClientScopes': ['basic'], 'optionalClientScopes': ['classroom'],
        'protocolMappers': [{'name': 'classroom-resource', 'protocol': 'openid-connect',
            'protocolMapper': 'oidc-audience-mapper', 'config': {'included.client.audience': 'classroom-api',
                'access.token.claim': 'true', 'id.token.claim': 'false'}}]})
owners = api('GET', '/users?username=owner&exact=true')
if not owners:
    password = secrets.token_urlsafe(24)
    api('POST', '/users', {'username': 'owner', 'enabled': True, 'firstName': 'Classroom', 'lastName': 'Owner',
        'credentials': [{'type': 'password', 'value': password, 'temporary': True}]})
    fd = os.open('/etc/classroom/owner-bootstrap.json', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as f:
        json.dump({'username': 'owner', 'temporary_password': password,
                   'instructions': 'Sign in to Classroom Cloud, then choose your own password. Do not share this file.'}, f)
    owners = api('GET', '/users?username=owner&exact=true')
assert len(owners) == 1
config_path = Path('/etc/classroom/pilot-oauth.env')
config_text = config_path.read_text()
old = next(line for line in config_text.splitlines() if line.startswith('CLASSROOM_SUBJECT='))
assert old.split('=', 1)[1] in ['pending-owner-binding', owners[0]['id']]
config_path.write_text(config_text.replace(old, 'CLASSROOM_SUBJECT=' + owners[0]['id']))
print('Configured pre-registered OpenAI client and classroom audience/scope; no user credentials emitted.')
