#!/usr/bin/env python3
"""Static dev server for Emberfall.

The preview webview caches responses by exact URL (ignoring Cache-Control),
so module edits never reach the page. Fix: rewrite index.html on the fly,
injecting an import-map entry per src module mapping it to itself with a
?v=<mtime> query. Changed files get new URLs automatically; three.js stays
cacheable. Also versions the main.js <script> tag.
"""
import http.server
import json
import os
import re
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8742
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def module_map():
    imports = {
        "three": "./node_modules/three/build/three.module.js",
        "three/addons/": "./node_modules/three/examples/jsm/",
    }
    src = os.path.join(ROOT, 'src')
    for dirpath, _dirs, files in os.walk(src):
        for f in files:
            if not f.endswith('.js'):
                continue
            full = os.path.join(dirpath, f)
            rel = '/' + os.path.relpath(full, ROOT).replace(os.sep, '/')
            v = int(os.stat(full).st_mtime)
            imports[rel] = f'{rel}?v={v}'
    return imports


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=ROOT, **kw)

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        super().end_headers()

    def do_GET(self):
        path = self.path.split('?')[0]
        if path in ('/', '/index.html'):
            try:
                with open(os.path.join(ROOT, 'index.html'), 'r', encoding='utf-8') as fh:
                    html = fh.read()
                imap = json.dumps({"imports": module_map()}, indent=1)
                html = re.sub(
                    r'<script type="importmap">.*?</script>',
                    f'<script type="importmap">\n{imap}\n</script>',
                    html, flags=re.S)
                main = os.path.join(ROOT, 'src', 'main.js')
                v = int(os.stat(main).st_mtime) if os.path.exists(main) else 0
                html = html.replace('src="./src/main.js"', f'src="/src/main.js?v={v}"')
                body = html.encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            except BrokenPipeError:
                return
        super().do_GET()

    def log_message(self, fmt, *args):
        pass


if __name__ == '__main__':
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer(('127.0.0.1', PORT), Handler) as httpd:
        print(f'serving Emberfall on http://127.0.0.1:{PORT} (mtime-versioned modules)')
        httpd.serve_forever()
