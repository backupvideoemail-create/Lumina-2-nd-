"""Mocked guard tests. No network and no real Play API calls."""
import hashlib
import json
import re
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import MagicMock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import play_api as p  # noqa: E402

SHA = "a" * 40
WORKFLOWS = p.ROOT / ".github/workflows"


def fake_service(tracks=None, language="en-US"):
    service = MagicMock()
    edits = service.edits.return_value
    edits.insert.return_value.execute.return_value = {"id": "E1"}
    edits.tracks.return_value.list.return_value.execute.return_value = {
        "tracks": tracks if tracks is not None else [{"track": "qa"}, {"track": "production"}]}
    edits.bundles.return_value.upload.return_value.execute.return_value = {"versionCode": 7}
    edits.details.return_value.get.return_value.execute.return_value = {
        "defaultLanguage": language, "contactWebsite": p.WEBSITE}
    edits.listings.return_value.list.return_value.execute.return_value = {"listings": []}
    edits.testers.return_value.get.return_value.execute.return_value = {}
    return service, edits


class UploadTests(unittest.TestCase):
    def test_draft_on_internal_track_only(self):
        service, edits = fake_service()
        self.assertEqual(p.upload(service, "media"), 7)
        call = edits.tracks.return_value.update.call_args.kwargs
        self.assertEqual(call["track"], "qa")
        self.assertEqual(call["body"]["releases"], [{"status": "draft", "versionCodes": ["7"]}])
        edits.commit.assert_called_once()

    def test_keeps_completed_release(self):
        old = {"status": "completed", "versionCodes": ["3"]}
        service, edits = fake_service([{"track": "qa", "releases": [old, {"status": "draft"}]}])
        p.upload(service, "media")
        releases = edits.tracks.return_value.update.call_args.kwargs["body"]["releases"]
        self.assertEqual(releases, [old, {"status": "draft", "versionCodes": ["7"]}])

    def test_missing_track_commits_nothing(self):
        service, edits = fake_service([{"track": "production"}])
        with self.assertRaises(p.GuardError):
            p.upload(service, "media")
        edits.bundles.return_value.upload.assert_not_called()
        edits.commit.assert_not_called()
        edits.delete.assert_called_once()


class ManifestTests(unittest.TestCase):
    def run_verify(self, sha=SHA, **change):
        with tempfile.TemporaryDirectory() as tmp:
            aab, path = Path(tmp, "a.aab"), Path(tmp, "m.json")
            aab.write_bytes(b"bundle")
            release = {"built": True, "jarsignerVerified": True, "keystoreMatchesAabSigner": True,
                       "rawAabSha256": hashlib.sha256(b"bundle").hexdigest()}
            manifest = {"commitSha": SHA, "gitBranch": "main", "androidFirebaseConfigVerified": True,
                        "releaseVerification": release}
            for key, value in change.items():
                (release if key in release else manifest)[key] = value
            path.write_text(json.dumps(manifest))
            p.verify_release(aab, path, sha)

    def test_valid(self):
        self.run_verify()

    def test_each_mismatch_fails_closed(self):
        for change in ({"commitSha": "b" * 40}, {"gitBranch": "x"}, {"rawAabSha256": "0"},
                       {"jarsignerVerified": False}, {"keystoreMatchesAabSigner": False},
                       {"built": False}, {"androidFirebaseConfigVerified": False}):
            with self.subTest(change=change), self.assertRaises(p.GuardError):
                self.run_verify(**change)

    def test_bad_sha_and_missing_manifest(self):
        with self.assertRaises(p.GuardError):
            self.run_verify(sha="")
        with self.assertRaises(p.GuardError):
            p.verify_release(__file__, "/nonexistent", SHA)


class VersionCodeTests(unittest.TestCase):
    def test_reads_version_code_from_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, "a.aab")
            with zipfile.ZipFile(path, "w") as bundle:
                bundle.writestr("base/manifest/AndroidManifest.xml",
                                b"\x0a\x03uri\x12\x0bversionCode\x1a\x03297(\x01")
            self.assertEqual(p.aab_version_code(path), 297)


class ListingAndTesterTests(unittest.TestCase):
    folder = p.ROOT / "play/listing/default"

    def test_dry_run_saves_nothing(self):
        service, edits = fake_service()
        self.assertFalse(p.update_listing(service, self.folder, False, MagicMock()))
        edits.commit.assert_not_called()
        edits.details.return_value.patch.assert_not_called()

    def test_apply_sets_only_the_website_detail(self):
        service, edits = fake_service()
        self.assertTrue(p.update_listing(service, self.folder, True, MagicMock()))
        self.assertEqual(edits.details.return_value.patch.call_args.kwargs["body"],
                         {"contactWebsite": "https://ai-prime-studio.ai.studio"})
        edits.commit.assert_called_once()

    def test_testers_guard(self):
        service, edits = fake_service()
        with self.assertRaises(p.GuardError):
            p.set_testers(service, "someone@example.com", True)
        self.assertFalse(p.set_testers(service, "team@googlegroups.com", False))
        edits.commit.assert_not_called()


class ProductTests(unittest.TestCase):
    approved = json.loads((p.ROOT / "play/approved_products.json").read_text())

    def test_missing_and_wrong_price_reported(self):
        self.assertEqual(len(p.compare_products(self.approved, [], [])), 7)
        wrong = [{"productId": "topup_49", "purchaseOptions": [{"regionalPricingAndAvailabilityConfigs": [
            {"regionCode": "IN", "price": {"units": "59"}}]}]}]
        self.assertTrue(any("found [59.0]" in x for x in p.compare_products(self.approved, [], wrong)))


    def test_reports_plan_and_offer_ids(self):
        subs = [{"productId": "s", "basePlans": [{"basePlanId": "b", "state": "DRAFT"}]}]
        lines = p.describe_subscriptions(subs, lambda product, plan: [{"offerId": "o", "phases": [
            {"duration": "P1D", "recurrenceCount": 1}]}])
        self.assertIn("basePlanId=b", lines[0])
        self.assertIn("offerId=o", lines[1])


class WorkflowTests(unittest.TestCase):
    def test_play_workflows_are_locked_down(self):
        for name in ("play-check.yml", "play-internal-upload.yml", "play-manage.yml"):
            text = (WORKFLOWS / name).read_text()
            with self.subTest(name):
                self.assertNotIn("secrets.", text)
                self.assertNotIn("pull_request", text)
                self.assertNotIn("push:", text)
                self.assertIn("if: github.ref == 'refs/heads/main'", text)
                for ref in re.findall(r"uses:\s*[^@\s]+@(\S+)", text):
                    self.assertRegex(ref, r"^[0-9a-f]{40}$")

    def test_no_production_track_in_tool(self):
        source = Path(p.__file__).read_text()
        self.assertNotRegex(source, r"track=['\"](production|beta)")
        self.assertNotRegex(source, r"['\"](completed|inProgress)['\"]\s*[,}]")


if __name__ == "__main__":
    unittest.main()
