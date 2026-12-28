"""Mocked guard tests. No network and no real Play API calls."""
import copy
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
import zipfile
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import MagicMock, patch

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

    def test_only_internal_without_qa_fails_closed(self):
        service, edits = fake_service([{"track": "internal"}, {"track": "alpha"}, {"track": "beta"}, {"track": "production"}])
        with self.assertRaises(p.GuardError) as ctx:
            p.upload(service, "media")
        self.assertIn("internal", str(ctx.exception))
        self.assertIn("Failing closed", str(ctx.exception))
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


def inr(rupees):
    return {"currencyCode": "INR", "units": str(rupees)}


def good_catalog():
    """A mocked Play catalog that matches approved_products.json. IDs are test fixtures."""
    approved = json.loads((p.ROOT / "play/approved_products.json").read_text())
    subs = [{"productId": w["productId"], "basePlans": [{
        "basePlanId": "test-plan", "state": "ACTIVE",
        "autoRenewingBasePlanType": {"billingPeriodDuration": w["period"]},
        "regionalConfigs": [{"regionCode": "IN", "newSubscriberAvailability": True,
                             "price": inr(w["priceInr"])}]}]} for w in approved["subscriptions"]]
    ones = [{"productId": w["productId"], "purchaseOptions": [{
        "purchaseOptionId": "test-option", "state": "ACTIVE", "buyOption": {},
        "regionalPricingAndAvailabilityConfigs": [
            {"regionCode": "IN", "availability": "AVAILABLE", "price": inr(w["priceInr"])}]}]}
        for w in approved["oneTime"]]
    offers = {"sub_double_bonanza_weekly": [{
        "offerId": "test-offer", "state": "ACTIVE",
        "regionalConfigs": [{"regionCode": "IN", "newSubscriberAvailability": True}],
        "phases": [{"duration": "P1D", "recurrenceCount": 1,
                    "regionalConfigs": [{"regionCode": "IN", "price": inr(1)}]}]}]}
    return approved, subs, ones, offers


BONANZA = "sub_double_bonanza_weekly"


class ProductTests(unittest.TestCase):
    def setUp(self):
        self.approved, self.subs, self.ones, self.offers = good_catalog()

    def rows(self):
        return p.reconcile(self.approved, self.subs, self.ones,
                           lambda product, plan: self.offers.get(product, []))

    def expect(self, status, sku, item_part):
        rows = self.rows()
        self.assertEqual(p.overall(rows), status, rows)
        self.assertTrue(any(r[0] == status and r[1] == sku and item_part in r[2] for r in rows), rows)

    def test_matching_catalog_passes_with_separate_intro_and_renewal(self):
        rows = self.rows()
        self.assertEqual(p.overall(rows), "PASS", rows)
        self.assertEqual([r[2] for r in rows if r[1] == BONANZA],
                         ["renewal P1W INR 499", "introductory offer P1D INR 1"])

    def test_empty_catalog_is_not_configured(self):
        self.subs, self.ones, self.offers = [], [], {}
        rows = self.rows()
        self.assertEqual({r[0] for r in rows}, {"NOT CONFIGURED"})
        self.assertEqual(len({r[1] for r in rows}), 7)

    def test_each_missing_sku(self):
        for index in range(3):
            self.setUp()
            sku = self.subs.pop(index)["productId"]
            self.expect("NOT CONFIGURED", sku, "product")
        for index in range(4):
            self.setUp()
            sku = self.ones.pop(index)["productId"]
            self.expect("NOT CONFIGURED", sku, "one-time")

    def test_wrong_subscription_price_period_or_currency(self):
        plan = lambda: self.subs[0]["basePlans"][0]
        self.setUp(); plan()["regionalConfigs"][0]["price"] = inr(449)
        self.expect("FAIL", BONANZA, "renewal")
        self.setUp(); plan()["autoRenewingBasePlanType"]["billingPeriodDuration"] = "P1M"
        self.expect("FAIL", BONANZA, "renewal")
        self.setUp(); plan()["regionalConfigs"][0]["price"] = {"currencyCode": "USD", "units": "499"}
        self.expect("FAIL", BONANZA, "renewal")
        self.setUp(); plan()["regionalConfigs"][0]["price"]["nanos"] = 1
        self.expect("FAIL", BONANZA, "renewal")

    def test_wrong_one_time_price(self):
        self.ones[0]["purchaseOptions"][0]["regionalPricingAndAvailabilityConfigs"][0]["price"] = inr(59)
        self.expect("FAIL", "topup_49", "one-time")

    def test_inactive_or_unavailable_products(self):
        for state in ("DRAFT", "INACTIVE"):
            self.setUp(); self.subs[1]["basePlans"][0]["state"] = state
            self.expect("FAIL", "sub_weekly_creator", "renewal")
            self.setUp(); self.ones[1]["purchaseOptions"][0]["state"] = state
            self.expect("FAIL", "topup_99", "one-time")
        self.setUp(); self.subs[1]["archived"] = True
        self.expect("FAIL", "sub_weekly_creator", "product")
        self.setUp(); self.subs[1]["basePlans"][0]["regionalConfigs"][0]["newSubscriberAvailability"] = False
        self.expect("FAIL", "sub_weekly_creator", "renewal")
        self.setUp()
        self.ones[1]["purchaseOptions"][0]["regionalPricingAndAvailabilityConfigs"][0][
            "availability"] = "NO_LONGER_AVAILABLE"
        self.expect("FAIL", "topup_99", "one-time")

    def test_missing_base_plan_or_purchase_option(self):
        self.subs[2]["basePlans"] = []
        self.expect("NOT CONFIGURED", "sub_monthly_creator", "renewal")
        self.setUp(); self.ones[2]["purchaseOptions"] = []
        self.expect("NOT CONFIGURED", "topup_199", "one-time")

    def test_missing_intro_offer(self):
        self.offers = {}
        self.expect("NOT CONFIGURED", BONANZA, "introductory")

    def test_wrong_or_inactive_intro_offer(self):
        offer = lambda: self.offers[BONANZA][0]
        phase = lambda: offer()["phases"][0]
        changes = [
            lambda: phase()["regionalConfigs"][0].update(price=inr(9)),
            lambda: phase()["regionalConfigs"][0].pop("price"),
            lambda: phase().update(duration="P1W"),
            lambda: phase().update(recurrenceCount=2),
            lambda: offer()["phases"].append(copy.deepcopy(phase())),
            lambda: offer().update(state="DRAFT"),
            lambda: offer()["regionalConfigs"][0].update(newSubscriberAvailability=False),
        ]
        for change in changes:
            self.setUp(); change()
            self.expect("FAIL", BONANZA, "introductory")

    def test_correct_intro_does_not_hide_wrong_renewal(self):
        self.subs[0]["basePlans"][0]["regionalConfigs"][0]["price"] = inr(599)
        statuses = {r[2]: r[0] for r in self.rows() if r[1] == BONANZA}
        self.assertEqual(statuses, {"renewal P1W INR 499": "FAIL",
                                    "introductory offer P1D INR 1": "FAIL"})

    def test_unapproved_offer_fails(self):
        self.offers["sub_weekly_creator"] = copy.deepcopy(self.offers[BONANZA])
        self.expect("FAIL", "sub_weekly_creator", "offers")

    def test_reports_plan_and_offer_ids(self):
        subs = [{"productId": "s", "basePlans": [{"basePlanId": "b", "state": "DRAFT"}]}]
        lines = p.describe_subscriptions(subs, lambda product, plan: [{"offerId": "o", "phases": [
            {"duration": "P1D", "recurrenceCount": 1}]}])
        self.assertIn("basePlanId=b", lines[0])
        self.assertIn("offerId=o", lines[1])


class ApiError(Exception):
    def __init__(self, status):
        super().__init__(f"HTTP {status}")
        self.resp = MagicMock(status=status)


class CheckCommandTests(unittest.TestCase):
    def build(self, subs, ones, offers, tracks=("qa", "production")):
        service, edits = fake_service([{"track": t} for t in tracks])
        edits.listings.return_value.list.return_value.execute.return_value = {
            "listings": [{"language": "en-US"}]}

        def get_track(**kw):
            if kw["track"] in tracks:
                return MagicMock(execute=lambda: {"track": kw["track"]})
            return MagicMock(execute=MagicMock(side_effect=ApiError(404)))

        edits.tracks.return_value.get.side_effect = get_track
        money = service.monetization.return_value
        api = money.subscriptions.return_value
        api.list.return_value.execute.return_value = {"subscriptions": subs}
        money.onetimeproducts.return_value.list.return_value.execute.return_value = {
            "oneTimeProducts": ones}
        api.basePlans.return_value.offers.return_value.list.side_effect = lambda **kw: MagicMock(
            execute=lambda: {"subscriptionOffers": offers.get(kw["productId"], [])})
        return service, edits

    def run_service(self, service):
        out = io.StringIO()
        with tempfile.TemporaryDirectory() as tmp:
            summary = Path(tmp, "summary.md")
            with patch.object(p, "build_service", return_value=service), redirect_stdout(out), \
                    patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": str(summary)}):
                code = p.main(["check"])
            return code, out.getvalue(), summary.read_text()

    def assert_no_writes(self, edits):
        edits.commit.assert_not_called()
        edits.tracks.return_value.update.assert_not_called()
        edits.bundles.return_value.upload.assert_not_called()

    def test_everything_matching_is_ready(self):
        _, subs, ones, offers = good_catalog()
        service, edits = self.build(subs, ones, offers)
        code, out, summary = self.run_service(service)
        self.assertEqual(code, 0, out)
        self.assertIn("Workflow execution: SUCCESS", summary)
        self.assertIn("Play readiness: READY", summary)
        self.assert_no_writes(edits)

    def test_current_play_state_succeeds_but_is_blocked(self):
        service, edits = self.build([], [], {}, tracks=("alpha", "beta", "internal", "production"))
        code, out, summary = self.run_service(service)
        self.assertEqual(code, 0, out)
        self.assertIn("Workflow execution: SUCCESS", summary)
        self.assertIn("Play readiness: BLOCKED", summary)
        self.assertIn("::warning::", out)
        self.assertIn("- `qa`: NOT FOUND (HTTP 404)", summary)
        self.assertIn("- `internal`: FOUND", summary)
        self.assertIn("Internal testing identity: BLOCKED", summary)
        for sku in ("sub_double_bonanza_weekly", "sub_weekly_creator", "sub_monthly_creator",
                    "topup_49", "topup_99", "topup_199", "topup_399"):
            self.assertIn(f"| `{sku}` | NOT CONFIGURED |", summary)
        self.assert_no_writes(edits)

    def test_wrong_product_is_reported_as_blocked(self):
        _, subs, ones, offers = good_catalog()
        subs[0]["basePlans"][0]["state"] = "INACTIVE"
        code, out, summary = self.run_service(self.build(subs, ones, offers)[0])
        self.assertEqual(code, 0, out)
        self.assertIn(f"| `{BONANZA}` | BLOCKED |", summary)

    def expect_failure(self, service):
        code, out, summary = self.run_service(service)
        self.assertEqual(code, 1, out)
        self.assertIn("Workflow execution: FAILED", summary)
        self.assertIn("Play readiness: UNKNOWN", summary)

    def test_http_permission_and_runtime_errors_fail(self):
        for error in (ApiError(401), ApiError(403), ApiError(404), ApiError(500), RuntimeError("boom")):
            for target in ("insert", "details", "list", "subscriptions", "onetime"):
                with self.subTest(error=str(error), target=target):
                    _, subs, ones, offers = good_catalog()
                    service, edits = self.build(subs, ones, offers)
                    money = service.monetization.return_value
                    call = {
                        "insert": edits.insert.return_value,
                        "details": edits.details.return_value.get.return_value,
                        "list": edits.tracks.return_value.list.return_value,
                        "subscriptions": money.subscriptions.return_value.list.return_value,
                        "onetime": money.onetimeproducts.return_value.list.return_value,
                    }[target]
                    call.execute.side_effect = error
                    self.expect_failure(service)

    def test_track_probe_only_tolerates_404(self):
        for status in (400, 403, 500):
            with self.subTest(status):
                service, edits = self.build([], [], {})
                edits.tracks.return_value.get.side_effect = lambda **kw: MagicMock(
                    execute=MagicMock(side_effect=ApiError(status)))
                self.expect_failure(service)

    def test_malformed_responses_fail(self):
        cases = {
            "tracks": lambda s, e: setattr(e.tracks.return_value.list.return_value.execute,
                                           "return_value", {"tracks": "x"}),
            "track item": lambda s, e: setattr(e.tracks.return_value.list.return_value.execute,
                                               "return_value", {"tracks": [{}]}),
            "details": lambda s, e: setattr(e.details.return_value.get.return_value.execute,
                                            "return_value", {}),
            "listings": lambda s, e: setattr(e.listings.return_value.list.return_value.execute,
                                             "return_value", []),
            "products": lambda s, e: setattr(
                s.monetization.return_value.onetimeproducts.return_value.list.return_value.execute,
                "return_value", {"oneTimeProducts": [{"sku": "topup_49"}]}),
        }
        for name, change in cases.items():
            with self.subTest(name):
                service, edits = self.build([], [], {})
                change(service, edits)
                self.expect_failure(service)


class WifSetupTests(unittest.TestCase):
    """Runs setup_wif.sh with fake gcloud and curl; nothing leaves the machine."""

    def run_setup(self, roles="", lookup_exit=0):
        with tempfile.TemporaryDirectory() as tmp:
            log = Path(tmp, "calls.log")
            for name, body in {
                "curl": 'echo \'{"full_name": "owner/repo"}\'',
                "gcloud": 'echo "$*" >> "$CALLS"\n'
                          'case "$*" in *get-iam-policy*) printf "%s" "$ROLES"; exit $LOOKUP_EXIT;; esac',
            }.items():
                Path(tmp, name).write_text(f"#!/usr/bin/env bash\n{body}\n")
                Path(tmp, name).chmod(0o755)
            env = {**os.environ, "PATH": f"{tmp}:{os.environ['PATH']}", "CALLS": str(log),
                   "ROLES": roles, "LOOKUP_EXIT": str(lookup_exit)}
            done = subprocess.run(["bash", str(p.ROOT / "scripts/play/setup_wif.sh")], env=env,
                                  capture_output=True, text=True)
            return done, log.read_text().splitlines()

    def test_any_project_role_stops_before_any_change(self):
        for role in ("roles/owner", "roles/editor", "roles/firebase.admin", "roles/viewer"):
            with self.subTest(role):
                done, calls = self.run_setup(role)
                self.assertNotEqual(done.returncode, 0)
                self.assertIn(role, done.stderr)
                self.assertIn("Owner action", done.stderr)
                self.assertEqual(len(calls), 1, calls)  # only the read

    def test_failed_role_lookup_stops(self):
        done, calls = self.run_setup(lookup_exit=1)
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(len(calls), 1, calls)

    def test_no_roles_continues_and_never_removes(self):
        done, calls = self.run_setup()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(any("add-iam-policy-binding" in c for c in calls))
        self.assertFalse(any("remove-iam-policy-binding" in c for c in calls))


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


class ProductSyncTests(unittest.TestCase):
    def explicit_ids(self):
        return {
            "basePlanIds": {
                "sub_double_bonanza_weekly": "weekly-499",
                "sub_weekly_creator": "weekly-199",
                "sub_monthly_creator": "monthly-998",
            },
            "offerIds": {"sub_double_bonanza_weekly": "intro-1rs-p1d"},
            "purchaseOptionIds": {
                "topup_49": "buy-49",
                "topup_99": "buy-99",
                "topup_199": "buy-199",
                "topup_399": "buy-399",
            },
        }

    def _draft_service(self, initial_subs, initial_ones, initial_offers, readback_mutator=None):
        service, _ = fake_service()
        money = service.monetization.return_value
        api = money.subscriptions.return_value
        store_subs = copy.deepcopy(initial_subs)
        store_ones = copy.deepcopy(initial_ones)
        store_offers = copy.deepcopy(initial_offers)

        api.list.side_effect = lambda **kw: MagicMock(
            execute=lambda: {"subscriptions": copy.deepcopy(store_subs)})
        money.onetimeproducts.return_value.list.side_effect = lambda **kw: MagicMock(
            execute=lambda: {"oneTimeProducts": copy.deepcopy(store_ones)})
        api.basePlans.return_value.offers.return_value.list.side_effect = lambda **kw: MagicMock(
            execute=lambda: {"subscriptionOffers": copy.deepcopy(store_offers.get(kw["productId"], []))})

        def create_sub(**kw):
            body = copy.deepcopy(kw["body"])
            store_subs.append(body)
            return MagicMock(execute=lambda: body)

        def create_offer(**kw):
            body = copy.deepcopy(kw["body"])
            store_offers.setdefault(kw["productId"], []).append(body)
            return MagicMock(execute=lambda: body)

        def patch_one(**kw):
            body = copy.deepcopy(kw["body"])
            store_ones.append(body)
            if readback_mutator:
                readback_mutator(store_subs, store_ones, store_offers)
            return MagicMock(execute=lambda: body)

        api.create.side_effect = create_sub
        api.basePlans.return_value.offers.return_value.create.side_effect = create_offer
        money.onetimeproducts.return_value.patch.side_effect = patch_one
        return service, money, api

    def test_empty_catalog_dry_run_proposes_stable_ids_without_writing(self):
        service, money, api = self._draft_service([], [], {})
        result = p.sync_products(service, apply=False, explicit_ids=None)
        self.assertFalse(result["applied"])
        creates = [a for a in result["actions"] if a["action"] == "CREATE_DRAFT"]
        self.assertEqual(len(creates), 8)  # 3 subs + 1 intro offer + 4 one-time
        self.assertTrue(all(a["idSource"] == "proposed" for a in creates))
        self.assertEqual(result["proposedIds"]["basePlanIds"]["sub_double_bonanza_weekly"], "weekly-499")
        self.assertEqual(result["proposedIds"]["offerIds"]["sub_double_bonanza_weekly"], "intro-1rs-p1d")
        self.assertEqual(result["proposedIds"]["purchaseOptionIds"]["topup_399"], "buy-399")
        api.create.assert_not_called()
        money.onetimeproducts.return_value.patch.assert_not_called()

    def test_empty_catalog_apply_without_explicit_ids_fails_closed(self):
        service, money, api = self._draft_service([], [], {})
        with self.assertRaises(p.GuardError) as ctx:
            p.sync_products(service, apply=True, explicit_ids=None)
        self.assertIn("without explicit Owner approval", str(ctx.exception))
        api.create.assert_not_called()
        money.onetimeproducts.return_value.patch.assert_not_called()

    def test_dry_run_with_explicit_ids_plans_draft_only_with_zero_writes(self):
        service, money, api = self._draft_service([], [], {})
        result = p.sync_products(service, apply=False, explicit_ids=self.explicit_ids())
        self.assertFalse(result["applied"])
        creates = [a for a in result["actions"] if a["action"] == "CREATE_DRAFT"]
        self.assertEqual(len(creates), 8)
        self.assertTrue(all(a["idSource"] == "explicit" for a in creates))
        for item in creates:
            if item["kind"] == "subscription":
                self.assertEqual(item["payload"]["basePlans"][0]["state"], "DRAFT")
                self.assertFalse(item["payload"]["basePlans"][0]["regionalConfigs"][0]["newSubscriberAvailability"])
            elif item["kind"] == "offer":
                self.assertEqual(item["payload"]["state"], "DRAFT")
            else:
                self.assertEqual(item["payload"]["purchaseOptions"][0]["state"], "DRAFT")
        api.create.assert_not_called()
        money.onetimeproducts.return_value.patch.assert_not_called()

    def test_preserves_existing_ids_and_proposes_only_missing(self):
        approved, subs, ones, offers = good_catalog()
        # Keep only one subscription (with custom existing ID) and one one-time product;
        # leave intro offer & remaining SKUs genuinely missing.
        kept_sub = copy.deepcopy(subs[0])
        kept_sub["basePlans"][0]["basePlanId"] = "legacy-existing-plan"
        kept_sub["basePlans"][0]["state"] = "DRAFT"
        kept_one = copy.deepcopy(ones[0])
        kept_one["purchaseOptions"][0]["purchaseOptionId"] = "legacy-buy-49"
        override = self.explicit_ids()
        override["basePlanIds"]["sub_double_bonanza_weekly"] = "should-not-override"
        override["purchaseOptionIds"]["topup_49"] = "should-not-override-po"

        actions = p.plan_product_sync(approved, [kept_sub], [kept_one], lambda *_: [], override)
        by_key = {(a["kind"], a["sku"]): a for a in actions}
        self.assertEqual(by_key[("subscription", BONANZA)]["action"], "SKIP")
        self.assertEqual(by_key[("subscription", BONANZA)]["basePlanId"], "legacy-existing-plan")
        self.assertEqual(by_key[("subscription", BONANZA)]["idSource"], "existing")
        self.assertEqual(by_key[("oneTime", "topup_49")]["action"], "SKIP")
        self.assertEqual(by_key[("oneTime", "topup_49")]["purchaseOptionId"], "legacy-buy-49")
        self.assertEqual(by_key[("offer", BONANZA)]["action"], "CREATE_DRAFT")
        self.assertEqual(by_key[("offer", BONANZA)]["basePlanId"], "legacy-existing-plan")
        self.assertEqual(by_key[("subscription", "sub_weekly_creator")]["action"], "CREATE_DRAFT")
        self.assertEqual(by_key[("oneTime", "topup_99")]["action"], "CREATE_DRAFT")

    def test_duplicate_or_colliding_ids_fail_closed(self):
        bad_ids = self.explicit_ids()
        bad_ids["basePlanIds"]["sub_weekly_creator"] = "weekly-499"  # duplicates BONANZA
        service, money, api = self._draft_service([], [], {})
        with self.assertRaises(p.GuardError) as ctx:
            p.sync_products(service, apply=False, explicit_ids=bad_ids)
        self.assertIn("collision", str(ctx.exception).lower())
        api.create.assert_not_called()
        money.onetimeproducts.return_value.patch.assert_not_called()

        # Also catch collision with an existing preserved ID from another subscription
        _, subs, _, _ = good_catalog()
        subs[0]["basePlans"][0]["basePlanId"] = "weekly-199"
        bad_ids2 = self.explicit_ids()
        service2, money2, api2 = self._draft_service([subs[0]], [], {})
        with self.assertRaises(p.GuardError):
            p.sync_products(service2, apply=False, explicit_ids=bad_ids2)
        api2.create.assert_not_called()
        money2.onetimeproducts.return_value.patch.assert_not_called()

    def test_apply_draft_readback_passes_exact_draft_state(self):
        service, money, api = self._draft_service([], [], {})
        out = io.StringIO()
        with patch.object(p, "build_service", return_value=service), \
             tempfile.TemporaryDirectory() as tmp, redirect_stdout(out):
            ids_path = Path(tmp, "ids.json")
            ids_path.write_text(json.dumps(self.explicit_ids()))
            code = p.main(["sync-products", "--ids-json", str(ids_path), "--apply"])
        self.assertEqual(code, 0, out.getvalue())
        self.assertIn("exact DRAFT verification", out.getvalue())
        self.assertEqual(api.create.call_count, 3)
        self.assertEqual(api.basePlans.return_value.offers.return_value.create.call_count, 1)
        self.assertEqual(money.onetimeproducts.return_value.patch.call_count, 4)

    def test_apply_draft_readback_mismatch_exits_nonzero(self):
        def mutate_to_active(subs, ones, offers):
            subs[0]["basePlans"][0]["state"] = "ACTIVE"  # must be DRAFT!
            ones[0]["purchaseOptions"][0]["regionalPricingAndAvailabilityConfigs"][0]["availability"] = "AVAILABLE"

        service, _, _ = self._draft_service([], [], {}, readback_mutator=mutate_to_active)
        out = io.StringIO()
        with patch.object(p, "build_service", return_value=service), \
             tempfile.TemporaryDirectory() as tmp, redirect_stdout(out):
            ids_path = Path(tmp, "ids.json")
            ids_path.write_text(json.dumps(self.explicit_ids()))
            code = p.main(["sync-products", "--ids-json", str(ids_path), "--apply"])
        self.assertEqual(code, 1, out.getvalue())
        self.assertIn("READ-BACK FAIL", out.getvalue())
        self.assertIn("DRAFT read-back verification failed", out.getvalue())

    def test_existing_matching_catalog_is_idempotent_zero_writes(self):
        _, subs, ones, offers = good_catalog()
        service, money, api = self._draft_service(subs, ones, offers)
        result = p.sync_products(service, apply=True, explicit_ids=self.explicit_ids())
        self.assertFalse(result["applied"])
        self.assertEqual(result["created"], 0)
        api.create.assert_not_called()
        money.onetimeproducts.return_value.patch.assert_not_called()

    def test_conflict_blocks_overwrite(self):
        _, subs, ones, offers = good_catalog()
        subs[0]["basePlans"][0]["regionalConfigs"][0]["price"] = inr(599)
        service, _, api = self._draft_service(subs, ones, offers)
        with self.assertRaises(p.GuardError):
            p.sync_products(service, apply=True, explicit_ids=self.explicit_ids())
        api.create.assert_not_called()

    def test_describe_catalog_includes_prices_and_purchase_option_ids(self):
        _, subs, ones, offers = good_catalog()
        lines = p.describe_catalog(subs, ones, lambda prod, plan: offers.get(prod, []))
        joined = "\n".join(lines)
        self.assertIn("basePlanId=test-plan", joined)
        self.assertIn("price=INR 499", joined)
        self.assertIn("offerId=test-offer", joined)
        self.assertIn("purchaseOptionId=test-option", joined)
        self.assertIn("price=INR 399", joined)

    def test_no_activate_calls_in_play_api(self):
        source = Path(p.__file__).read_text()
        self.assertNotIn(".activate(", source)


if __name__ == "__main__":
    unittest.main()
