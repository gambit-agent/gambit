"""Passes requests on to Anthropic and adds the token, so that whoever asks never has it.

    TOKEN=... python3 proxy.py PORT

Only what Claude Code needs to get answers goes through, and only to api.anthropic.com. Not for anything but CI.
"""
import http.client
import os
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TOKEN = os.environ.pop("TOKEN")
HOST = "api.anthropic.com"
# What Claude Code looks at in an answer.
ANSWER = ("content-type", "retry-after", "request-id", "anthropic-", "x-should-retry")
# Belong to one connection, or are set here.
OWN = {"host", "connection", "authorization", "x-api-key", "transfer-encoding", "content-length", "proxy-authorization", "accept-encoding"}


class Proxy(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def do_POST(self):
        if not self.path.split("?")[0].startswith("/v1/messages"):
            self.send_error(403)
            return
        body = self.rfile.read(int(self.headers.get("content-length", 0)))
        headers = {name: value for name, value in self.headers.items() if name.lower() not in OWN}
        beta = [part for name in list(headers) if name.lower() == "anthropic-beta" for part in headers.pop(name).split(",")]
        if "oauth-2025-04-20" not in beta:
            beta.append("oauth-2025-04-20")
        headers |= {"Authorization": f"Bearer {TOKEN}", "anthropic-beta": ",".join(beta), "Accept-Encoding": "identity"}
        upstream = http.client.HTTPSConnection(HOST, timeout=600)
        try:
            upstream.request("POST", self.path, body, headers)
            answer = upstream.getresponse()
            self.send_response(answer.status)
            for name, value in answer.getheaders():
                if name.lower().startswith(ANSWER):
                    self.send_header(name.replace("\r", "").replace("\n", ""), value.replace("\r", "").replace("\n", ""))
            self.send_header("transfer-encoding", "chunked")
            self.end_headers()
            while piece := answer.read1(65536):
                self.wfile.write(b"%x\r\n%s\r\n" % (len(piece), piece))
                self.wfile.flush()
            self.wfile.write(b"0\r\n\r\n")
        except OSError as error:
            # The answer may have begun. The client asks again.
            print(f"proxy: {type(error).__name__}", file=sys.stderr)
            self.close_connection = True
        finally:
            upstream.close()

    def do_GET(self):
        self.send_error(403)

    do_HEAD = do_GET


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def handle_error(self, *_):
        print(f"proxy: {sys.exc_info()[0].__name__}", file=sys.stderr)  # Mostly somebody who hung up.


server = Server(("127.0.0.1", int(sys.argv[1])), Proxy)
server.serve_forever()
