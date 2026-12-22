"""Builds the offline preview: the real pages in Frontend_V2, with mock-api.js (and mock-pages.js) in place of the server,
as one HTML file that opens in any browser.

    python preview/build.py                       writes preview/pd-preview.html
    python preview/build.py <Frontend_V2> <out>   another copy of the frontend, or another file
"""
import pathlib
import re
import sys

HERE = pathlib.Path(__file__).resolve().parent
SRC = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else HERE.parent / "Frontend_V2"
OUT = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else HERE / "pd-preview.html"

# The browser itself refuses any connection, on top of mock-api.js replacing fetch()
CSP = ("default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; "
       "font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'")


def read(path):
    return path.read_text(encoding="utf-8-sig")


def script(text):
    return "<script>\n" + re.sub(r"</(script)", r"<\\/\1", text, flags=re.I) + "\n</script>"


html = read(SRC / "index.html")
html = re.sub(r'<link rel="stylesheet" href="([^"?]+)[^"]*"\s*/?>',
              lambda m: "<style>\n" + read(SRC / m[1]) + "\n</style>", html)
first = [True]


def inline(m):
    # Some pages fetch these two libraries when first opened; nothing can be fetched here, so they go in at the start
    before = [HERE / "mock-pages.js", HERE / "mock-api.js", SRC / "chart.umd.min.js",
              SRC / "vendor/vis-timeline-7.7.3/vis-timeline-graph2d.min.js"] if first[0] else []
    first[0] = False
    return "\n".join(script(read(f)) for f in [*before, SRC / m[1]])


html = re.sub(r'<script src="([^"?]+)[^"]*"></script>', inline, html)
html = html.replace("<head>", f'<head>\n  <meta http-equiv="Content-Security-Policy" content="{CSP}" />', 1)
if re.search(r'<(?:script|link)[^>]+(?:src|href)="(?!data:)', html.split("<body>")[0]) or first[0]:
    sys.exit("A stylesheet or script wasn't put into the preview: check the tags in index.html.")
OUT.write_text(html, encoding="utf-8")
print(f"{OUT} ({len(html) // 1024} KB)")
