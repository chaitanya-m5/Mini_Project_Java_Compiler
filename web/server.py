#!/usr/bin/env python3
"""
Local web UI + JSON API for the Java Compiler / Mini JVM project.

Serves the single-page IDE in this folder and exposes a JSON API that runs
javacc.exe on Java source and returns every artifact the compiler produced.

Only the Python standard library is used.

Existing endpoints (unchanged request/response contract, new keys only added):
    GET  /api/samples            list sample programs
    GET  /api/source?file=...    read one sample's source
    POST /api/compile            compile one program from the editor
    POST /api/parallel-selected  compile several sample programs concurrently
    POST /api/batch-run          run the project's serial / parallel scripts

New endpoints:
    GET  /api/health             backend + toolchain status
    GET  /api/progress?id=...    live stage progress of a running request
"""

from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import webbrowser
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# ---------------------------------------------------------------------------
# Paths / configuration
# ---------------------------------------------------------------------------

WEB_DIR = Path(__file__).resolve().parent
ROOT = WEB_DIR.parent
IS_WINDOWS = os.name == "nt"
COMPILER = ROOT / ("javacc.exe" if IS_WINDOWS else "javacc")
if not COMPILER.is_file() and (ROOT / "javacc.exe").is_file():
    COMPILER = ROOT / "javacc.exe"
OUTPUT_ROOT = ROOT / "output"
WORK_DIR = ROOT / "web_workspace"
SAMPLES_DIR = ROOT / "samples"
DEMO_DIR = ROOT / "demo"
DEBUG_DIR = ROOT / "debug_samples"

MAX_BODY_BYTES = 400_000
COMPILE_TIMEOUT = 240
DEFAULT_PORT = int(os.environ.get("PORT", "8000"))
COMPILE_LOCK = threading.Lock()
BATCH_TIMEOUT = 900
MAX_PARALLEL = 4

try:
    sys.stdout.reconfigure(errors="replace")
    sys.stderr.reconfigure(errors="replace")
except (AttributeError, ValueError):
    pass

MIME_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".png": "image/png",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".txt": "text/plain; charset=utf-8",
}

# The seven pipeline stages, in order.  `phase` is the "PHASE n" banner number
# printed by the compiler; it is used for live progress.
STAGES = [
    ("lexical", "Lexical Analysis"),
    ("syntax", "Syntax Analysis"),
    ("semantic", "Semantic Analysis"),
    ("ir", "Intermediate Code Generation"),
    ("optimization", "Code Optimization"),
    ("bytecode", "Bytecode Generation"),
    ("jvm", "Mini JVM Execution"),
]
PHASE_TO_STAGE = {i + 1: key for i, (key, _label) in enumerate(STAGES)}


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def read_text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def read_bytes(path: Path) -> bytes:
    try:
        return path.read_bytes()
    except OSError:
        return b""


def detect_class_name(code: str) -> str | None:
    """Find the class name that should be used as the .java file name."""
    clean = re.sub(r"//[^\n]*", "", code)
    clean = re.sub(r"/\*.*?\*/", "", clean, flags=re.S)

    patterns = [
        r"\bpublic\s+(?:final\s+|abstract\s+|strictfp\s+)*class\s+([A-Za-z_$][A-Za-z0-9_$]*)",
        r"\bclass\s+([A-Za-z_$][A-Za-z0-9_$]*)",
    ]

    for pattern in patterns:
        match = re.search(pattern, clean)
        if match:
            return match.group(1)

    return None


def allowed_source_dirs() -> list[Path]:
    return [SAMPLES_DIR.resolve(), DEMO_DIR.resolve(), DEBUG_DIR.resolve()]


def safe_source_file(rel: str) -> Path | None:
    """Resolve a project-relative path, restricted to the sample folders."""
    rel = urllib.parse.unquote(rel or "").replace("\\", "/").lstrip("/")
    candidate = (ROOT / rel).resolve()

    try:
        candidate.relative_to(ROOT)
    except ValueError:
        return None

    if candidate.suffix.lower() != ".java" or not candidate.is_file():
        return None

    if not any(candidate.is_relative_to(folder) for folder in allowed_source_dirs()):
        return None

    return candidate


def humanize(stem: str) -> str:
    text = re.sub(r"^\d+_", "", stem).replace("_", " ").strip()
    return text[:1].upper() + text[1:] if text else stem


def describe_sample(path: Path) -> dict:
    """Title + short description taken from the program's header comments."""
    comments: list[str] = []

    for line in read_text(path).splitlines():
        stripped = line.strip()
        if stripped.startswith("//"):
            comments.append(stripped[2:].strip())
        elif not stripped and not comments:
            continue
        else:
            break

    title = comments[0] if comments else ""
    title = re.sub(r"^(?:Sample|Debug)\s+\w+:\s*", "", title).strip()
    detail = comments[1] if len(comments) > 1 else ""
    detail = re.sub(r"^(?:Tests|Demonstrates|Expected):\s*", "", detail).strip()

    return {
        "title": title or humanize(path.stem),
        "description": detail,
    }


GROUP_ORDER = {"demo": 0, "samples": 1, "debug_samples": 2}


def list_samples() -> list[dict]:
    samples: list[dict] = []

    for folder in (DEMO_DIR, SAMPLES_DIR, DEBUG_DIR):
        if not folder.is_dir():
            continue

        for path in sorted(folder.glob("*.java")):
            info = describe_sample(path)
            samples.append({
                "path": f"{folder.name}/{path.name}",
                "name": path.name,
                "label": f"{folder.name} / {path.name}",
                "group": folder.name,
                "title": info["title"],
                "description": info["description"],
            })

    samples.sort(key=lambda s: (GROUP_ORDER.get(s["group"], 9), s["name"]))
    return samples


def grab(pattern: str, text: str, default=None):
    match = re.search(pattern, text, re.MULTILINE)
    return match.group(1).strip() if match else default


def to_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return value


# ---------------------------------------------------------------------------
# Metrics / optimization report parsing (unchanged behaviour + extras)
# ---------------------------------------------------------------------------

def parse_metrics(combined: str, log: str) -> dict:
    text = (combined + "\n" + log) if combined else log

    def first(pattern: str, source: str):
        return grab(pattern, source)

    tokens = to_int(
        first(r"Tokens Count\s*:\s*(\d+)", text)
        or first(r"Total Tokens Identified\s*:\s*(\d+)", log)
    )

    bnf_rules = to_int(
        first(r"BNF Rules Used\s*:\s*(\d+)", text)
        or first(r"BNF Rules Used\s*:\s*(\d+)", log)
    )

    semantic = first(r"Type Check\s*:\s*([^\n]+)", text)

    if not semantic:
        semantic = (
            "PASSED (0 Errors)"
            if "No semantic errors" in log
            else "UNKNOWN"
        )

    initial_tac = to_int(
        first(r"Initial TAC\s*:\s*(\d+)", text)
        or first(r"Initial IR Instructions\s*:\s*(\d+)", log)
    )

    optimized_tac = to_int(
        first(r"Optimized TAC\s*:\s*(\d+)", text)
        or first(r"Optimized Instructions\s*:\s*(\d+)", log)
    )

    folding = to_int(
        first(r"Constant Folding\s*\((\d+)\)", text)
        or first(r"Constant Foldings\s*:\s*(\d+)", log)
        or 0
    )

    dead_code = first(r"Dead Code Eliminated\s*\((\d+)\)", text)

    if dead_code is None:
        branches = to_int(first(r"Dead Branches Eliminated\s*:\s*(\d+)", log) or 0)
        unreachable = to_int(first(r"Unreachable Code Elim\w*\s*:\s*(\d+)", log) or 0)
        stores = to_int(first(r"Dead Stores Eliminated\s*:\s*(\d+)", log) or 0)
        dead_code = branches + unreachable + stores

    dead_code = to_int(dead_code)

    reduction = first(r"Size Reduction\s*:\s*([\d.]+)", text)
    classes = to_int(first(r"Classes Built\s*:\s*(\d+)", text))
    jvm_status = first(r"JVM Status\s*:\s*([^\n]+)", text) or "NOT RUN"

    return {
        "tokens": tokens,
        "bnfRules": bnf_rules,
        "bnfTotal": 53,
        "semantic": semantic,
        "initialTac": initial_tac,
        "optimizedTac": optimized_tac,
        "folding": folding,
        "deadCode": dead_code,
        "reduction": reduction,
        "classes": classes,
        "jvmStatus": jvm_status.strip(),
    }


OPT_FIELDS = [
    ("passes", r"Total Optimization Passes"),
    ("eliminated", r"Instructions Eliminated"),
    ("constantFolding", r"Constant Folding Operations"),
    ("constantPropagation", r"Constant Value Propagations"),
    ("copyPropagation", r"Copy Propagations"),
    ("commonSubexpr", r"Common Subexpressions Elim"),
    ("deadBranches", r"Dead Branches Eliminated"),
    ("unreachable", r"Unreachable Code Eliminated"),
    ("deadStores", r"Dead Store Temporaries Freed"),
    ("labelsPruned", r"Unreferenced Labels Pruned"),
]


def parse_optimization_report(report: str) -> dict | None:
    """Pull the numeric summary out of <name>.opt_report.txt (None if absent)."""
    if not report.strip():
        return None

    result: dict = {}

    for key, label in OPT_FIELDS:
        value = grab(label + r"[^:\n]*:\s*(\d+)", report)
        result[key] = int(value) if value is not None else None

    pct = grab(r"Code Size Reduction\s*:\s*([\d.]+)", report)
    result["reductionPercent"] = float(pct) if pct is not None else None
    return result


# ---------------------------------------------------------------------------
# Diagnostics: turn real compiler output into structured records.
# Positions are only ever taken from the compiler's own text.
# ---------------------------------------------------------------------------

LEXER_RE = re.compile(
    r"^Lexer:\s*(unknown character '.*?')\s+at line (\d+)(?:\s*\[column (\d+)\])?\s*$"
)
PARSE_RE = re.compile(
    r"^Parse error at line (\d+):\s*(.*?)"
    r"(?:\s*\(near '(.*)'\))?"
    r"(?:\s*\[column (\d+)\])?\s*$"
)
SEM_RE = re.compile(
    r"^\s*\[Line (\d+)\]\s+(ERROR|WARNING):\s*(.*?)\s*$"
)
RUNTIME_RE = re.compile(
    r'^Exception in thread "([^"]*)"\s+([\w.$]+)(?::\s*(.*))?$'
)
BANNER_RE = re.compile(r"\|\s+PHASE\s+(\d):")


def parse_diagnostics(log: str, sem: str, output: str,
                      exit_code: int, ran: bool,
                      failed_stage: str | None) -> list[dict]:
    diags: list[dict] = []
    seen: set[tuple] = set()

    def add(stage, category, severity, line, column, message, raw, **extra):
        key = (category, line, column, message)
        if key in seen:
            return
        seen.add(key)
        record = {
            "stage": stage,
            "category": category,
            "severity": severity,
            "line": line,
            "column": column,
            "message": message,
            "raw": raw,
        }
        record.update({k: v for k, v in extra.items() if v is not None})
        diags.append(record)

    # 1. Lexical + syntax errors come from the compiler's stderr (in `log`).
    for raw in log.splitlines():
        stripped = raw.strip()

        m = LEXER_RE.match(stripped)
        if m:
            add("lexical", "lexical", "error", int(m.group(2)),
                int(m.group(3)) if m.group(3) else None,
                m.group(1), stripped)
            continue

        m = PARSE_RE.match(stripped)
        if m:
            add("syntax", "syntax", "error", int(m.group(1)),
                int(m.group(4)) if m.group(4) else None,
                m.group(2).strip(), stripped,
                near=m.group(3))

    # 2. Semantic errors are read from the .sem report (authoritative list).
    for raw in sem.splitlines():
        m = SEM_RE.match(raw)
        if m:
            severity = "error" if m.group(2) == "ERROR" else "warning"
            add("semantic", "semantic", severity, int(m.group(1)), None,
                m.group(3), raw.strip())

    # 3. Bytecode back-end failure.
    if "ASM bytecode generation failed" in log or "Optimized IR export failed" in log:
        detail = [ln.strip() for ln in log.splitlines()
                  if ln.strip().startswith("[!]") or
                  "UnsupportedClassVersionError" in ln or
                  "Exception" in ln]
        add("bytecode", "bytecode", "error", None, None,
            "Bytecode generation failed", "\n".join(detail[:6]) or "ASM backend failed",
            detail="\n".join(detail[:6]))

    # 4. Runtime errors come from the Mini JVM program output.
    if ran:
        lines = output.splitlines()
        for i, raw in enumerate(lines):
            m = RUNTIME_RE.match(raw.strip())
            if not m:
                continue
            location = None
            for follow in lines[i + 1:i + 4]:
                at = re.match(r"^\s*at\s+(.+?)\s*$", follow)
                if at:
                    location = at.group(1)
                    break
            message = m.group(2) + (": " + m.group(3) if m.group(3) else "")
            add("jvm", "runtime", "error", None, None, message,
                raw.strip(), location=location, thread=m.group(1))

        if "Mini JVM failed to load bytecode class" in log:
            add("jvm", "runtime", "error", None, None,
                "Mini JVM failed to load the generated class file",
                "Mini JVM failed to load bytecode class")

        if failed_stage == "jvm" and not any(d["category"] == "runtime" for d in diags):
            add("jvm", "runtime", "error", None, None,
                "Mini JVM reported an execution failure", "Mini JVM execution failure")

    # 5. Anything else that made the compiler exit non-zero without a diagnostic.
    if exit_code != 0 and not any(d["severity"] == "error" for d in diags):
        last_flag = ""
        for ln in log.splitlines():
            if ln.strip().startswith("[!]"):
                last_flag = ln.strip()
        add(failed_stage or "internal", "internal", "error", None, None,
            last_flag or f"Compiler exited with code {exit_code}",
            last_flag or f"exit code {exit_code}")

    for i, d in enumerate(diags, 1):
        d["id"] = f"d{i}"

    return diags


def extract_errors(log: str, sem: str) -> list[str]:
    """Legacy flat list of messages (kept for backward compatibility)."""
    parse_errors: list[str] = []
    semantic_errors: list[str] = []
    general: list[str] = []

    for line in log.splitlines():
        stripped = line.strip()
        match = re.match(r"^Parse error at line (\d+):\s*(.*)$", stripped)

        if match:
            message = f"[Line {match.group(1)}] ERROR: {match.group(2)}"
            if message not in parse_errors:
                parse_errors.append(message)
            continue

        if stripped.startswith("[!]"):
            if stripped == "[!] Parse failed. Aborting pipeline." and parse_errors:
                continue
            general.append(stripped)

    for line in sem.splitlines():
        stripped = line.strip()
        if re.match(r"\[Line \d+\]\s+ERROR:", stripped) and stripped not in semantic_errors:
            semantic_errors.append(stripped)

    return parse_errors + semantic_errors + general


def normalize_log_for_console(log: str) -> str:
    lines = log.splitlines()
    has_parse_error = any(
        re.match(r"^Parse error at line (\d+):", line.strip()) for line in lines
    )
    out: list[str] = []

    for line in lines:
        stripped = line.strip()
        match = re.match(r"^Parse error at line (\d+):\s*(.*)$", stripped)

        if match:
            indent = line[:len(line) - len(line.lstrip())]
            out.append(f"{indent}[Line {match.group(1)}] ERROR: {match.group(2)}")
            continue

        if stripped == "[!] Parse failed. Aborting pipeline." and has_parse_error:
            continue

        out.append(line)

    return "\n".join(out)


def echo_compile_to_console(class_name: str, log: str, exit_code: int) -> None:
    try:
        print()
        print("=" * 78)
        print(f"  WEB COMPILE: {class_name}.java   (exit {exit_code})")
        print("=" * 78)
        print(normalize_log_for_console(log).rstrip())
        print("=" * 78)
        print()
        sys.stdout.flush()
    except (BrokenPipeError, OSError):
        pass


# ---------------------------------------------------------------------------
# Stage status + timings
# ---------------------------------------------------------------------------

def read_timings(out_dir: Path, base: str) -> dict | None:
    """Parse <base>.timings.json written by the compiler (None if not present)."""
    raw = read_text(out_dir / f"{base}.timings.json")
    if not raw.strip():
        return None
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("stages"), list):
        return None
    return data


def build_stages(phases: dict, diags: list[dict], timings: dict | None,
                 exit_code: int, ran: bool, combined: str,
                 classes: list[dict]) -> list[dict]:
    """Status of each pipeline stage. Prefers the compiler's own measurements;
    falls back to inferring from artifacts when the compiler predates timings."""
    measured: dict[str, dict] = {}
    if timings:
        for item in timings["stages"]:
            if isinstance(item, dict) and item.get("key"):
                measured[item["key"]] = item

    failed_stage = (timings or {}).get("failedStage") if timings else None
    categories = {d["category"] for d in diags if d["severity"] == "error"}

    def derive(key: str) -> str:
        if key == "lexical":
            if not phases.get("tokens", "").strip():
                return "skipped"
            return "error" if "lexical" in categories else "ok"
        if key == "syntax":
            if "syntax" in categories:
                return "failed"
            return "ok" if phases.get("ast", "").strip() else "skipped"
        if key == "semantic":
            if "semantic" in categories:
                return "failed"
            return "ok" if phases.get("sem", "").strip() else "skipped"
        if key == "ir":
            return "ok" if phases.get("ir", "").strip() else "skipped"
        if key == "optimization":
            return "ok" if phases.get("optIr", "").strip() else "skipped"
        if key == "bytecode":
            if classes:
                return "ok"
            return "failed" if phases.get("optIr", "").strip() else "skipped"
        if key == "jvm":
            if not ran:
                return "skipped"
            m = re.search(r"Mini JVM Status:\s*([A-Z]+)", combined)
            if m:
                return {"SUCCESS": "ok", "FAILED": "failed"}.get(m.group(1), "skipped")
            return "failed" if "runtime" in categories else "skipped"
        return "skipped"

    first_failed = None
    stages: list[dict] = []

    for key, label in STAGES:
        if key in measured:
            status = measured[key].get("status", "skipped")
            us = measured[key].get("us")
            us = us if isinstance(us, (int, float)) and us >= 0 else None
            source = "compiler"
        else:
            status, us, source = derive(key), None, "derived"

        status = {"ok": "success"}.get(status, status)

        if status == "failed" and first_failed is None:
            first_failed = key

        note = ""
        if status == "skipped":
            if first_failed:
                note = f"Not reached: {dict(STAGES)[first_failed]} failed"
            elif key == "jvm" and not ran:
                note = "Execution was turned off for this run"
            elif key == "jvm" and "SKIPPED (no main)" in combined:
                note = "No main method to execute"
            elif failed_stage:
                note = f"Not reached: {dict(STAGES).get(failed_stage, failed_stage)} failed"

        stages.append({
            "key": key,
            "label": label,
            "status": status,
            "us": us,
            "source": source,
            "note": note,
        })

    return stages


def compiler_capabilities() -> dict:
    """Detect (by looking for marker strings in the binary) whether the compiler
    build includes stage timings and column tracking."""
    caps = {"stageTimings": False, "columns": False}
    try:
        data = COMPILER.read_bytes()
    except OSError:
        return caps
    caps["stageTimings"] = b"javacc-stage-timings" in data
    caps["columns"] = b"[column %d]" in data
    return caps


# ---------------------------------------------------------------------------
# Live progress (side channel polled by the UI while a request is running)
# ---------------------------------------------------------------------------

PROGRESS: dict[str, dict] = {}
PROGRESS_LOCK = threading.Lock()
PROGRESS_TTL = 900
PROGRESS_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,64}$")


def valid_progress_id(value) -> str | None:
    return value if isinstance(value, str) and PROGRESS_ID_RE.match(value) else None


def progress_start(pid: str | None, keys: list[str]) -> None:
    if not pid:
        return
    now = time.time()
    with PROGRESS_LOCK:
        for stale in [k for k, v in PROGRESS.items() if now - v["created"] > PROGRESS_TTL]:
            del PROGRESS[stale]
        PROGRESS[pid] = {
            "created": now,
            "done": False,
            "programs": {
                key: {"current": None, "reached": [], "finished": False}
                for key in keys
            },
        }


def progress_stage(pid: str | None, key: str, stage: str) -> None:
    if not pid:
        return
    with PROGRESS_LOCK:
        job = PROGRESS.get(pid)
        if not job or key not in job["programs"]:
            return
        entry = job["programs"][key]
        entry["current"] = stage
        if stage not in entry["reached"]:
            entry["reached"].append(stage)


def progress_program_done(pid: str | None, key: str) -> None:
    if not pid:
        return
    with PROGRESS_LOCK:
        job = PROGRESS.get(pid)
        if job and key in job["programs"]:
            job["programs"][key]["finished"] = True
            job["programs"][key]["current"] = None


def progress_done(pid: str | None) -> None:
    if not pid:
        return
    with PROGRESS_LOCK:
        job = PROGRESS.get(pid)
        if job:
            job["done"] = True


def progress_snapshot(pid: str) -> dict | None:
    with PROGRESS_LOCK:
        job = PROGRESS.get(pid)
        if not job:
            return None
        return json.loads(json.dumps(job))


# ---------------------------------------------------------------------------
# Running the compiler
# ---------------------------------------------------------------------------

def run_compiler(args: list[str], pid: str | None = None,
                 key: str | None = None) -> tuple[int, str]:
    """Run javacc, streaming its stdout so live progress can be reported.
    Returns (exit_code, combined stdout+stderr text)."""
    proc = subprocess.Popen(
        args,
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    state = {"timed_out": False}

    def kill():
        state["timed_out"] = True
        try:
            proc.kill()
        except OSError:
            pass

    timer = threading.Timer(COMPILE_TIMEOUT, kill)
    timer.daemon = True
    timer.start()
    chunks: list[bytes] = []

    try:
        for raw in iter(proc.stdout.readline, b""):
            chunks.append(raw)
            if pid and key:
                match = BANNER_RE.search(raw.decode("utf-8", errors="replace"))
                if match:
                    stage = PHASE_TO_STAGE.get(int(match.group(1)))
                    if stage:
                        progress_stage(pid, key, stage)
        proc.wait()
    finally:
        timer.cancel()
        try:
            proc.stdout.close()
        except OSError:
            pass

    if state["timed_out"]:
        raise subprocess.TimeoutExpired(args, COMPILE_TIMEOUT)

    return proc.returncode, b"".join(chunks).decode("utf-8", errors="replace")


def collect_artifacts(base: str, out_dir: Path) -> tuple[dict, list[dict]]:
    """Read every artifact the compiler wrote for <base> into memory."""

    def artifact(suffix: str) -> str:
        return read_text(out_dir / f"{base}{suffix}")

    phases = {
        "tokens": artifact(".tokens"),
        "bnf": artifact(".bnf"),
        "ast": artifact(".ast"),
        "sem": artifact(".sem"),
        "ir": artifact(".ir"),
        "optIr": artifact(".opt.ir"),
        "optReport": artifact(".opt_report.txt"),
        "tir": artifact(".opt.tir"),
        "bytecode": "",
        "javap": "",
        "output": artifact(".output"),
        "combined": artifact(".combined.txt"),
        "astSvg": artifact(".ast.svg"),
    }

    classes: list[dict] = []
    if out_dir.is_dir():
        for class_path in sorted(out_dir.glob("*.class")):
            raw = read_bytes(class_path)
            classes.append({
                "name": class_path.stem,
                "file": class_path.name,
                "size": len(raw),
                "base64": base64.b64encode(raw).decode("ascii"),
                "bytecode": read_text(out_dir / f"{class_path.stem}.bytecode"),
                "javap": read_text(out_dir / f"{class_path.stem}.javap"),
            })

    if len(classes) == 1:
        phases["bytecode"] = classes[0]["bytecode"]
        phases["javap"] = classes[0]["javap"]
    else:
        phases["bytecode"] = "\n".join(
            f"// ===== class {c['name']} =====\n{c['bytecode']}" for c in classes
        )
        phases["javap"] = "\n".join(
            f"// ===== class {c['name']} =====\n{c['javap']}" for c in classes
        )

    return phases, classes


def build_result(base: str, out_dir: Path, *, source: str, log: str,
                 exit_code: int, wall_ms: int, ran: bool,
                 verbose: bool) -> dict:
    """Assemble the full JSON result for one compiled program."""
    phases, classes = collect_artifacts(base, out_dir)
    metrics = parse_metrics(phases["combined"], log)
    timings = read_timings(out_dir, base)

    # Fallbacks derived from the artifacts themselves (real counts, never invented)
    if not isinstance(metrics.get("tokens"), int) and phases["tokens"].strip():
        metrics["tokens"] = max(len(phases["tokens"].splitlines()) - 1, 0)

    ast_lines = [ln for ln in phases["ast"].splitlines() if ln.strip()]
    metrics["astNodes"] = max(len(ast_lines) - 1, 0) if ast_lines else None

    failed_stage = (timings or {}).get("failedStage") if timings else None
    diags = parse_diagnostics(log, phases["sem"], phases["output"],
                              exit_code, ran, failed_stage)
    stages = build_stages(phases, diags, timings, exit_code, ran,
                          phases["combined"], classes)

    if exit_code != 0:
        outcome = "failed"
    elif any(d["severity"] == "error" for d in diags):
        outcome = "success_with_diagnostics"
    else:
        outcome = "success"

    if timings:
        timing_info = {
            "available": True,
            "totalUs": timings.get("totalUs"),
            "compileUs": timings.get("compileUs"),
            "executionUs": timings.get("executionUs") if (timings.get("executionUs") or -1) >= 0 else None,
            "details": timings.get("details") or {},
        }
    else:
        timing_info = {"available": False}

    return {
        "ok": exit_code == 0,
        "exitCode": exit_code,
        "outcome": outcome,
        "durationMs": wall_ms,
        "ran": ran,
        "verbose": verbose,
        "outDir": base,
        "source": source,
        "metrics": metrics,
        "optimization": parse_optimization_report(phases["optReport"]),
        "phases": phases,
        "classes": classes,
        "log": log,
        "errors": extract_errors(log, phases["sem"]),
        "diagnostics": diags,
        "stages": stages,
        "timings": timing_info,
    }


# ---------------------------------------------------------------------------
# Compile (single program from the editor)
# ---------------------------------------------------------------------------

def compile_source(code: str, run_jvm: bool, verbose: bool = False,
                   pid: str | None = None) -> dict:
    started = time.time()
    class_name = detect_class_name(code)

    if not class_name:
        raise ValueError(
            "No class declaration found. Add something like: "
            "public class Main { ... }"
        )

    if not re.fullmatch(r"[A-Za-z_$][A-Za-z0-9_$]{0,120}", class_name):
        raise ValueError("Invalid class name detected in the source.")

    if not COMPILER.is_file():
        raise RuntimeError(
            "The compiler executable was not found. Run build.bat in the project root first."
        )

    progress_start(pid, [class_name])

    try:
        # Everything that touches the shared workspace/output folders happens
        # under the lock so two requests can never trample each other's files.
        with COMPILE_LOCK:
            WORK_DIR.mkdir(exist_ok=True)

            for stale in WORK_DIR.glob("*.java"):
                stale.unlink(missing_ok=True)

            source_path = WORK_DIR / f"{class_name}.java"
            source_path.write_text(code, encoding="utf-8", newline="\n")

            out_dir = OUTPUT_ROOT / class_name
            shutil.rmtree(out_dir, ignore_errors=True)

            command = [str(COMPILER), f"web_workspace/{class_name}.java"]
            if not verbose:
                command.append("--brief")
            if not run_jvm:
                command.append("--no-run")

            exit_code, log = run_compiler(command, pid, class_name)
            echo_compile_to_console(class_name, log, exit_code)

            wall_ms = int((time.time() - started) * 1000)
            result = build_result(
                class_name, out_dir, source=code, log=log,
                exit_code=exit_code, wall_ms=wall_ms,
                ran=run_jvm, verbose=verbose,
            )
    finally:
        progress_program_done(pid, class_name)
        progress_done(pid)

    result["className"] = class_name
    result["sourceName"] = f"{class_name}.java"
    return result


# ---------------------------------------------------------------------------
# Parallel compile of selected sample programs
# ---------------------------------------------------------------------------

def run_one_sample(item: tuple[str, Path], pid: str | None) -> dict:
    rel, target = item
    started = time.time()
    stem = target.stem
    output_dir = OUTPUT_ROOT / stem
    source = read_text(target)
    key = rel

    # Remove previous artifacts so an old PASS can never be reused.
    shutil.rmtree(output_dir, ignore_errors=True)

    def failure(message: str) -> dict:
        wall = int((time.time() - started) * 1000)
        return {
            "name": target.name,
            "path": rel,
            "status": "FAIL",
            "exitCode": -1,
            "durationMs": wall,
            "output": message,
            "log": message,
            "runtimeOutput": "",
            "outcome": "failed",
            "source": source,
            "className": detect_class_name(source) or stem,
            "outDir": stem,
            "diagnostics": [{
                "id": "d1", "stage": "internal", "category": "internal",
                "severity": "error", "line": None, "column": None,
                "message": message, "raw": message,
            }],
            "stages": [],
            "timings": {"available": False},
            "metrics": {},
            "optimization": None,
            "phases": {},
            "classes": [],
            "errors": [message],
            "ran": True,
            "verbose": False,
        }

    try:
        exit_code, log = run_compiler(
            [str(COMPILER), rel.replace("\\", "/"), "--brief"], pid, key
        )
    except subprocess.TimeoutExpired:
        progress_program_done(pid, key)
        return failure("Execution timed out.")
    except Exception as exc:  # noqa: BLE001 - reported to the UI
        progress_program_done(pid, key)
        return failure(str(exc))

    wall_ms = int((time.time() - started) * 1000)
    result = build_result(
        stem, output_dir, source=source, log=log, exit_code=exit_code,
        wall_ms=wall_ms, ran=True, verbose=False,
    )

    runtime_output = result["phases"]["output"]
    report = result["phases"]["combined"]

    success = (
        exit_code == 0
        and re.search(r"Mini JVM Status:\s*SUCCESS", report, re.IGNORECASE) is not None
    )

    output = runtime_output or report or log
    if not success and log:
        output += "\n\n===== COMPILER LOG =====\n" + log

    result.update({
        "name": target.name,
        "path": rel,
        "status": "PASS" if success else "FAIL",
        "output": output,
        "runtimeOutput": runtime_output,
        "className": (result["classes"][0]["name"] if result["classes"]
                      else (detect_class_name(source) or stem)),
        "sourceName": target.name,
    })

    progress_program_done(pid, key)
    return result


def run_parallel(files: list[str], pid: str | None) -> dict:
    validated: list[tuple[str, Path]] = []

    for rel in files:
        target = safe_source_file(rel)
        if target is None:
            raise ValueError(f"Invalid sample file: {rel}")
        validated.append((rel, target))

    if len({t.stem for _, t in validated}) != len(validated):
        raise ValueError("Selected programs must have different filenames.")

    progress_start(pid, [rel for rel, _ in validated])
    started = time.time()

    try:
        # The lock keeps normal /api/compile requests out while the programs
        # run; the worker subprocesses themselves execute concurrently.
        with COMPILE_LOCK:
            with ThreadPoolExecutor(max_workers=MAX_PARALLEL) as executor:
                results = list(
                    executor.map(lambda item: run_one_sample(item, pid), validated)
                )
    finally:
        progress_done(pid)

    total_ms = int((time.time() - started) * 1000)

    return {
        "ok": all(r["status"] == "PASS" for r in results),
        "mode": "custom-parallel",
        "durationMs": total_ms,
        "count": len(results),
        "workers": min(MAX_PARALLEL, len(results)),
        "results": results,
    }


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

class Handler(BaseHTTPRequestHandler):
    server_version = "JavaCompilerIDE/2.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        pass

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError, BrokenPipeError)):
            return
        super().handle_error(request, client_address)

    def send_bytes(self, status: int, payload: bytes, content_type: str):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()

        try:
            self.wfile.write(payload)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def send_json(self, status: int, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_bytes(status, body, "application/json; charset=utf-8")

    def send_error_json(self, status: int, message: str):
        self.send_json(status, {"error": message})

    def read_json_body(self, limit: int = MAX_BODY_BYTES):
        """Return the parsed JSON object, or None after sending an error."""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0

        if length <= 0:
            self.send_error_json(400, "Empty request body.")
            return None

        if length > limit:
            self.send_error_json(413, "Request is too large (max 400 KB).")
            return None

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except (json.JSONDecodeError, UnicodeDecodeError) as exc:
            self.send_error_json(400, f"Invalid JSON: {exc}")
            return None

        if not isinstance(payload, dict):
            self.send_error_json(400, "Invalid request data.")
            return None

        return payload

    # -- GET routes ---------------------------------------------------------

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        try:
            if path == "/api/samples":
                self.send_json(200, list_samples())
                return

            if path == "/api/health":
                self.send_json(200, {
                    "ok": True,
                    "compilerFound": COMPILER.is_file(),
                    "compiler": COMPILER.name,
                    "capabilities": compiler_capabilities(),
                    "java": shutil.which("java") is not None,
                    "javap": shutil.which("javap") is not None,
                    "maxParallel": MAX_PARALLEL,
                    "platform": sys.platform,
                })
                return

            if path == "/api/progress":
                query = urllib.parse.parse_qs(parsed.query)
                pid = valid_progress_id((query.get("id") or [""])[0])
                snap = progress_snapshot(pid) if pid else None
                self.send_json(200, snap or {"done": False, "programs": {}, "unknown": True})
                return

            if path == "/api/source":
                query = urllib.parse.parse_qs(parsed.query)
                rel = (query.get("file") or [""])[0]
                target = safe_source_file(rel)

                if target is None:
                    self.send_error_json(404, "Source file not found.")
                    return

                self.send_json(200, {
                    "path": rel,
                    "name": target.name,
                    "code": read_text(target),
                })
                return

            if path in ("/", "/index.html"):
                self.send_static(WEB_DIR / "index.html")
                return

            relative = urllib.parse.unquote(path).lstrip("/")
            candidate = (WEB_DIR / relative).resolve()

            try:
                candidate.relative_to(WEB_DIR.resolve())
            except ValueError:
                self.send_error_json(404, "Not found.")
                return

            if candidate.is_file() and candidate.suffix.lower() != ".py":
                self.send_static(candidate)
            else:
                self.send_error_json(404, "Not found.")

        except Exception as exc:  # noqa: BLE001
            self.send_error_json(500, f"Server error: {exc}")

    # -- POST routes --------------------------------------------------------

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)

        # PARALLEL EXECUTION OF SELECTED SAMPLE PROGRAMS (2-4 programs).
        if parsed.path == "/api/parallel-selected":
            payload = self.read_json_body()
            if payload is None:
                return

            files = payload.get("files")

            if (
                not isinstance(files, list)
                or not all(isinstance(item, str) for item in files)
                or not 2 <= len(files) <= MAX_PARALLEL
            ):
                self.send_error_json(
                    400, f"Select between 2 and {MAX_PARALLEL} valid Java programs."
                )
                return

            if len(set(files)) != len(files):
                self.send_error_json(400, "Duplicate program selections are not allowed.")
                return

            if not COMPILER.is_file():
                self.send_error_json(500, "The compiler executable was not found. Run build.bat first.")
                return

            try:
                result = run_parallel(files, valid_progress_id(payload.get("progressId")))
                self.send_json(200, result)
            except ValueError as exc:
                self.send_error_json(400, str(exc))
            except Exception as exc:  # noqa: BLE001
                self.send_error_json(500, f"Custom parallel execution failed: {exc}")
            return

        # Run the project's existing 21-program serial or parallel test script.
        if parsed.path == "/api/batch-run":
            payload = self.read_json_body(limit=10_000)
            if payload is None:
                return

            mode = payload.get("mode")
            scripts = {
                "serial": ROOT / "run_all.bat",
                "parallel": ROOT / "run_parallel.ps1",
            }

            if mode not in scripts:
                self.send_error_json(400, "Mode must be 'serial' or 'parallel'.")
                return

            script = scripts[mode]

            if not script.is_file():
                self.send_error_json(404, f"{script.name} was not found in the project folder.")
                return

            if mode == "serial":
                command = ["cmd.exe", "/c", str(script)]
            else:
                command = [
                    "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
                    "-File", str(script),
                ]

            started = time.time()

            try:
                with COMPILE_LOCK:
                    proc = subprocess.run(
                        command, cwd=str(ROOT),
                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                        timeout=BATCH_TIMEOUT, check=False,
                    )

                self.send_json(200, {
                    "ok": proc.returncode == 0,
                    "mode": mode,
                    "exitCode": proc.returncode,
                    "durationMs": int((time.time() - started) * 1000),
                    "log": proc.stdout.decode("utf-8", errors="replace"),
                })

            except subprocess.TimeoutExpired:
                self.send_error_json(504, "Batch execution timed out after 15 minutes.")
            except FileNotFoundError:
                self.send_error_json(
                    501,
                    "The batch scripts need Windows (cmd.exe / powershell.exe), "
                    "which is not available on this machine.",
                )
            except Exception as exc:  # noqa: BLE001
                self.send_error_json(500, f"Batch execution failed: {exc}")
            return

        if parsed.path != "/api/compile":
            self.send_error_json(404, "Not found.")
            return

        payload = self.read_json_body()
        if payload is None:
            return

        code = payload.get("code", "")
        run_jvm = bool(payload.get("run", True))
        verbose = bool(payload.get("verbose", False))
        pid = valid_progress_id(payload.get("progressId"))

        if not isinstance(code, str) or not code.strip():
            self.send_error_json(400, "No source code supplied.")
            return

        try:
            self.send_json(200, compile_source(code, run_jvm, verbose, pid))
        except ValueError as exc:
            self.send_error_json(400, str(exc))
        except subprocess.TimeoutExpired:
            self.send_error_json(504, "Compilation timed out. Try a smaller program.")
        except Exception as exc:  # noqa: BLE001
            self.send_error_json(500, f"Compilation failed: {exc}")

    # -- static files -------------------------------------------------------

    def send_static(self, path: Path):
        try:
            data = path.read_bytes()
        except OSError:
            self.send_error_json(404, "Not found.")
            return

        content_type = MIME_TYPES.get(path.suffix.lower(), "application/octet-stream")
        self.send_bytes(200, data, content_type)


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

class QuietThreadingHTTPServer(ThreadingHTTPServer):
    """Silence normal client-disconnect tracebacks."""

    daemon_threads = True

    def handle_error(self, request, client_address):
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionResetError, ConnectionAbortedError,
                            BrokenPipeError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def main() -> int:
    if not COMPILER.is_file():
        print("[!] The compiler (javacc.exe) was not found in the project root.")
        print("    Build it first with:  build.bat")
        return 1

    open_browser = "--no-browser" not in sys.argv
    port = DEFAULT_PORT
    httpd = None

    for candidate in range(port, port + 12):
        try:
            httpd = QuietThreadingHTTPServer(("127.0.0.1", candidate), Handler)
            port = candidate
            break
        except OSError:
            continue

    if httpd is None:
        print("[!] Could not bind to a local port (8000-8011).")
        return 1

    url = f"http://127.0.0.1:{port}/"
    caps = compiler_capabilities()

    print()
    print("  ==================================================")
    print("            JAVA COMPILER IDE - WEB UI")
    print("  ==================================================")
    print(f"  URL    : {url}")
    print("  Phases : scanner, parser, semantic, TAC, optimizer, bytecode, run")
    print(f"  Stage timings in compiler build : {'yes' if caps['stageTimings'] else 'NO - run build.bat to enable'}")
    print(f"  Column numbers in compiler build: {'yes' if caps['columns'] else 'NO - run build.bat to enable'}")
    print("  Stop   : Ctrl+C")
    print()

    if open_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n  Server stopped.")
    finally:
        httpd.server_close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
