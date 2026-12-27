#!/usr/bin/env python3
"""Local CDN emulator for offline verification (decision D16).

The demo's importmap points at https://cdn.jsdelivr.net/npm/three@0.170.0/
(contract-mandated URLs). When the host has no external network, headless
Chrome cannot fetch three.js, so this proxy serves a vendored three tree in
place of that CDN. Chrome is pointed here with --proxy-server and
--ignore-certificate-errors; the demo and its importmap stay untouched.
Anything that is not the vendored three tree gets a 502.

Usage: cdn-proxy.py <port> <vendor-dir>
  vendor-dir must be an unpacked three@0.170.0 tree (build/ + examples/).
"""

import contextlib
import mimetypes
import os
import ssl
import subprocess
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

CDN_HOST = "cdn.jsdelivr.net"
CDN_PREFIX = "/npm/three@0.170.0/"
VENDOR = ""
SSL_CTX = None


def make_ssl_context():
    # Self-signed cert for the CDN hostname; Chrome runs with
    # --ignore-certificate-errors during verification, so trust is not an issue.
    cert_dir = tempfile.mkdtemp(prefix="abyss-cdn-cert-")
    key_path = os.path.join(cert_dir, "key.pem")
    cert_path = os.path.join(cert_dir, "cert.pem")
    subprocess.run(
        [
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
            "-keyout", key_path, "-out", cert_path, "-days", "30",
            "-subj", f"/CN={CDN_HOST}",
        ],
        check=True, capture_output=True,
    )
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert_path, key_path)
    return ctx


def resolve(host, path):
    # Map a CDN request to a file inside the vendored three tree.
    if host != CDN_HOST or not path.startswith(CDN_PREFIX):
        return None
    rel = path[len(CDN_PREFIX):].split("?")[0]
    if ".." in rel.split("/"):
        return None
    return os.path.join(VENDOR, rel)


def content_type(path):
    if path.endswith((".js", ".mjs")):
        return "text/javascript"
    guess = mimetypes.guess_type(path)[0]
    return guess or "application/octet-stream"


def read_body(file_path):
    try:
        with open(file_path, "rb") as fh:
            return fh.read()
    except OSError:
        return None


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        pass  # keep the check output clean

    def _send(self, status, body=b"", ctype="text/plain"):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        # The real CDN sends "Access-Control-Allow-Origin: *" for these public
        # files; module imports are CORS requests, so without it Chrome blocks
        # the response. The wildcard is deliberate: this local verification
        # proxy mirrors the CDN's exact behavior, and no credentials are
        # involved (browsers reject credentialed requests under a wildcard).
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.end_headers()
        if body and self.command != "HEAD":
            self.wfile.write(body)

    def _serve(self, host, path):
        file_path = resolve(host, path)
        body = read_body(file_path) if file_path else None
        if body is None:
            self._send(502, b"not emulated by abyss cdn proxy")
            return
        self._send(200, body, content_type(file_path))

    def do_GET(self):
        if self.path.startswith(("http://", "https://")):
            # Absolute-URI form (plain proxy mode).
            rest = self.path.split("://", 1)[1]
            host, _, path = rest.partition("/")
            self._serve(host.split(":")[0], "/" + path)
        else:
            self._serve(CDN_HOST, self.path)

    def do_HEAD(self):
        self.do_GET()

    def _tls_response(self, tls, method, path):
        file_path = resolve(CDN_HOST, path)
        body = read_body(file_path) if file_path else None
        if body is None:
            head = (
                "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\n"
                "Content-Length: 34\r\nConnection: close\r\n\r\n"
            )
            tls.sendall(head.encode("latin-1") + b"not emulated by abyss cdn proxy")
            return
        head = (
            f"HTTP/1.1 200 OK\r\nContent-Type: {content_type(file_path)}\r\n"
            f"Access-Control-Allow-Origin: *\r\n"
            f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n"
        )
        tls.sendall(head.encode("latin-1"))
        if method == "GET":
            tls.sendall(body)

    def do_CONNECT(self):
        # HTTPS through the proxy: accept, TLS-terminate with the self-signed
        # cert, then serve the decrypted request from the vendored tree.
        self.close_connection = True  # the tunnel is handled here, not by the base class
        host = self.path.split(":")[0]
        if host != CDN_HOST or SSL_CTX is None:
            self._send(502, b"connect not emulated")
            return
        self.send_response(200, "Connection Established")
        self.end_headers()
        tls = None
        try:
            tls = SSL_CTX.wrap_socket(self.connection, server_side=True)
            rfile = tls.makefile("rb")
            line = rfile.readline(8192)
            request_line = line.decode("latin-1").split()
            if len(request_line) >= 2 and request_line[0] in ("GET", "HEAD"):
                for header in iter(rfile.readline, b""):
                    if header in (b"\r\n", b"\n"):
                        break  # drain request headers
                self._tls_response(tls, request_line[0], request_line[1])
        except (ssl.SSLError, OSError, BrokenPipeError):
            pass
        finally:
            if tls is not None:
                with contextlib.suppress(OSError):
                    tls.close()


def main():
    global VENDOR, SSL_CTX
    if len(sys.argv) != 3:
        print("usage: cdn-proxy.py <port> <vendor-dir>", file=sys.stderr)
        return 2
    port = int(sys.argv[1])
    VENDOR = os.path.abspath(sys.argv[2])
    if not os.path.isfile(os.path.join(VENDOR, "build", "three.module.js")):
        print(f"vendor dir lacks build/three.module.js: {VENDOR}", file=sys.stderr)
        return 2
    SSL_CTX = make_ssl_context()
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.daemon_threads = True
    print(f"abyss cdn proxy listening on 127.0.0.1:{port} serving {VENDOR}")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
