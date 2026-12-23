"""本地测试用静态服务器：显式 .js MIME 且禁用缓存（不入库也可，位于 tests/ 供本地验证）。"""
import http.server
import mimetypes
import sys

mimetypes.add_type("text/javascript", ".js", strict=True)
mimetypes.add_type("text/javascript", ".js", strict=False)
mimetypes.add_type("application/javascript", ".mjs", strict=True)


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"serving on http://127.0.0.1:{port}", flush=True)
    server.serve_forever()
