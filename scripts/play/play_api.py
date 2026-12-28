"""Google Play Developer API tool for one app. Commands: check, upload, listing, testers, sync-products, verify-build.

Authentication: a short-lived access token in PLAY_ACCESS_TOKEN (from GitHub OIDC +
Workload Identity Federation). No key files are read or written.

Hard limits, by construction: no production/open-testing track writes, releases are
drafts only, track 'qa' is verified strictly (fails closed if only 'internal' exists),
and product creation is dry-run/DRAFT-only (zero activation, zero invented existing IDs,
zero order, purchase, or refund writes).
"""
import argparse
import hashlib
import json
import os
import re
import sys
import zipfile
from pathlib import Path

PACKAGE = "com.aiprimestudio.app"
INTERNAL_TRACK = "qa"  # API name of the default Internal testing track
WEBSITE = "https://ai-prime-studio.ai.studio"
ROOT = Path(__file__).resolve().parents[2]
LIMITS = {"title": 30, "shortDescription": 80, "fullDescription": 4000}
LISTING_FILES = {"title": "title.txt", "shortDescription": "short_description.txt",
                 "fullDescription": "full_description.txt"}
IMAGE_TYPES = ("featureGraphic", "phoneScreenshots")


class GuardError(Exception):
    """A safety check failed; nothing must be committed."""


def build_service():
    token = os.environ.get("PLAY_ACCESS_TOKEN", "").strip()
    if not token:
        raise GuardError("PLAY_ACCESS_TOKEN is missing (WIF authentication did not run).")
    from google.oauth2.credentials import Credentials
    from googleapiclient.discovery import build
    return build("androidpublisher", "v3", credentials=Credentials(token=token),
                 cache_discovery=False)


class Edit:
    """A Play 'edit' that is discarded unless commit() succeeds."""

    def __init__(self, service):
        self.edits = service.edits()
        self.committed = False

    def __enter__(self):
        self.id = self.edits.insert(packageName=PACKAGE, body={}).execute()["id"]
        self.args = {"packageName": PACKAGE, "editId": self.id}
        return self

    def commit(self):
        self.edits.commit(**self.args).execute()
        self.committed = True

    def __exit__(self, *exc):
        if not self.committed:
            try:
                self.edits.delete(**self.args).execute()
            except Exception:  # an abandoned edit expires on its own
                print("note: could not delete the temporary edit")
        return False


def require_internal_track(edit):
    """Verify the documented default Internal Testing track ('qa') strictly.

    Never blindly upload to 'internal' when 'qa' is absent because 'internal' may be
    a custom or unverified track until reconciled directly against Play Console.
    """
    tracks = edit.edits.tracks().list(**edit.args).execute().get("tracks", [])
    names = sorted(t.get("track", "?") for t in tracks)
    print(f"tracks reported by Play: {names}")
    for track in tracks:
        releases = [(r.get("status"), r.get("versionCodes")) for r in track.get("releases", [])]
        print(f"  track={track.get('track', '?')} releases={releases}")
    for track in tracks:
        if track.get("track") == INTERNAL_TRACK:
            return track
    if "internal" in names:
        raise GuardError(
            f"Internal testing track '{INTERNAL_TRACK}' not found, while track 'internal' IS reported "
            f"(all tracks: {names}). Failing closed: do NOT upload to 'internal' until Play Console "
            "confirms whether it is a custom track or the official Internal testing track."
        )
    raise GuardError(f"Internal testing track '{INTERNAL_TRACK}' not found. Tracks: {names}")


def aab_version_code(aab_path):
    """Read android:versionCode from the bundle's protobuf manifest."""
    with zipfile.ZipFile(aab_path) as bundle:
        data = bundle.read("base/manifest/AndroidManifest.xml")
    # XmlAttribute: name (field 2) = "versionCode", then value (field 3) as text.
    match = re.search(rb"\x12\x0bversionCode\x1a(.)", data, re.S)
    if not match:
        raise GuardError("versionCode not found in the AAB manifest.")
    value = data[match.end():match.end() + match.group(1)[0]]
    if not value.isdigit():
        raise GuardError("versionCode in the AAB manifest is not a number.")
    return int(value)


def verify_release(aab_path, manifest_path, expected_sha, branch="main"):
    """Fail closed unless the AAB is the verified, signed build of exactly expected_sha."""
    if not re.fullmatch(r"[0-9a-f]{40}", expected_sha or ""):
        raise GuardError("Expected commit SHA must be 40 hex characters.")
    for path in (aab_path, manifest_path):
        if not Path(path).is_file():
            raise GuardError(f"Required file is missing: {path}")
    manifest = json.loads(Path(manifest_path).read_text(encoding="utf-8"))
    release = manifest.get("releaseVerification") or {}
    checks = {
        "commitSha matches": manifest.get("commitSha") == expected_sha,
        "branch matches": manifest.get("gitBranch") == branch,
        "Firebase config verified": manifest.get("androidFirebaseConfigVerified") is True,
        "release built": release.get("built") is True,
        "jarsigner verified": release.get("jarsignerVerified") is True,
        "upload key matches": release.get("keystoreMatchesAabSigner") is True,
        "AAB SHA-256 matches": release.get("rawAabSha256")
        == hashlib.sha256(Path(aab_path).read_bytes()).hexdigest(),
    }
    failed = [name for name, ok in checks.items() if not ok]
    if failed:
        raise GuardError(f"Release verification failed: {failed}")


def upload(service, aab_media):
    """Upload the bundle and add it to Internal testing as a DRAFT."""
    with Edit(service) as edit:
        track = require_internal_track(edit)
        code = edit.edits.bundles().upload(media_body=aab_media, **edit.args).execute()["versionCode"]
        # Keep releases testers already have; replace only an older draft.
        releases = [r for r in track.get("releases", []) if r.get("status") != "draft"]
        releases.append({"status": "draft", "versionCodes": [str(code)]})
        edit.edits.tracks().update(
            track=INTERNAL_TRACK, body={"track": INTERNAL_TRACK, "releases": releases}, **edit.args
        ).execute()
        edit.commit()
    return code


def load_listing(folder):
    listing = {}
    for field, name in LISTING_FILES.items():
        text = (Path(folder) / name).read_text(encoding="utf-8").strip()
        if not text or len(text) > LIMITS[field]:
            raise GuardError(f"{name} must be 1-{LIMITS[field]} characters, got {len(text)}.")
        listing[field] = text
    return listing


def update_listing(service, folder, apply, media_factory):
    """Show, and with apply=True save, the default-language listing and website."""
    listing = load_listing(folder)
    images = {kind: sorted((Path(folder) / "images" / kind).glob("*.png")) for kind in IMAGE_TYPES}
    images["icon"] = [ROOT / "public/icons/playstore-512.png"]
    with Edit(service) as edit:
        details = edit.edits.details().get(**edit.args).execute()
        language = details.get("defaultLanguage")
        if not language:
            raise GuardError("The app has no default language set in Play Console.")
        current = edit.edits.listings().list(**edit.args).execute().get("listings", [])
        old = next((l for l in current if l.get("language") == language), {})
        print(f"language: {language}")
        print(f"website: {details.get('contactWebsite')!r} -> {WEBSITE!r}")
        for field, value in listing.items():
            print(f"{field}: {'unchanged' if old.get(field) == value else 'will change'}")
        for kind, files in images.items():
            print(f"{kind}: {len(files)} file(s)" + ("" if files else " (left as is)"))
        if not apply:
            print("DRY RUN: nothing was saved.")
            return False
        edit.edits.details().patch(body={"contactWebsite": WEBSITE}, **edit.args).execute()
        edit.edits.listings().update(
            language=language, body={**old, "language": language, **listing}, **edit.args
        ).execute()
        for kind, files in images.items():
            if not files:
                continue
            target = {**edit.args, "language": language, "imageType": kind}
            edit.edits.images().deleteall(**target).execute()
            for path in files:
                edit.edits.images().upload(media_body=media_factory(str(path), "image/png"),
                                           **target).execute()
        edit.commit()
    with Edit(service) as edit:  # read back what Play actually stored
        saved = edit.edits.details().get(**edit.args).execute().get("contactWebsite")
    if saved != WEBSITE:
        raise GuardError(f"Read-back mismatch: website is {saved!r}")
    print("Saved and read back.")
    return True


def set_testers(service, group, apply):
    """Set the Google Group for Internal testing (the API cannot manage email lists)."""
    if not re.fullmatch(r"[\w.+-]+@googlegroups\.com", group or ""):
        raise GuardError("Tester group must be a name@googlegroups.com address.")
    with Edit(service) as edit:
        require_internal_track(edit)
        old = edit.edits.testers().get(track=INTERNAL_TRACK, **edit.args).execute()
        groups = sorted(set(old.get("googleGroups", [])) | {group})
        print(f"testers groups after change: {len(groups)}")
        if not apply:
            print("DRY RUN: nothing was saved.")
            return False
        edit.edits.testers().update(track=INTERNAL_TRACK, body={"googleGroups": groups},
                                    **edit.args).execute()
        edit.commit()
    return True


PASS, FAIL, MISSING = "PASS", "FAIL", "NOT CONFIGURED"


def _price(money):
    return int(money.get("units", 0)) + money.get("nanos", 0) / 1e9


def _is_inr(money, rupees):
    return bool(money) and money.get("currencyCode") == "INR" and (
        int(money.get("units", 0)) * 10**9 + money.get("nanos", 0) == rupees * 10**9)


def _shown(money):
    return f"{money.get('currencyCode')} {_price(money):g}" if money else "no price"


def _india(configs):
    return next((c for c in configs or [] if c.get("regionCode") == "IN"), None)


def _plan_problems(plan, want):
    renewing = plan.get("autoRenewingBasePlanType")
    if not renewing:
        return ["not an auto-renewing plan"]
    problems = []
    if renewing.get("billingPeriodDuration") != want["period"]:
        problems.append(f"period {renewing.get('billingPeriodDuration')}, expected {want['period']}")
    india = _india(plan.get("regionalConfigs"))
    if not india or not _is_inr(india.get("price"), want["priceInr"]):
        problems.append(f"India price {_shown((india or {}).get('price'))}, expected INR {want['priceInr']}")
    elif not india.get("newSubscriberAvailability"):
        problems.append("not available to new subscribers in India")
    return problems


def _is_intro(offer, intro):
    """Exactly one paid phase of the approved length and INR price, offered in India."""
    phases = offer.get("phases", [])
    if len(phases) != 1:
        return False
    india = _india(phases[0].get("regionalConfigs")) or {}
    return (phases[0].get("duration") == intro["duration"]
            and phases[0].get("recurrenceCount") == intro["recurrenceCount"]
            and _is_inr(india.get("price"), intro["priceInr"])
            and bool((_india(offer.get("regionalConfigs")) or {}).get("newSubscriberAvailability")))


def _check_subscription(want, have, offers_of):
    sku, renewal = want["productId"], f"renewal {want['period']} INR {want['priceInr']}"
    intro = want.get("introOffer")
    offer_item = f"introductory offer {intro['duration']} INR {intro['priceInr']}" if intro else "offers"
    if not have:
        return [(MISSING, sku, "product", "not found in Play")]
    if have.get("archived"):
        return [(FAIL, sku, "product", "archived")]
    plans = have.get("basePlans", [])
    active = [p for p in plans if p.get("state") == "ACTIVE"]
    if not plans:
        results = [(MISSING, sku, renewal, "no base plan")]
    elif not active:
        found = "; ".join(f"{p.get('basePlanId')} is {p.get('state')}" for p in plans)
        wrong = [x for p in plans for x in _plan_problems(p, want)]
        results = [(FAIL, sku, renewal, "; ".join([f"inactive: {found}"] + wrong))]
    else:
        wrong = [f"{p.get('basePlanId')}: {x}" for p in active for x in _plan_problems(p, want)]
        results = [(FAIL, sku, renewal, "; ".join(wrong)) if wrong else
                   (PASS, sku, renewal, "basePlanId " + ", ".join(p.get("basePlanId", "?") for p in active))]
    # An offer only counts on an active base plan that renews at the approved price.
    good = [p for p in active if not _plan_problems(p, want)]
    offers = [(p, o) for p in active for o in offers_of(sku, p.get("basePlanId"))]
    live = [(p, o) for p, o in offers if o.get("state") == "ACTIVE"]
    if not intro:
        if live:
            ids = ", ".join(str(o.get("offerId")) for _, o in live)
            results.append((FAIL, sku, offer_item, f"unapproved active offer(s): {ids}"))
        return results
    matching = [o for p, o in live if p in good and _is_intro(o, intro)]
    others = [str(o.get("offerId")) for p, o in live if not (p in good and _is_intro(o, intro))]
    if others:
        results.append((FAIL, sku, offer_item, f"active offer(s) do not match: {', '.join(others)}"))
    elif matching:
        results.append((PASS, sku, offer_item,
                        "offerId " + ", ".join(str(o.get("offerId")) for o in matching)))
    elif offers:
        found = "; ".join(f"{o.get('offerId')} is {o.get('state')}" for _, o in offers)
        results.append((FAIL, sku, offer_item, f"inactive: {found}"))
    else:
        results.append((MISSING, sku, offer_item, "no offer on an active base plan"))
    return results


def _check_one_time(want, have):
    sku, item = want["productId"], f"one-time INR {want['priceInr']}"
    if not have:
        return (MISSING, sku, item, "not found in Play")
    options = have.get("purchaseOptions", [])
    if not options:
        return (MISSING, sku, item, "no purchase option")
    active = [o for o in options if o.get("state") == "ACTIVE"]
    problems = []
    for option in active or options:
        name = option.get("purchaseOptionId", "?")
        india = _india(option.get("regionalPricingAndAvailabilityConfigs")) or {}
        if "buyOption" not in option:
            problems.append(f"{name}: not a buy option")
        if not _is_inr(india.get("price"), want["priceInr"]):
            problems.append(f"{name}: India price {_shown(india.get('price'))}")
        elif india.get("availability") != "AVAILABLE":
            problems.append(f"{name}: India availability {india.get('availability')}")
    if not active:
        states = ", ".join(str(o.get("state")) for o in options)
        problems.insert(0, f"inactive: {states}")
    if problems:
        return (FAIL, sku, item, "; ".join(problems))
    return (PASS, sku, item, "purchaseOptionId " + ", ".join(o.get("purchaseOptionId", "?") for o in active))


def reconcile(approved, subscriptions, one_time, offers_of):
    """One (status, sku, item, detail) row for every approved price or offer."""
    subs = {s["productId"]: s for s in subscriptions}
    ones = {p["productId"]: p for p in one_time}
    rows = []
    for want in approved["subscriptions"]:
        rows += _check_subscription(want, subs.get(want["productId"]), offers_of)
    rows += [_check_one_time(want, ones.get(want["productId"])) for want in approved["oneTime"]]
    return rows


def overall(rows):
    statuses = {row[0] for row in rows}
    return FAIL if FAIL in statuses else MISSING if MISSING in statuses else PASS


def describe_subscriptions(subscriptions, offers_of):
    """Base plan and offer IDs exactly as Play reports them, for reconciliation."""
    lines = []
    for sub_ in subscriptions:
        for plan in sub_.get("basePlans", []):
            period = plan.get("autoRenewingBasePlanType", {}).get("billingPeriodDuration")
            lines.append(f"{sub_['productId']} basePlanId={plan.get('basePlanId')} "
                         f"state={plan.get('state')} period={period}")
            for offer in offers_of(sub_["productId"], plan.get("basePlanId")):
                phases = [(p.get("duration"), p.get("recurrenceCount")) for p in offer.get("phases", [])]
                lines.append(f"  offerId={offer.get('offerId')} state={offer.get('state')} phases={phases}")
    return lines


# Approved Subscription Source credit & expiry metadata for all 7 locked SKUs.
# Financial prices and periods are loaded authoritatively from play/approved_products.json.
APPROVED_CATALOG_METADATA = {
    "sub_double_bonanza_weekly": {
        "title": "Double Bonanza Weekly",
        "benefits": "400 credits valid 7 days per renewal; ₹1 paid intro gives 40 credits valid 24h",
        "credits": 400,
        "validity": "7 days",
        "introCredits": 40,
        "introValidity": "24 hours",
    },
    "sub_weekly_creator": {
        "title": "Creator Weekly",
        "benefits": "230 credits per paid 7-day cycle, valid for 7 days",
        "credits": 230,
        "validity": "7 days",
    },
    "sub_monthly_creator": {
        "title": "Creator Monthly",
        "benefits": "1,200 credits per paid monthly cycle, valid for 30 days",
        "credits": 1200,
        "validity": "30 days",
    },
    "topup_49": {"title": "Starter Top-Up (45 Credits)", "credits": 45, "validity": "never expires"},
    "topup_99": {"title": "Creator Top-Up (95 Credits)", "credits": 95, "validity": "never expires"},
    "topup_199": {"title": "Power Top-Up (200 Credits)", "credits": 200, "validity": "never expires"},
    "topup_399": {"title": "Studio Top-Up (420 Credits)", "credits": 420, "validity": "never expires"},
}

REGIONS_VERSION = "2022/02"
VALID_PLAY_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")


def _inr_money(rupees):
    return {"currencyCode": "INR", "units": str(int(rupees)), "nanos": 0}


def _validate_explicit_id(value, label):
    if not value or not VALID_PLAY_ID_RE.fullmatch(str(value)):
        raise GuardError(f"Invalid explicit {label}: {value!r} (must match lowercase Play ID rules).")
    return str(value)


def _draft_subscription_body(want, base_plan_id):
    meta = APPROVED_CATALOG_METADATA[want["productId"]]
    return {
        "packageName": PACKAGE,
        "productId": want["productId"],
        "basePlans": [{
            "basePlanId": base_plan_id,
            "state": "DRAFT",
            "autoRenewingBasePlanType": {
                "billingPeriodDuration": want["period"],
                "gracePeriodDuration": "P3D",
            },
            "regionalConfigs": [{
                "regionCode": "IN",
                "newSubscriberAvailability": False,
                "price": _inr_money(want["priceInr"]),
            }],
        }],
        "listings": [{
            "languageCode": "en-IN",
            "title": meta["title"],
            "description": meta["benefits"],
        }],
    }


def _draft_intro_offer_body(want, base_plan_id, offer_id):
    intro = want["introOffer"]
    return {
        "packageName": PACKAGE,
        "productId": want["productId"],
        "basePlanId": base_plan_id,
        "offerId": offer_id,
        "state": "DRAFT",
        "regionalConfigs": [{
            "regionCode": "IN",
            "newSubscriberAvailability": False,
        }],
        "phases": [{
            "recurrenceCount": intro["recurrenceCount"],
            "duration": intro["duration"],
            "regionalConfigs": [{
                "regionCode": "IN",
                "price": _inr_money(intro["priceInr"]),
            }],
        }],
    }


def _draft_one_time_body(want, purchase_option_id):
    meta = APPROVED_CATALOG_METADATA[want["productId"]]
    return {
        "packageName": PACKAGE,
        "productId": want["productId"],
        "purchaseOptions": [{
            "purchaseOptionId": purchase_option_id,
            "state": "DRAFT",
            "buyOption": {"legacyCompatible": True},
            "regionalPricingAndAvailabilityConfigs": [{
                "regionCode": "IN",
                "availability": "NO_LONGER_AVAILABLE",
                "price": _inr_money(want["priceInr"]),
            }],
        }],
        "listings": [{
            "languageCode": "en-IN",
            "title": meta["title"],
            "description": f"{meta['credits']} credits ({meta['validity']}). One-time purchase.",
        }],
    }


def plan_product_sync(approved, subscriptions, one_time, offers_of, explicit_ids=None):
    """Build an idempotent, DRAFT-only creation plan for all 7 approved SKUs.

    Never invents existing Base Plan IDs, Offer IDs, or Purchase Option IDs, and
    never overwrites conflicting financial records or activates monetization.
    """
    explicit = explicit_ids or {}
    base_plan_ids = explicit.get("basePlanIds") or {}
    offer_ids = explicit.get("offerIds") or {}
    purchase_option_ids = explicit.get("purchaseOptionIds") or {}

    subs = {s["productId"]: s for s in subscriptions}
    ones = {p["productId"]: p for p in one_time}
    actions = []

    for want in approved["subscriptions"]:
        sku = want["productId"]
        have = subs.get(sku)
        existing_plans = (have or {}).get("basePlans", [])
        matching_bp_id = None

        if have and have.get("archived"):
            actions.append({"action": "CONFLICT", "kind": "subscription", "sku": sku,
                            "detail": "Subscription is archived in Play Console."})
            continue

        if existing_plans:
            good_plans = [p for p in existing_plans if not _plan_problems(p, want)]
            if good_plans:
                matching_bp_id = good_plans[0].get("basePlanId")
                actions.append({"action": "SKIP", "kind": "subscription", "sku": sku,
                                "basePlanId": matching_bp_id,
                                "detail": f"Matches approved {want['period']} INR {want['priceInr']} (state={good_plans[0].get('state')})"})
            else:
                actions.append({"action": "CONFLICT", "kind": "subscription", "sku": sku,
                                "detail": f"Existing base plan(s) do not match approved {want['period']} INR {want['priceInr']}"})
                continue
        else:
            bp_id = base_plan_ids.get(sku)
            if not bp_id:
                actions.append({"action": "REQUIRES_EXPLICIT_ID", "kind": "subscription", "sku": sku,
                                "detail": f"Provide Owner-approved basePlanIds.{sku} (never invented automatically)"})
                continue
            matching_bp_id = _validate_explicit_id(bp_id, f"basePlanIds.{sku}")
            actions.append({"action": "CREATE_DRAFT", "kind": "subscription", "sku": sku,
                            "basePlanId": matching_bp_id,
                            "payload": _draft_subscription_body(want, matching_bp_id),
                            "detail": f"DRAFT subscription + base plan ({want['period']} INR {want['priceInr']})"})

        intro = want.get("introOffer")
        if intro and matching_bp_id:
            existing_offers = offers_of(sku, matching_bp_id) if existing_plans else []
            if existing_offers:
                good_offers = [
                    o for o in existing_offers
                    if len(o.get("phases", [])) == 1
                    and o["phases"][0].get("duration") == intro["duration"]
                    and o["phases"][0].get("recurrenceCount") == intro["recurrenceCount"]
                    and _is_inr((_india(o["phases"][0].get("regionalConfigs")) or {}).get("price"), intro["priceInr"])
                ]
                if good_offers:
                    actions.append({"action": "SKIP", "kind": "offer", "sku": sku,
                                    "basePlanId": matching_bp_id,
                                    "offerId": good_offers[0].get("offerId"),
                                    "detail": f"Matches approved intro {intro['duration']} INR {intro['priceInr']}"})
                else:
                    actions.append({"action": "CONFLICT", "kind": "offer", "sku": sku,
                                    "basePlanId": matching_bp_id,
                                    "detail": "Existing offer(s) do not match approved ₹1 P1D single-cycle intro"})
            else:
                oid = offer_ids.get(sku)
                if not oid:
                    actions.append({"action": "REQUIRES_EXPLICIT_ID", "kind": "offer", "sku": sku,
                                    "basePlanId": matching_bp_id,
                                    "detail": f"Provide Owner-approved offerIds.{sku} (never invented automatically)"})
                else:
                    valid_oid = _validate_explicit_id(oid, f"offerIds.{sku}")
                    actions.append({"action": "CREATE_DRAFT", "kind": "offer", "sku": sku,
                                    "basePlanId": matching_bp_id, "offerId": valid_oid,
                                    "payload": _draft_intro_offer_body(want, matching_bp_id, valid_oid),
                                    "detail": f"DRAFT intro offer ({intro['duration']} x{intro['recurrenceCount']} INR {intro['priceInr']})"})

    for want in approved["oneTime"]:
        sku = want["productId"]
        have = ones.get(sku)
        existing_opts = (have or {}).get("purchaseOptions", [])
        if existing_opts:
            good_opts = [
                o for o in existing_opts
                if "buyOption" in o
                and _is_inr((_india(o.get("regionalPricingAndAvailabilityConfigs")) or {}).get("price"), want["priceInr"])
            ]
            if good_opts:
                actions.append({"action": "SKIP", "kind": "oneTime", "sku": sku,
                                "purchaseOptionId": good_opts[0].get("purchaseOptionId"),
                                "detail": f"Matches approved one-time INR {want['priceInr']}"})
            else:
                actions.append({"action": "CONFLICT", "kind": "oneTime", "sku": sku,
                                "detail": f"Existing purchase option(s) do not match approved INR {want['priceInr']}"})
        else:
            poid = purchase_option_ids.get(sku)
            if not poid:
                actions.append({"action": "REQUIRES_EXPLICIT_ID", "kind": "oneTime", "sku": sku,
                                "detail": f"Provide Owner-approved purchaseOptionIds.{sku} (never invented automatically)"})
                continue
            valid_poid = _validate_explicit_id(poid, f"purchaseOptionIds.{sku}")
            actions.append({"action": "CREATE_DRAFT", "kind": "oneTime", "sku": sku,
                            "purchaseOptionId": valid_poid,
                            "payload": _draft_one_time_body(want, valid_poid),
                            "detail": f"DRAFT one-time product (INR {want['priceInr']})"})

    return actions


def sync_products(service, apply=False, explicit_ids=None):
    """Dry-run by default; creates missing approved SKUs strictly in DRAFT state only.

    Activation and customer-facing monetization are NEVER performed by this tool.
    After --apply, performs mandatory API read-back via reconcile().
    """
    money = service.monetization()
    subs_api = money.subscriptions()
    approved = json.loads((ROOT / "play/approved_products.json").read_text(encoding="utf-8"))

    def read_catalog():
        subscriptions = _pages(subs_api.list, "subscriptions")
        ones = _pages(money.onetimeproducts().list, "oneTimeProducts")
        cache = {}

        def offers_of(product, plan):
            if (product, plan) not in cache:
                cache[product, plan] = _pages(
                    subs_api.basePlans().offers().list, "subscriptionOffers",
                    productId=product, basePlanId=plan)
            return cache[product, plan]

        return subscriptions, ones, offers_of

    subscriptions, ones, offers_of = read_catalog()
    actions = plan_product_sync(approved, subscriptions, ones, offers_of, explicit_ids)
    for item in actions:
        print(f"  {item['action']} [{item['kind']}] {item['sku']}: {item['detail']}")

    blocking = [a for a in actions if a["action"] in ("CONFLICT", "REQUIRES_EXPLICIT_ID")]
    if blocking:
        raise GuardError(
            f"Product sync blocked ({len(blocking)} item(s) require explicit Owner-approved IDs or conflict resolution). Nothing was written."
        )

    creates = [a for a in actions if a["action"] == "CREATE_DRAFT"]
    if not creates:
        print("IDEMPOTENT: all 7 approved products already match; zero writes needed.")
        return {"applied": False, "created": 0, "actions": actions}

    if not apply:
        print(f"DRY RUN: {len(creates)} DRAFT product/offer creation(s) planned. Nothing was written.")
        return {"applied": False, "created": 0, "actions": actions}

    for item in creates:
        if item["kind"] == "subscription":
            subs_api.create(
                packageName=PACKAGE,
                productId=item["sku"],
                regionsVersion_version=REGIONS_VERSION,
                body=item["payload"],
            ).execute()
        elif item["kind"] == "offer":
            subs_api.basePlans().offers().create(
                packageName=PACKAGE,
                productId=item["sku"],
                basePlanId=item["basePlanId"],
                offerId=item["offerId"],
                regionsVersion_version=REGIONS_VERSION,
                body=item["payload"],
            ).execute()
        elif item["kind"] == "oneTime":
            money.onetimeproducts().patch(
                packageName=PACKAGE,
                productId=item["sku"],
                allowMissing=True,
                regionsVersion_version=REGIONS_VERSION,
                updateMask="purchaseOptions,listings",
                body=item["payload"],
            ).execute()

    # Mandatory read-back verification (note: DRAFT items stay inactive until separate Owner activation).
    rb_subs, rb_ones, rb_offers_of = read_catalog()
    rb_rows = reconcile(approved, rb_subs, rb_ones, rb_offers_of)
    for status, sku, item_name, detail in rb_rows:
        print(f"  READ-BACK {status} {sku} [{item_name}]: {detail}")
    print(f"Saved {len(creates)} DRAFT item(s). Activation and customer-facing monetization remain LOCKED.")
    return {"applied": True, "created": len(creates), "actions": actions, "readBack": rb_rows}


def _pages(method, key, **extra):
    items, token = [], None
    while True:
        args = {"packageName": PACKAGE, **extra, **({"pageToken": token} if token else {})}
        page = method(**args).execute()
        items += page.get(key, [])
        token = page.get("nextPageToken")
        if not token:
            return items


def check(service):
    """Read-only report. Returns True only if every read and every product row is PASS."""
    ok = True

    def area(name, func):
        nonlocal ok
        try:
            print(f"PASS {name}: {func()}")
        except Exception as error:
            ok = False
            print(f"FAIL {name}: {error}")

    with_edit = lambda read: lambda: _in_edit(service, read)

    def tracks(edit):
        require_internal_track(edit)
        return [(t["track"], [(r.get("status"), r.get("versionCodes")) for r in t.get("releases", [])])
                for t in edit.edits.tracks().list(**edit.args).execute().get("tracks", [])]

    area("app details", with_edit(lambda e: e.edits.details().get(**e.args).execute()
                                  .get("contactWebsite", "(no website)")))
    area("tracks", with_edit(tracks))
    area("listings", with_edit(lambda e: [
        l["language"] for l in e.edits.listings().list(**e.args).execute().get("listings", [])]))

    try:
        money = service.monetization()
        subs_api = money.subscriptions()
        approved = json.loads((ROOT / "play/approved_products.json").read_text(encoding="utf-8"))
        subscriptions = _pages(subs_api.list, "subscriptions")
        cache = {}

        def offers_of(product, plan):
            if (product, plan) not in cache:
                cache[product, plan] = _pages(subs_api.basePlans().offers().list, "subscriptionOffers",
                                              productId=product, basePlanId=plan)
            return cache[product, plan]

        rows = reconcile(approved, subscriptions,
                         _pages(money.onetimeproducts().list, "oneTimeProducts"), offers_of)
        for status, sku, item, detail in rows:
            print(f"  {status} {sku} [{item}]: {detail}")
        result = overall(rows)
        print(f"{result} product reconciliation (7 approved SKUs)")
        ids = describe_subscriptions(subscriptions, offers_of)
        print("IDs reported by Play:\n" + "\n".join(ids) if ids else "IDs reported by Play: none")
        ok = ok and result == PASS
    except Exception as error:
        ok = False
        print(f"FAIL product reconciliation: {error}")
    return ok


def _in_edit(service, read):
    with Edit(service) as edit:
        return read(edit)


def main(argv=None):
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("check")
    up = sub.add_parser("upload")
    for name in ("--aab", "--manifest", "--sha"):
        up.add_argument(name, required=True)
    listing = sub.add_parser("listing")
    listing.add_argument("--apply", action="store_true")
    testers = sub.add_parser("testers")
    testers.add_argument("--group", required=True)
    testers.add_argument("--apply", action="store_true")
    sync_p = sub.add_parser("sync-products")
    sync_p.add_argument("--ids-json", default="")
    sync_p.add_argument("--apply", action="store_true")
    build_check = sub.add_parser("verify-build")
    for name in ("--aab", "--manifest", "--sha", "--branch", "--version-code"):
        build_check.add_argument(name, required=True)
    args = parser.parse_args(argv)
    try:
        if args.command == "verify-build":
            verify_release(args.aab, args.manifest, args.sha, args.branch)
            code = aab_version_code(args.aab)
            if str(code) != args.version_code:
                raise GuardError(f"AAB versionCode is {code}, expected {args.version_code}.")
            print(f"Release files verified: versionCode={code}, manifest and AAB SHA-256 match.")
            return 0
        if args.command == "upload":
            verify_release(args.aab, args.manifest, args.sha)
        service = build_service()
        if args.command == "check":
            return 0 if check(service) else 1
        if args.command == "sync-products":
            explicit_ids = json.loads(Path(args.ids_json).read_text(encoding="utf-8")) if args.ids_json else None
            sync_products(service, apply=args.apply, explicit_ids=explicit_ids)
            return 0
        from googleapiclient.http import MediaFileUpload
        if args.command == "upload":
            media = MediaFileUpload(args.aab, mimetype="application/octet-stream", resumable=True)
            print(f"Uploaded versionCode {upload(service, media)} as a DRAFT on Internal testing.")
        elif args.command == "listing":
            update_listing(service, ROOT / "play/listing/default", args.apply,
                           lambda path, mime: MediaFileUpload(path, mimetype=mime))
        else:
            set_testers(service, args.group, args.apply)
        return 0
    except GuardError as error:
        print(f"::error::{error}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
