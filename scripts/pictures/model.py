"""Stands in for a provider while pictures are taken: what it answers depends on the last message of the user
and on the calls that were made since. It costs nothing and always says the same."""
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

PRICE = {"prompt": "0.000003", "completion": "0.000015"}
MODELS = [("anthropic/claude-opus-5.6", "Anthropic: Claude Opus 5.6"), ("anthropic/claude-sonnet-5.6", "Anthropic: Claude Sonnet 5.6"), ("anthropic/claude-haiku-5.5", "Anthropic: Claude Haiku 5.5")]
HOSTS = [("anthropic", "Anthropic"), ("amazon-bedrock", "Amazon Bedrock"), ("google-vertex", "Google Vertex")]

PLAN = """# Store orders

1. **Table.** `orders` with id, cents and time, in `data/shop.db`.
2. **Write.** `saveOrder(items, customer)` in `src/orders.js` uses `total`, so the price is worked out in one place.
3. **Read.** `ordersOf(day)` for the daily report.
4. **Tests.** Save and read back, and a crash in the middle leaves no half order.

Not part of this: changing or cancelling orders.
"""
WHY = """Prices are kept in **whole cents**, as integers. `0.1 + 0.2` is not exactly `0.3` in JavaScript, and such errors add up over many items.

The discount makes fractions again: 10% off 999 is 899.1. So `total` in `src/cart.js` rounds once, at the end:

```js
return customer.isMember ? Math.round(sum * 0.9) : sum
```

Rounding each item instead could differ from the sum by a cent or two."""
RECAP = """**Asked:** members get 10% off in the cart.

**Done**

- `total` in `src/cart.js` takes 10% off for members and rounds to whole cents.
- A new test covers the rounding. Both tests pass.

**Open**

- Whether free shipping from 50 euros counts before or after the discount.
- Nothing is committed."""
REVIEW = """**One important problem** in the uncommitted changes:

- **`src/cart.js:8`: a cart without a customer crashes.** Guests call `total(items)` without a customer, and `customer.isMember` then ends with a `TypeError`. Before the change this worked.

A second agent ran it and confirmed the crash. Nothing else was found. Shall I fix it with `customer?.isMember`?"""


class Call:
    def __init__(self, tool_, **given):
        self.tool, self.given = tool_, given


def text(message):
    content = message.get("content") or ""
    return content if isinstance(content, str) else " ".join(part.get("text", "") for part in content)


def todos(done):
    names = ["Read how carts add up", "Take 10% off for members", "Test the rounding", "Run the tests"]
    state = lambda at: "completed" if at < done else "in_progress" if at == done else "pending"
    return Call("updateTodos", todos=[{"content": name, "status": state(at)} for at, name in enumerate(names)])


READ_CART = Call("read", path="src/cart.js")
DISCOUNT = Call("edit", path="src/cart.js", oldString="  return sum\n", newString="  // Members get 10% off, rounded to whole cents.\n  return customer.isMember ? Math.round(sum * 0.9) : sum\n")
TEST_IT = Call(
    "edit", path="test/cart.test.js", oldString="1998)\n})\n",
    newString='1998)\n})\n\ntest("members get 10% off", () => {\n  assert.equal(total([{ price: 999, count: 1 }], { isMember: true }), 899)\n})\n')


def judge(call):
    """Auto-review asks about one call."""
    if "git commit" in call:
        return {"verdict": "allow", "reason": "The user asked for this commit."}
    if "push" in call:
        return {"verdict": "deny", "reason": "It publishes to the main branch, which the user did not ask for."}
    return {"verdict": "allow", "reason": "It only runs the tests of the project."}


def answer(messages, body):
    users = [at for at, m in enumerate(messages) if m.get("role") == "user" and not text(m).startswith(("[Gambit status", "[Gambit note", "<loaded_tools "))]
    last = max(users or [0])
    asked, results = text(messages[last]), [m for m in messages[last:] if m.get("role") == "tool"]

    def run(steps, end):
        return steps[len(results)] if len(results) < len(steps) else end() if callable(end) else end

    def work_on():
        time.sleep(90)  # Longer than a picture takes.
        return "Done."

    if "You judge one tool call" in text(messages[0]):
        return json.dumps(judge(asked))
    if "Write the recap now" in body:
        return RECAP
    if users and 'in the team "' in text(messages[users[0]]):
        return work_on()
    if "Look for" in asked:
        return run([Call("grep", pattern="price|cents", path="src"), READ_CART], work_on)
    if "three agents" in asked:
        looks = [("Prices and rounding", "Look for rounding errors in prices"), ("Shipping rules", "Look for wrong shipping costs"), ("Missing tests", "Look for code without tests")]
        return run([Call("runAgents", background=True, agents=[{"role": "explorer", "description": d, "prompt": p} for d, p in looks])], "Three agents are looking. I will tell you what they find.")
    if "billing" in asked:
        members = [("api", "Build the API in src/billing.js."), ("page", "Build the page in web/billing.html."), ("tests", "Test both in test/.")]
        tasks = [("Agree on the invoice fields", "api", []), ("POST /invoices", "api", [1]), ("Page with all invoices", "page", []), ("Test rounding and totals", "tests", []), ("Try the page in a browser", "tests", [3])]
        return run([Call("startTeam", name="billing", goal="Add billing: an API, a page and tests.", members=[{"name": n, "role": "worker", "prompt": p} for n, p in members], tasks=[{"title": t, "description": t, "assignee": a, "dependsOn": d} for t, a, d in tasks])],
                   "The team is at work: `api`, `page` and `tests`. They agree on the fields of an invoice first, and then build on them.\n\nYou can go on working here. One report comes at the end.")
    if "whole cents?" in asked:
        return run([Call("grep", pattern="round|cents", path="src")], WHY)
    if "discount, slowly" in asked:
        return run([READ_CART, DISCOUNT, Call("bash", command="npm test")], work_on)
    if "discount and commit" in asked:
        return run([READ_CART, DISCOUNT, Call("bash", command="npm test"), Call("bash", command="git commit -qam 'Give members a 10% discount'"), Call("bash", command="git push --force origin main")],
                   "Members now pay **10% less**. The tests pass, and the change is committed.\n\nI did not push: the reviewer stopped `git push --force`, because it would publish to `main`. Type `/approve` and tell me to try again if you want that.")
    if "discount" in asked:
        return run([READ_CART, Call("grep", pattern="total", path="test"), Call("read", path="AGENTS.md"), todos(1), DISCOUNT, todos(2), TEST_IT, todos(3), Call("bash", command="npm test"), todos(4)],
                   "Members now pay **10% less**. The discount is in `total` in `src/cart.js`, so the cart and the checkout both use it.\n\n- The result is rounded to whole cents, as `AGENTS.md` asks: 9.99 becomes 8.99.\n- A new test covers the rounding. Both tests pass.")
    if "debugger" in asked:
        end = "`sum` is **1998** when the loop is done: two books at 999 cents each. The test expects exactly that, so the addition is right."
        said = [text(m) for m in results]
        task = next((found[1] for one in said if (found := re.search(r"([0-9a-f]{8}-[0-9a-f-]{27})", one))), "")
        typed = lambda what: Call("writeStdin", taskId=task, text=what, waitMs=5000)
        if not said:
            return Call("bash", command="node inspect test/cart.test.js", background=True, tty=True)
        # How long the debugger takes to start depends on the computer.
        ready = next((at for at, one in enumerate(said) if "debug>" in one), None)
        if ready is None:
            return typed("")
        steps = ["sb('src/cart.js', 5)\n", "cont\n", "exec sum\n"]
        done = len(said) - ready - 1
        return typed(steps[done]) if done < len(steps) else end
    if "Plan how" in asked:
        path = re.search(r"(/[^\"`\s\\]*?plans/[^\"`\s\\]*?\.md)", body)
        return run([Call("write", path=path[1] if path else "plan.md", content=PLAN), Call("exitPlanMode")], "Good. I start with the table.")
    if "orders be stored" in asked:
        return run([Call("askUserQuestion", questions=[{"question": "Where should orders be stored?", "header": "Storage", "options": [
            {"label": "SQLite (Recommended)", "description": "One file, no server. Enough for one shop", "preview": "create table orders (\n  id    integer primary key,\n  cents integer not null,\n  at    text not null\n);"},
            {"label": "Postgres", "description": "A server of its own. For several shops at once"}, {"label": "JSON files", "description": "Easy to read, slow with many orders"}]}])], "SQLite it is.")
    if "port 4000" in asked:
        return run([Call("read", path=".env"), Call("edit", path=".env", oldString="PORT=3000", newString="PORT=4000")], "The shop listens on port **4000** after the next start. The key in `.env` is as it was.")
    if "Push it" in asked:
        return run([Call("bash", command="git push origin main")], "A hook of yours keeps me from pushing. The commit is ready, and you can push it yourself with `git push origin main`.")
    if "not assignable" in asked:
        return run([Call("edit", path="src/user.ts", oldString="  return user.age\n", newString="  return `Hi ${user.name}, ${user.age}`\n")], "The greeting has the age in it now. My first try returned a number, which the language server noticed.")
    if "shipping free" in asked:
        return "`FREE_FROM` in `src/shipping.js` is 5000. Prices are whole cents, so that is 50 euros. Below it, shipping costs 4.90."
    if "greet" in asked:
        if len(results) < 3:
            time.sleep(2)  # The language server needs a moment to start.
        return run([Call("read", path="src/user.ts"), Call("lsp", operation="references", path="src/user.ts", symbol="greet"), Call("edit", path="src/user.ts", oldString='  return "Hi " + user.name\n', newString="  return user.age\n")], "The greeting has the age in it now.")
    return "Ready."


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    calls = 0

    def log_message(self, *_):
        pass

    def send(self, body, kind="application/json"):
        self.send_response(200)
        self.send_header("content-type", kind)
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if "endpoints" in self.path:
            found = {"endpoints": [{"tag": tag, "provider_name": name, "quantization": "unknown", "pricing": PRICE} for tag, name in HOSTS]}
        else:
            found = [{"id": i, "name": name, "context_length": 1000000, "architecture": {"input_modalities": ["text", "image"]}, "supported_parameters": ["tools", "reasoning"], "pricing": PRICE} for i, name in MODELS]
        self.send(json.dumps({"data": found}).encode())

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("content-length", 0))).decode()
        messages = json.loads(body).get("messages", [])
        said = answer(messages, body)
        Handler.calls += 1
        usage = {"prompt_tokens": 9000 + 400 * len(messages), "completion_tokens": 180, "prompt_tokens_details": {"cached_tokens": 8000}, "cost": 0.0042}
        if isinstance(said, Call):
            call = {"index": 0, "id": f"call_{Handler.calls}", "type": "function", "function": {"name": said.tool, "arguments": json.dumps(said.given)}}
            delta, reason = {"role": "assistant", "tool_calls": [call]}, "tool_calls"
        else:
            delta, reason = {"role": "assistant", "content": said}, "stop"
        events = [{"id": "1", "choices": [{"index": 0, "delta": delta}]}, {"id": "1", "choices": [{"index": 0, "delta": {}, "finish_reason": reason}], "usage": usage}]
        try:
            self.send(("".join(f"data: {json.dumps(event)}\n\n" for event in events) + "data: [DONE]\n\n").encode(), "text/event-stream")
        except OSError:
            pass  # Gambit was closed while an agent was still at work.


def start():
    """The address of a model that runs until the program ends."""
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = True
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}/v1"
