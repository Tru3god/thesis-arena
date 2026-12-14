#!/usr/bin/env python3
"""Read-only all-ref scan. Only allowlisted metadata can leave the scanner process."""
import argparse
import base64
import collections
import io
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tarfile
import tempfile

JWT = re.compile(r"eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+")
TOKEN_PATH = re.compile(r"(?:CG-[A-Za-z0-9]{20,64}|sb_secret_[A-Za-z0-9_-]{20,}|privy_app_secret_[A-Za-z0-9_-]{16,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)")
PUBLIC = {"public_supabase_anon_key", "public_supabase_publishable_key", "reviewed_nonsecret_literal"}
# Exact generic-rule/path/value fingerprints; never skip a file.
# The capped-fee migration repeats the same public USDC mint reviewed in PR #104.
REVIEWED_NONSECRETS = {
    "docs/interface-polish-review.md": "1c18c8bd7486543bb689aa9b7e66f22dee23f4fa6d6a3d3e8c4603c5ab169cab",
    "scripts/test_audit_git_history.py": "1c18c8bd7486543bb689aa9b7e66f22dee23f4fa6d6a3d3e8c4603c5ab169cab",
    "scripts/test-no-wallet-build.mjs": "5fbd787fc20ee6e60c0a22c1c80899a96cf4911fe661f0c8f5667784515d7100",
    "supabase/migrations/20261009220518_direct_research_checkout.sql": "f249bbf137c2e667140519a7e8db0c5ff45a3cb7ad0b26a5ab828657a6c83e24",
    "supabase/migrations/20261214090959_commerce_capped_usdc_fees.sql": "f249bbf137c2e667140519a7e8db0c5ff45a3cb7ad0b26a5ab828657a6c83e24",
}

def classify_finding(item, path):
    secret = str(item.get("Secret", ""))
    if (item.get("RuleID") == "generic-api-key" and path in REVIEWED_NONSECRETS
            and hashlib.sha256(secret.encode()).hexdigest() == REVIEWED_NONSECRETS[path]):
        return "reviewed_nonsecret_literal"
    return classify(secret)

def classify(secret):
    """Public browser key classification is narrow; everything else needs review."""
    if re.fullmatch(r"sb_publishable_[A-Za-z0-9_-]{20,}", secret):
        return "public_supabase_publishable_key"
    token = JWT.fullmatch(secret)
    if token:
        try:
            body = secret.split(".")[1]
            payload = json.loads(base64.urlsafe_b64decode(body + "=" * (-len(body) % 4)))
            if (payload.get("role") == "anon" and payload.get("iss") == "supabase"
                    and isinstance(payload.get("ref"), str) and payload["ref"]
                    and set(payload) <= {"iss", "ref", "role", "iat", "exp"}):
                return "public_supabase_anon_key"
        except (ValueError, UnicodeError, AttributeError):
            pass
    return "review_required"

def text(value):
    return TOKEN_PATH.sub("[credential-redacted]", str(value))[:2048]

def sanitize(item, scope, head_root=None):
    path = str(item.get("File", ""))
    if head_root and path.startswith(str(head_root) + os.sep):
        path = path[len(str(head_root)) + 1:]
    commit = str(item.get("Commit", ""))
    return {
        "scope": scope,
        "rule": text(item.get("RuleID", "unknown")),
        "file": text(path),
        "line": int(item.get("StartLine", 0)),
        "commit": commit if re.fullmatch(r"[0-9a-f]{40}", commit) else None,
        "classification": classify_finding(item, path),
    }

def git(repo, *args, input=None):
    return subprocess.run(["git", "-C", str(repo), *args], input=input,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True).stdout

def keypair_objects(repo):
    """Catch Solana JSON keypairs, including deleted files missed by text patterns."""
    listing = git(repo, "rev-list", "--objects", "--all").decode().splitlines()
    paths = {}
    for line in listing:
        sha, _, path = line.partition(" ")
        if path:
            paths.setdefault(sha, path)
    info = git(repo, "cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)",
               input=("\n".join(paths) + "\n").encode()).decode().splitlines()
    findings, counts = [], {"blobs": 0, "blob_bytes": 0, "large_blobs": 0}
    proc = subprocess.Popen(["git", "-C", str(repo), "cat-file", "--batch"],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    try:
        for line in info:
            sha, kind, size = line.split()
            if kind != "blob":
                continue
            size = int(size)
            counts["blobs"] += 1
            counts["blob_bytes"] += size
            if size > 5 * 1024 * 1024:
                counts["large_blobs"] += 1
                continue
            proc.stdin.write((sha + "\n").encode())
            proc.stdin.flush()
            header = proc.stdout.readline().split()
            if len(header) != 3 or header[1] != b"blob":
                raise RuntimeError("Git object read failed")
            raw = proc.stdout.read(int(header[2]))
            proc.stdout.read(1)
            if not raw.lstrip().startswith(b"["):
                continue
            try:
                data = json.loads(raw)
            except (ValueError, UnicodeError):
                continue
            if (isinstance(data, list) and len(data) == 64 and
                    all(type(v) is int and 0 <= v <= 255 for v in data)):
                findings.append({"scope": "all_git_objects", "rule": "solana-keypair-json",
                                 "file": text(paths[sha]), "line": 1, "commit": None,
                                 "object": sha, "classification": "review_required"})
    finally:
        proc.stdin.close()
        proc.stdout.close()
        proc.wait()
    return findings, counts

def scan(binary, repo, config, out):
    out.parent.mkdir(parents=True, exist_ok=True)
    out.unlink(missing_ok=True)
    if git(repo, "rev-parse", "--is-shallow-repository").strip() != b"false":
        raise RuntimeError("Full history is required; shallow checkout refused")
    refs = git(repo, "for-each-ref", "--format=%(refname)").decode().splitlines()
    version = subprocess.run([str(binary), "version"], check=True, capture_output=True, text=True).stdout.strip()
    coverage = {
        "head": git(repo, "rev-parse", "HEAD").decode().strip(),
        "commits": int(git(repo, "rev-list", "--all", "--count")),
        "branch_refs": len([r for r in refs if r.startswith("refs/remotes/origin/") and not r.endswith("/HEAD")]),
        "pull_request_refs": len([r for r in refs if r.startswith("refs/remotes/pull/") and r.endswith("/head")]),
        "tag_refs": len([r for r in refs if r.startswith("refs/tags/")]),
        "scanner": version,
    }
    result = []
    # Raw scanner output is never printed/uploaded and is removed even on failure.
    with tempfile.TemporaryDirectory(prefix="thesis-secret-scan-") as temporary:
        root = Path(temporary)
        empty_ignore = root / "empty-ignore"
        empty_ignore.write_text("")
        common = ["--config", str(config), "--gitleaks-ignore-path", str(empty_ignore),
                  "--ignore-gitleaks-allow", "--max-decode-depth", "2", "--no-banner",
                  "--no-color", "--redact=0", "--report-format", "json"]
        head = root / "head"
        head.mkdir()
        archive = git(repo, "archive", "HEAD")
        with tarfile.open(fileobj=io.BytesIO(archive)) as tar:
            tar.extractall(head, filter="data")
        for scope, command in [
            ("all_git_history", ["git", "--log-opts=--all --full-history", str(repo)]),
            ("current_head", ["dir", str(head)]),
        ]:
            report = root / (scope + ".json")
            code = subprocess.run([str(binary), *command, *common, "--report-path", str(report)],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode
            if code not in (0, 1) or not report.exists():
                raise RuntimeError("Credential scanner failed; a clean result cannot be claimed")
            items = json.loads(report.read_text()) or []
            result.extend(sanitize(item, scope, head) for item in items)
        extra, objects = keypair_objects(repo)
        result.extend(extra)
        coverage.update(objects)
    unique = {json.dumps(row, sort_keys=True): row for row in result}
    rows = sorted(unique.values(), key=lambda r: (r["classification"], r["file"], r["rule"], r.get("commit") or "", r["line"]))
    review = [r for r in rows if r["classification"] not in PUBLIC]
    report = {"coverage": coverage, "findings": rows,
              "counts": dict(collections.Counter(r["classification"] for r in rows)),
              "review_required": len(review),
              "limitations": ["Pattern scan; no live credential validation was performed.",
                              "Unreachable objects and external artifacts, issues and logs are outside this scan.",
                              "Public browser keys remain subject to database RLS and permission review."]}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(report, indent=2) + "\n")
    print("AUDIT_SUMMARY " + json.dumps({k: report[k] for k in ("coverage", "counts", "review_required")}))
    groups = collections.defaultdict(list)
    for row in rows:
        groups[(row["classification"], row["rule"], row["file"])].append(row)
    for (classification, rule, path), matches in sorted(groups.items()):
        print("AUDIT_LOCATION " + json.dumps({"classification": classification, "rule": rule,
              "file": path, "occurrences": len(matches),
              "commits": sorted({m["commit"] for m in matches if m.get("commit")})[:10],
              "lines": sorted({m["line"] for m in matches})[:20]}))
    return 1 if review or coverage["large_blobs"] else 0

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--repo", type=Path, default=Path("."))
    parser.add_argument("--config", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    return scan(args.binary.resolve(), args.repo.resolve(), args.config.resolve(), args.out.resolve())

if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print("AUDIT_ERROR Scan incomplete; inspect configuration and retry. No clean-history claim is valid.")
        sys.exit(2)
