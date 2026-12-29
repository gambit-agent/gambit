"""Drives the built gambit against the official MCP Python SDK server.

Fake parts: a chat-completions model that calls the server's tool once, and a browser
that opens an idle connection and asks for /favicon.ico before it follows the redirect.
"""
import http.server, json, os, re, shutil, socket, subprocess, sys, tempfile, threading, time, urllib.error, urllib.parse, urllib.request

SDK_PORT = int(sys.argv[1])
WORK = sys.argv[2]
EXE = os.path.abspath(sys.argv[3])
SDK = f"http://127.0.0.1:{SDK_PORT}"
events = os.path.join(WORK, "events.jsonl")
control = os.path.join(WORK, "control.json")


def say(*parts):
    print(" ".join(str(p) for p in parts), flush=True)


def sdk_events():
    out = []
    if not os.path.exists(events):
        return out
    with open(events) as f:
        for line in f:
            line = line.strip()
            if line:
                out.append(json.loads(line))
    return out


def set_control(**kw):
    with open(control, "w") as f:
        json.dump(kw, f)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


opener = urllib.request.build_opener(NoRedirect)


# --- the model -----------------------------------------------------------------
model_log = []


class Model(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        tools = [t["function"]["name"] for t in body.get("tools", [])]
        answered = any(m.get("role") == "tool" for m in body.get("messages", []))
        model_log.append({"tools": tools, "answered": answered,
                          "tool_messages": [m.get("content") for m in body.get("messages", []) if m.get("role") == "tool"]})
        if not answered:
            delta = {"role": "assistant", "content": None, "tool_calls": [
                {"index": 0, "id": "call_1", "type": "function",
                 "function": {"name": "mcp__sdk-test__echo", "arguments": "{\"text\":\"via token\"}"}}]}
            finish = "tool_calls"
        else:
            delta = {"role": "assistant", "content": "the tool answered"}
            finish = "stop"
        first = {"choices": [{"index": 0, "delta": delta, "finish_reason": None}]}
        last = {"choices": [{"index": 0, "delta": {}, "finish_reason": finish}]}
        out = b"".join(b"data: " + json.dumps(p).encode() + b"\n\n" for p in (first, last)) + b"data: [DONE]\n\n"
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Content-Length", str(len(out)))
        self.end_headers()
        self.wfile.write(out)


model = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Model)
threading.Thread(target=model.serve_forever, daemon=True).start()
MODEL = f"http://127.0.0.1:{model.server_address[1]}/v1"

# --- gambit's home -------------------------------------------------------------
if sys.platform != "linux":
    raise SystemExit("sign-ins are run on Linux only: here the browser is a fake xdg-open this script "
                     "puts first on the PATH, and nothing else can open a page")
home = tempfile.mkdtemp(prefix="gambit-sdk-")
fake = os.path.join(home, "fake-bin")
os.makedirs(fake)
opened = os.path.join(home, "opened.txt")
with open(os.path.join(fake, "xdg-open"), "w") as f:
    f.write("#!/bin/sh\nprintf '%s\\n' \"$1\" >> '" + opened + "'\n")
os.chmod(os.path.join(fake, "xdg-open"), 0o755)
xdg_on_path = shutil.which("xdg-open", path=fake)
assert xdg_on_path == os.path.join(fake, "xdg-open"), xdg_on_path
data = os.path.join(home, "data")
project = os.path.join(home, "project")
os.makedirs(data)
os.makedirs(project)
with open(os.path.join(data, "mcp-servers.json"), "w") as f:
    json.dump({"servers": {"sdk-test": {"name": "sdk-test", "type": "streamable-http", "url": SDK + "/mcp"}}}, f)
env = dict(os.environ)
# The only program on the PATH is the fake xdg-open: the browser below is played by this script.
env.update({"GAMBIT_DATA_HOME": data, "GAMBIT_MODEL": "lmstudio:sdk", "LMSTUDIO_BASE_URL": MODEL,
            "WORKSPACE_ROOT": project, "PATH": fake})
token_file = os.path.join(data, "mcp-oauth.json")


def tokens():
    try:
        with open(token_file) as f:
            return json.load(f)["servers"].get(SDK + "/mcp", {})
    except Exception:
        return {}


def run(prompt, timeout=90):
    return subprocess.run([EXE, "-p", prompt], env=env, cwd=project, stdin=subprocess.DEVNULL,
                         capture_output=True, text=True, timeout=timeout)


def opened_pages():
    if not os.path.exists(opened):
        return []
    with open(opened) as f:
        return [line for line in f.read().splitlines() if line]


def sign_in(label):
    """Runs /mcp login and plays the browser. Answers the redirect port it used."""
    before = len(sdk_events())
    opened_before = len(opened_pages())
    proc = subprocess.Popen([EXE, "-p", "/mcp login sdk-test"], env=env, cwd=project, stdin=subprocess.DEVNULL,
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    url = None
    deadline = time.time() + 30
    while time.time() < deadline:
        line = proc.stderr.readline()
        if not line:
            break
        m = re.search(r"http://127\.0\.0\.1:\d+/authorize\?[^\s]+", line)
        if m:
            url = m.group(0)
            break
    if url is None:
        proc.kill()
        raise SystemExit("no authorization address: " + proc.stderr.read())
    q = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
    redirect = q["redirect_uri"][0]
    port = int(urllib.parse.urlparse(redirect).port)
    idle = socket.create_connection(("127.0.0.1", port))
    time.sleep(0.3)
    def fetch(target):
        try:
            r = opener.open(target, timeout=10)
        except urllib.error.HTTPError as e:
            r = e
        return r.code, {k.lower(): v for k, v in r.headers.items()}, r.read().decode()

    fstatus, _, fbody = fetch("http://127.0.0.1:%d/favicon.ico" % port)
    favicon = f"{fstatus} {fbody}"
    astatus, aheaders, abody = fetch(url)
    location = aheaders.get("location")
    if location is None:
        say(f"[{label}] authorize answered {astatus} without a redirect: {abody[:300]}")
        proc.kill()
        raise SystemExit(1)
    status, _, text = fetch(location)
    idle.close()
    out, err = proc.communicate(timeout=60)
    pages = opened_pages()
    if len(pages) != opened_before + 1 or pages[-1] != url:
        raise SystemExit(f"the page was not opened by the fake xdg-open alone: {pages}")
    new = sdk_events()[before:]
    say(f"[{label}] redirect port {port}; idle connection kept open, favicon answered: {re.sub('<[^>]+>', '', favicon).strip()!r}")
    say(f"[{label}] authorize -> {astatus} -> callback {status}; page: {re.sub('<[^>]+>', '', text).strip()}")
    say(f"[{label}] sdk events: {[e['event'] for e in new]}")
    say(f"[{label}] redirect_uri the SDK saw: {[e.get('redirect_uri') for e in new if e['event'] == 'authorize']}")
    say(f"[{label}] resource the SDK bound: {[e.get('resource') for e in new if e['event'] in ('authorize', 'token_code')]}")
    tail = out.strip() or (err.strip().splitlines() or [""])[-1]
    say(f"[{label}] gambit: {tail} rc={proc.returncode}")
    return port


say("== 1. before any sign-in: a turn needs sign-in and does not hang")
r = run("call the tool")
say("tool result before a sign-in:", model_log[-1]["tool_messages"] if model_log else None)
say("tool was offered to the model:", "mcp__sdk-test__echo" in (model_log[0]["tools"] if model_log else []))
say("token file exists:", os.path.exists(token_file))

say("== 2. sign in (idle connection + /favicon.ico first)")
set_control(expires_in=3600)
port1 = sign_in("login 1")
t = tokens()
say("saved: access present:", bool(t.get("access_token")), "| refresh present:", bool(t.get("refresh_token")), "| client:", t.get("client_id"), "| resource:", t.get("resource"))

say("== 3. a turn whose model calls the tool with the token")
model_log.clear()
before = len(sdk_events())
r = run("call the tool")
say("gambit says:", r.stdout.strip()[:300], "| rc", r.returncode)
say("model was offered:", [n for n in (model_log[0]["tools"] if model_log else []) if "echo" in n])
say("tool result the model read:", model_log[-1]["tool_messages"] if model_log else None)
say("sdk events:", [(e["event"], e.get("text", e.get("resource"))) for e in sdk_events()[before:]])

say("== 4. renewal after the server forgot the access token")
t = tokens()
set_control(revoke=[t.get("access_token")], expires_in=3600)
model_log.clear()
before = len(sdk_events())
r = run("call the tool again")
say("gambit says:", r.stdout.strip()[:300], "| rc", r.returncode)
say("tool result:", model_log[-1]["tool_messages"] if model_log else None)
say("sdk events:", [e["event"] for e in sdk_events()[before:]])
say("token changed:", tokens().get("access_token") != t.get("access_token"))

say("== 5. renewal before expiry: a token that lasts two seconds")
set_control(expires_in=2)
port_again = sign_in("short login")
say("same port as the first sign-in:", port_again == port1)
time.sleep(3)
set_control(expires_in=3600)
model_log.clear()
before = len(sdk_events())
r = run("call the tool once more")
say("gambit says:", r.stdout.strip()[:300], "| rc", r.returncode)
say("tool result:", model_log[-1]["tool_messages"] if model_log else None)
say("sdk events:", [e["event"] for e in sdk_events()[before:]])

say("== 5b. three Gambits at once with a token that ran out renew it once")
set_control(expires_in=2)
sign_in("short login 2")
time.sleep(3)
set_control(expires_in=3600)
model_log.clear()
before = len(sdk_events())
runs = [subprocess.Popen([EXE, "-p", "call the tool"], env=env, cwd=project, stdin=subprocess.DEVNULL,
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) for _ in range(3)]
answers = [p.communicate(timeout=90)[0].strip() for p in runs]
say("each Gambit finished:", [p.returncode for p in runs], "| tool results:", model_log[-1]["tool_messages"])
say("sdk events:", [e["event"] for e in sdk_events()[before:]])
say("renewals:", [e["event"] for e in sdk_events()[before:]].count("token_refresh"))

say("== 6. sign in a second time: the registered port and client are used again")
port2 = sign_in("login 2")
say("same port:", port2 == port1)
say("registrations at the SDK:", [e["event"] for e in sdk_events()].count("register"))

say("== 7. logout")
r = run("/mcp logout sdk-test")
say("gambit says:", r.stdout.strip(), "| rc", r.returncode)
with open(token_file) as f:
    say("token file now:", f.read().strip().replace("\n", " ")[:120])
model_log.clear()
before = len(sdk_events())
r = run("call the tool after logout")
say("gambit says:", r.stdout.strip()[:300], "| rc", r.returncode)
say("sdk events after logout:", [e["event"] for e in sdk_events()[before:]])

with open(os.path.join(data, "mcp-servers.json")) as f:
    say("== config file never held a token:", "access-" not in f.read())
say(f"== pages opened: {len(opened_pages())}, all by the fake xdg-open, none elsewhere")
model.shutdown()
shutil.rmtree(home, ignore_errors=True)
