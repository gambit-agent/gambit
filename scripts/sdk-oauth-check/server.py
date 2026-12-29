import json, os, secrets, sys, time
from mcp.server.mcpserver import MCPServer
from mcp.server.auth.provider import (
    OAuthAuthorizationServerProvider, AuthorizationCode, RefreshToken, AccessToken,
    construct_redirect_uri,
)
from mcp.server.auth.settings import AuthSettings, ClientRegistrationOptions
from mcp.shared.auth import OAuthToken

port = int(sys.argv[1])
work = sys.argv[2]
base = f"http://127.0.0.1:{port}"
log_path = os.path.join(work, "events.jsonl")
control_path = os.path.join(work, "control.json")


def log(event, **kw):
    with open(log_path, "a") as f:
        f.write(json.dumps({"event": event, **kw}) + "\n")


def control():
    try:
        with open(control_path) as f:
            return json.load(f)
    except Exception:
        return {}


class Provider(OAuthAuthorizationServerProvider):
    def __init__(self):
        self.clients = {}
        self.codes = {}
        self.access = {}
        self.refresh = {}

    async def get_client(self, client_id):
        client = self.clients.get(client_id)
        if client:
            log("get_client", client_id=client_id)
        return client

    async def register_client(self, client_info):
        self.clients[client_info.client_id] = client_info
        log("register", client_id=client_info.client_id,
            redirect_uris=[str(u) for u in (client_info.redirect_uris or [])])

    async def authorize(self, client, params):
        code = secrets.token_urlsafe(24)
        self.codes[code] = AuthorizationCode(
            code=code,
            scopes=params.scopes or ["files:read"],
            expires_at=time.time() + 300,
            client_id=client.client_id,
            code_challenge=params.code_challenge,
            redirect_uri=params.redirect_uri,
            redirect_uri_provided_explicitly=params.redirect_uri_provided_explicitly,
            resource=params.resource,
        )
        log("authorize", client_id=client.client_id, resource=params.resource,
            scopes=params.scopes, redirect_uri=str(params.redirect_uri))
        return construct_redirect_uri(str(params.redirect_uri), code=code,
                                      state=params.state, iss=base)

    async def load_authorization_code(self, client, authorization_code):
        return self.codes.get(authorization_code)

    async def exchange_authorization_code(self, client, authorization_code):
        log("token_code", client_id=client.client_id,
            resource=authorization_code.resource)
        self.codes.pop(authorization_code.code, None)
        return self.issue(client.client_id, authorization_code.scopes,
                          authorization_code.resource)

    def issue(self, client_id, scopes, resource):
        ctl = control()
        ttl = int(ctl.get("expires_in", 3600))
        access = "access-" + secrets.token_urlsafe(12)
        refresh = "refresh-" + secrets.token_urlsafe(12)
        self.access[access] = AccessToken(
            token=access, client_id=client_id, scopes=list(scopes or []),
            expires_at=int(time.time()) + ttl, resource=resource,
        )
        self.refresh[refresh] = RefreshToken(
            token=refresh, client_id=client_id, scopes=list(scopes or []),
            expires_at=int(time.time()) + 86400, resource=resource,
        )
        log("issued", client_id=client_id, resource=resource, ttl=ttl,
            access=access, refresh=refresh)
        return OAuthToken(access_token=access, token_type="Bearer",
                          expires_in=ttl, scope=" ".join(scopes or []),
                          refresh_token=refresh)

    async def load_refresh_token(self, client, refresh_token):
        found = self.refresh.get(refresh_token)
        if found is None:
            log("refresh_missing", token=refresh_token)
        return found

    async def exchange_refresh_token(self, client, refresh_token, scopes):
        log("token_refresh", client_id=client.client_id,
            resource=refresh_token.resource)
        self.refresh.pop(refresh_token.token, None)
        return self.issue(client.client_id, scopes or refresh_token.scopes,
                          refresh_token.resource)

    async def load_access_token(self, token):
        ctl = control()
        if token in ctl.get("revoke", []):
            log("access_revoked", token=token)
            return None
        found = self.access.get(token)
        if found is None:
            log("access_unknown", token=token)
            return None
        if found.expires_at is not None and found.expires_at < time.time():
            log("access_expired", token=token)
            return None
        log("access_ok", token=token, resource=found.resource)
        return found

    async def revoke_token(self, token):
        pass


provider = Provider()
server = MCPServer(
    "sdk-test",
    auth_server_provider=provider,
    auth=AuthSettings(
        issuer_url=base,
        resource_server_url=base,
        client_registration_options=ClientRegistrationOptions(
            enabled=True, default_scopes=["files:read"]),
        validate_token_resource=True,
    ),
)


@server.tool()
def echo(text: str) -> str:
    """Echo the text back."""
    log("tool_echo", text=text)
    return "echo: " + text


server.run("streamable-http", host="127.0.0.1", port=port,
           streamable_http_path="/mcp")
