import hashlib
import json
import re
import subprocess
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
EVIDENCE_PATH = ROOT / "specs/003-accounting-foundation/evidence/t159-red-evidence.json"
GRAPH_PATH = ROOT / "specs/003-accounting-foundation/posting-tasks.md"
ADDENDUM_PATH = ROOT / "specs/003-accounting-foundation/posting-addendum.md"
TEST_PATH = ROOT / "backend/api/test/contract/story4-posting.contract-spec.ts"
EXACT_COMMAND = (
    "npm test -- --config test/jest-contract.json --runInBand "
    "--runTestsByPath test/contract/story4-posting.contract-spec.ts"
)
REVIEWED_TEST_SHA256 = "4d1830441deaddc3f73521c0068c9f98c2f03739de0da10437794da26d4c7418"
EXACT_COVERAGE = {
    "effective-operation-bearer-security",
    "booted-runtime-unauthenticated-401",
    "anchored-strong-etag-request-and-response",
    "closed-exact-command-and-success-schemas",
    "resolved-inherited-parameters",
    "complete-openapi-and-runtime-route-exclusivity",
    "exact-per-operation-statuses",
    "localized-stable-closed-errors",
    "public-uuid-only-and-no-native-leakage",
    "scope-pagination-correlation-and-non-mutating-reads",
    "exact-accept-language-localization-contract",
    "exact-success-response-headers",
    "openapi-3.0-compatible-unions-and-nullability",
}


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def blob_oid(path: Path) -> str:
    return subprocess.run(
        ["git", "hash-object", str(path.relative_to(ROOT))],
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


class T159RedEvidenceTests(unittest.TestCase):
    def setUp(self) -> None:
        self.record = json.loads(EVIDENCE_PATH.read_text(encoding="utf-8"))

    def test_record_is_exactly_bound_to_reviewed_test_graph_and_addendum(self) -> None:
        self.assertEqual(self.record["schemaVersion"], 2)
        self.assertEqual(self.record["taskId"], "T159")
        self.assertEqual(
            self.record["testPath"],
            "backend/api/test/contract/story4-posting.contract-spec.ts",
        )
        self.assertEqual(self.record["workingDirectory"], "backend/api")
        self.assertEqual(self.record["exactCommand"], EXACT_COMMAND)
        self.assertEqual(sha256(TEST_PATH), REVIEWED_TEST_SHA256)
        self.assertEqual(self.record["testContentSha256"], REVIEWED_TEST_SHA256)

        graph = self.record["commissionedGraph"]
        self.assertEqual(graph["path"], str(GRAPH_PATH.relative_to(ROOT)))
        self.assertEqual(graph["reviewHead"], "c3baffc114e718b2706660f2fc3039a032ed8ebe")
        self.assertEqual(graph["sha256"], sha256(GRAPH_PATH))
        self.assertEqual(graph["gitBlobOid"], blob_oid(GRAPH_PATH))

        addendum = self.record["normativeAddendum"]
        self.assertEqual(addendum["path"], str(ADDENDUM_PATH.relative_to(ROOT)))
        self.assertEqual(addendum["version"], "1.1")
        self.assertEqual(addendum["sha256"], sha256(ADDENDUM_PATH))
        self.assertEqual(addendum["gitBlobOid"], blob_oid(ADDENDUM_PATH))

    def test_semantic_coverage_is_complete_and_fail_closed(self) -> None:
        self.assertEqual(set(self.record["semanticCoverage"]), EXACT_COVERAGE)
        self.assertEqual(len(self.record["semanticCoverage"]), len(EXACT_COVERAGE))

        source = TEST_PATH.read_text(encoding="utf-8")
        self.assertNotIn("arrayContaining", source)
        self.assertNotRegex(source, r"JSON\.stringify\([^\n]+\)\.(?:toMatch|toContain)")
        self.assertIn("Object.prototype.hasOwnProperty.call(op, 'security')", source)
        self.assertIn("effectiveParameters", source)
        self.assertIn("assertClosedObject", source)
        self.assertIn("assertPublicClosedSchema", source)
        self.assertIn("AUTHORIZED_OPENAPI", source)
        self.assertIn("AUTHORIZED_RUNTIME", source)
        self.assertIn("controllerOperations()", source)
        self.assertIn("dispatchUnauthenticated(app, method, concrete)", source)
        self.assertIn("new IncomingMessage", source)
        self.assertIn("registered: true", source)
        self.assertIn("status: 401", source)
        self.assertIn("Accept-Language", source)
        self.assertIn("SUCCESS_SCHEMAS", source)
        self.assertIn("declares exact response headers on every success outcome", source)
        self.assertNotRegex(source, r"type:\s*\[[^\]]+\]")
        self.assertIn("EXACT_STATUSES", source)
        self.assertIn("STRONG_ETAG_PATTERN", source)
        self.assertIn("new RegExp(STRONG_ETAG_PATTERN)", source)

        story_four_source = source.split(
            "const STORY_FOUR_OPERATIONS", 1
        )[1].split("const AUTHORIZED_OPENAPI", 1)[0]
        route_literals = set(
            re.findall(r"\['(?:get|post)', '([^']+)'\]", story_four_source)
        )
        self.assertEqual(
            route_literals,
            {
                "/drafts/{draftId}/posting-preview",
                "/drafts/{draftId}/post",
                "/posting-approvals",
                "/posting-approvals/{approvalId}",
                "/posting-approvals/{approvalId}/approve",
                "/posted-entries/{entryId}",
                "/sources/{sourceId}/posted-entries",
            },
        )

    def test_result_counts_and_failure_reasons_are_real_and_only_intended_red(self) -> None:
        result = self.record["result"]
        self.assertEqual(
            {key: result[key] for key in (
                "exitStatus",
                "testSuiteCount",
                "discoveredTestCount",
                "passedTestCount",
                "failedTestCount",
                "skippedTestCount",
                "runtimeErrorSuiteCount",
            )},
            {
                "exitStatus": 1,
                "testSuiteCount": 1,
                "discoveredTestCount": 32,
                "passedTestCount": 0,
                "failedTestCount": 32,
                "skippedTestCount": 0,
                "runtimeErrorSuiteCount": 0,
            },
        )
        self.assertEqual(
            result["expectedFailureAssertions"],
            {
                "openApiSurface": {"expected": 7, "observed": 0},
                "runtimeSurface": {"expected": 7, "observed": 0},
                "unauthenticatedRouteContracts": {
                    "expected401": 7,
                    "observedMissingRoute": 7,
                },
            },
        )
        reason = result["observedIntendedFailureReason"]
        for fact in (
            "compiled",
            "booted a real Nest AccountingModule application",
            "production BearerAuthGuard",
            "zero of the seven",
            "All 32",
            "no skips",
            "runtime-error suites",
            "unrelated failures",
        ):
            self.assertIn(fact, reason)
        self.assertNotRegex(reason.lower(), r"(?:placeholder|todo|unknown|not run)")


if __name__ == "__main__":
    unittest.main()
