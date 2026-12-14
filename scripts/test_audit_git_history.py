import base64
import contextlib
import importlib.util
import io
import json
import os
import re
from pathlib import Path
import subprocess
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("audit", Path(__file__).with_name("audit-git-history.py"))
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)

def jwt(payload):
    def enc(value):
        return base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")
    return enc({"alg": "HS256", "typ": "JWT"}) + "." + enc(payload) + "." + ("x" * 40)

class ReportTests(unittest.TestCase):
    def test_public_classification_requires_a_narrow_supabase_browser_key(self):
        anon = jwt({"iss": "supabase", "ref": "fixtureproject", "role": "anon", "iat": 1, "exp": 2})
        self.assertEqual(audit.classify(anon), "public_supabase_anon_key")
        self.assertEqual(audit.classify(jwt({"iss": "supabase", "ref": "fixture", "role": "service_role"})), "review_required")
        self.assertEqual(audit.classify(jwt({"iss": "supabase", "ref": "fixture", "role": "anon", "sub": "user"})), "review_required")
        self.assertEqual(audit.classify("sb_publishable_" + "x" * 32), "public_supabase_publishable_key")
        self.assertEqual(audit.classify("sb_secret_" + "x" * 32), "review_required")
        self.assertEqual(audit.classify("sb_publishable_"), "review_required")
        self.assertEqual(audit.classify("REDACTED"), "review_required")

    def test_reviewed_literals_require_exact_rule_path_and_value(self):
        item = {"Secret": "cancellation/refund", "RuleID": "generic-api-key"}
        path = "docs/interface-polish-review.md"
        self.assertEqual(audit.classify_finding(item, path), "reviewed_nonsecret_literal")
        self.assertEqual(audit.classify_finding(item, "other.md"), "review_required")
        self.assertEqual(audit.classify_finding({**item, "RuleID": "other-rule"}, path), "review_required")
        self.assertEqual(audit.classify_finding({**item, "Secret": "different-value"}, path), "review_required")
        self.assertEqual(audit.classify_finding({**item, "Secret": "sb_secret_" + "x" * 32}, path), "review_required")

    def test_capped_fee_migration_only_exempts_the_exact_public_mint(self):
        path = "supabase/migrations/20261214090959_commerce_capped_usdc_fees.sql"
        original = (Path(__file__).resolve().parent.parent / "supabase/migrations/20261009220518_direct_research_checkout.sql").read_text()
        mint = re.search("token_address='([^']+)'", original).group(1)
        item = {"Secret": mint, "RuleID": "generic-api-key"}
        self.assertEqual(audit.classify_finding(item, path), "reviewed_nonsecret_literal")
        self.assertEqual(audit.classify_finding(item, "other.sql"), "review_required")
        self.assertEqual(audit.classify_finding({**item,"Secret":"sb_secret_"+"x"*32}, path), "review_required")
        self.assertEqual(audit.classify_finding({**item,"RuleID":"other-rule"}, path), "review_required")

    def test_only_metadata_can_leave_raw_report(self):
        secret = "CG-" + "aBcD012345" * 3
        item = {"Secret": secret, "Match": secret, "Line": secret, "Message": secret,
                "File": "src/config.ts", "RuleID": "test-rule", "StartLine": 7,
                "Commit": "a" * 40, "Fingerprint": secret, "Author": secret}
        cleaned = audit.sanitize(item, "all_git_history")
        self.assertNotIn(secret, json.dumps(cleaned))
        self.assertEqual(set(cleaned), {"scope", "rule", "file", "line", "commit", "classification"})
        item["File"] = secret + ".txt"
        self.assertNotIn(secret, json.dumps(audit.sanitize(item, "current_head")))

    def test_pull_head_fetch_coexists_with_checkout_merge_ref(self):
        workflow = Path(__file__).resolve().parents[1] / ".github/workflows/credential-audit.yml"
        mapping = re.search(r"'(\+refs/pull/[^']+)'", workflow.read_text()).group(1)
        with tempfile.TemporaryDirectory() as root:
            source, target = Path(root) / "source", Path(root) / "target"
            subprocess.run(["git", "init", "-q", str(source)], check=True)
            def git(repo, *args):
                return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)
            git(source, "config", "user.name", "Fixture")
            git(source, "config", "user.email", "fixture@example.invalid")
            (source / "README.md").write_text("Fixture\n")
            git(source, "add", ".")
            git(source, "commit", "-qm", "Fixture")
            git(source, "update-ref", "refs/pull/7/head", "HEAD")
            git(source, "update-ref", "refs/pull/7/merge", "HEAD")
            subprocess.run(["git", "clone", "-q", str(source), str(target)], check=True)
            git(target, "fetch", "origin", "+refs/pull/7/merge:refs/remotes/pull/7/merge")
            git(target, "fetch", "origin", mapping)
            refs = git(target, "for-each-ref", "--format=%(refname)", "refs/remotes/pull/").stdout.decode()
            self.assertIn("refs/remotes/pull/7/head", refs)
            self.assertIn("refs/remotes/pull/7/merge", refs)

    def test_shallow_history_is_refused(self):
        with tempfile.TemporaryDirectory() as root:
            repo = Path(root)
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
            # Refusal is tested through the parser's initial Git query, without a scanner call.
            from unittest.mock import patch
            with patch.object(audit, "git", return_value=b"true\n"):
                with self.assertRaisesRegex(RuntimeError, "shallow"):
                    audit.scan(Path("unused"), repo, Path("unused"), repo / "report.json")

    def test_real_scanner_covers_deleted_secrets_and_keypairs_without_logging_values(self):
        binary = os.environ.get("GITLEAKS_BIN")
        if not binary:
            self.skipTest("Set GITLEAKS_BIN for the pinned scanner integration check")
        config = Path(__file__).resolve().parents[1] / ".github/gitleaks-history.toml"
        with tempfile.TemporaryDirectory() as root:
            repo = Path(root) / "repo"
            subprocess.run(["git", "init", "-q", str(repo)], check=True)
            def git(*args):
                return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)
            git("config", "user.name", "Audit fixture")
            git("config", "user.email", "fixture@example.invalid")
            secret = "CG-" + "aBcD012345" * 3
            (repo / "history-only.txt").write_text("COINGECKO_DEMO_API_KEY=" + secret + "\n")
            (repo / "fixture-keypair.json").write_text(json.dumps(list(range(64))))
            git("add", ".")
            git("commit", "-qm", "Synthetic historical fixtures")
            git("rm", "history-only.txt", "fixture-keypair.json")
            (repo / "README.md").write_text("Current files have no credentials.\n")
            git("add", ".")
            git("commit", "-qm", "Delete fixtures from current tree")
            output = io.StringIO()
            report = Path(root) / "sanitized.json"
            with contextlib.redirect_stdout(output):
                code = audit.scan(Path(binary), repo, config, report)
            data = json.loads(report.read_text())
            self.assertEqual(code, 1)
            self.assertEqual(data["coverage"]["commits"], 2)
            self.assertTrue(any(r["rule"] == "solana-keypair-json" for r in data["findings"]))
            self.assertTrue(any(r["file"] == "history-only.txt" for r in data["findings"]))
            self.assertFalse(any(r["scope"] == "current_head" for r in data["findings"]))
            self.assertNotIn(secret, report.read_text())
            self.assertNotIn(secret, output.getvalue())
            self.assertNotIn("Secret", report.read_text())

if __name__ == "__main__":
    unittest.main()
