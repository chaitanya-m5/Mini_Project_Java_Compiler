#!/usr/bin/env python3
"""
Smoke test for the web backend. Start the server first (web\\start_web.bat),
then run from the project root:

    python tests_web\\api_smoke_test.py [port]

Exercises: health, sample listing, success / lexical / syntax / semantic /
runtime compiles, 4-program parallel run, parallel input validation, progress.
Uses only the standard library. Exits non-zero if any check fails.
"""
import json
import sys
import threading
import time
import urllib.error
import urllib.request

PORT = sys.argv[1] if len(sys.argv) > 1 else "8000"
BASE = f"http://127.0.0.1:{PORT}"
failures = []


def req(path, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=180) as resp:
            return resp.status, json.load(resp)
    except urllib.error.HTTPError as e:
        return e.code, json.load(e)


def check(name, cond, detail=""):
    print(("  PASS  " if cond else "  FAIL  ") + name + (f"   [{detail}]" if detail and not cond else ""))
    if not cond:
        failures.append(name)


def source(rel):
    return req("/api/source?file=" + rel)[1]["code"]


print("Health / samples")
st, health = req("/api/health")
check("health reachable", st == 200 and health.get("ok"))
check("compiler found", health.get("compilerFound"), str(health))
caps = health.get("capabilities", {})
print(f"        compiler build: stageTimings={caps.get('stageTimings')} columns={caps.get('columns')}")
st, samples = req("/api/samples")
check("samples listed (>= 21)", st == 200 and len(samples) >= 21, str(len(samples)))
check("debug samples present", any(s["group"] == "debug_samples" for s in samples))

print("Individual compile")
st, r = req("/api/compile", {"code": source("samples/01_addition.java"), "run": True})
check("success program passes", st == 200 and r["ok"] and r["outcome"] == "success")
check("program output is 42", r["phases"]["output"].strip() == "42", r["phases"]["output"])
check("class file produced", len(r["classes"]) == 1 and r["classes"][0]["size"] > 0)
check("seven stages reported", len(r["stages"]) == 7 and all(s["status"] == "success" for s in r["stages"]))
check("token + AST counts real", isinstance(r["metrics"]["tokens"], int) and isinstance(r["metrics"]["astNodes"], int))
if caps.get("stageTimings"):
    check("stage timings measured", r["timings"]["available"] and all(s["us"] is not None for s in r["stages"]))
else:
    check("timings honestly unavailable", r["timings"]["available"] is False)

cases = [
    ("debug_samples/D1_lexical_error.java", "success_with_diagnostics", "lexical", 6),
    ("debug_samples/D2_syntax_error.java", "failed", "syntax", 7),
    ("debug_samples/D3_semantic_errors.java", "failed", "semantic", 6),
    ("debug_samples/D4_runtime_error.java", "failed", "runtime", None),
]
for rel, outcome, category, line in cases:
    st, r = req("/api/compile", {"code": source(rel), "run": True})
    cats = [d["category"] for d in r["diagnostics"]]
    check(f"{rel.split('/')[-1]}: outcome {outcome}", r["outcome"] == outcome, r["outcome"])
    check(f"{rel.split('/')[-1]}: {category} diagnostic", category in cats, str(cats))
    first = [d for d in r["diagnostics"] if d["category"] == category][0]
    check(f"{rel.split('/')[-1]}: line is {line}", first["line"] == line, str(first["line"]))
    if category == "runtime":
        check("runtime error has no invented line", first["line"] is None and first["column"] is None)
    if caps.get("columns") and category in ("lexical", "syntax"):
        check(f"{category} column reported", isinstance(first["column"], int))

st, r = req("/api/compile", {"code": "int x;"})
check("missing class rejected (400)", st == 400)
st, r = req("/api/compile", {"code": ""})
check("empty source rejected (400)", st == 400)

print("Parallel (4 programs)")
files = ["samples/01_addition.java", "debug_samples/D3_semantic_errors.java",
         "debug_samples/D4_runtime_error.java", "samples/19_for_loop.java"]
seen = set()
box = {}
pid = "smoke-progress-1"


def run():
    box["r"] = req("/api/parallel-selected", {"files": files, "progressId": pid})


t = threading.Thread(target=run)
t.start()
while t.is_alive():
    snap = req("/api/progress?id=" + pid)[1]
    for prog in snap.get("programs", {}).values():
        if prog.get("current"):
            seen.add(prog["current"])
    time.sleep(0.05)
t.join()
st, b = box["r"]
check("parallel OK request", st == 200 and b["count"] == 4)
check("all four results returned", len(b["results"]) == 4)
status = {x["name"]: x["status"] for x in b["results"]}
check("PASS/FAIL per program", status == {"01_addition.java": "PASS", "D3_semantic_errors.java": "FAIL",
                                         "D4_runtime_error.java": "FAIL", "19_for_loop.java": "PASS"}, str(status))
check("diagnostics stay with their program",
      all((x["name"] == "D3_semantic_errors.java") == any(d["category"] == "semantic" for d in x["diagnostics"]) for x in b["results"]))
check("live progress observed", len(seen) > 0, str(seen))
print(f"        batch wall {b['durationMs']} ms; sum of individual {sum(x['durationMs'] for x in b['results'])} ms")

print("Parallel validation")
for label, body in [("5 programs", {"files": files + ["samples/02_subtraction.java"]}), ("1 program", {"files": files[:1]}),
                    ("duplicates", {"files": [files[0], files[0]]}), ("path traversal", {"files": [files[0], "../web/server.py"]}),
                    ("wrong type", {"files": "x"})]:
    st, r = req("/api/parallel-selected", body)
    check(f"rejects {label}", st == 400, f"{st} {r}")

print()
if failures:
    print(f"{len(failures)} check(s) FAILED: " + "; ".join(failures))
    sys.exit(1)
print("All checks passed.")
