"""Google Play Developer API tool for one app. Commands: check, upload, listing, testers, sync-products, verify-build.

Authentication: a short-lived access token in PLAY_ACCESS_TOKEN (from GitHub OIDC +
Workload Identity Federation). No key files are read or written.

Hard limits, by construction: no production/open-testing track writes, releases are
drafts only, track 'qa' is verified strictly (fails closed if only 'internal' exists),
and product creation is dry-run/DRAFT-only (zero activation, preserves existing IDs,
proposes stable IDs only for genuinely missing resources with collision checks, requires
explicit Owner approval for writes, and fails non-zero on DRAFT read-back mismatch).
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
    """Base plan and offer IDs, states, and India prices exactly as Play reports them."""
    lines = []
    for sub_ in subscriptions:
        sku = sub_["productId"]
        archived = " archived=True" if sub_.get("archived") else ""
        if not sub_.get("basePlans"):
            lines.append(f"{sku}{archived} (no base plans)")
            continue
        for plan in sub_.get("basePlans", []):
            period = plan.get("autoRenewingBasePlanType", {}).get("billingPeriodDuration")
            india = _india(plan.get("regionalConfigs")) or {}
            lines.append(
                f"{sku}{archived} basePlanId={plan.get('basePlanId')} "
                f"state={plan.get('state')} period={period} "
                f"price={_shown(india.get('price'))} "
                f"newSub={india.get('newSubscriberAvailability')}"
            )
            for offer in offers_of(sku, plan.get("basePlanId")):
                phases = [
                    (p.get("duration"), p.get("recurrenceCount"),
                     _shown((_india(p.get("regionalConfigs")) or {}).get("price")))
                    for p in offer.get("phases", [])
                ]
                o_india = _india(offer.get("regionalConfigs")) or {}
                lines.append(
                    f"  offerId={offer.get('offerId')} state={offer.get('state')} "
                    f"newSub={o_india.get('newSubscriberAvailability')} phases={phases}"
                )
    return lines


def describe_catalog(subscriptions, one_time, offers_of):
    """Full read-only ID, state, and India price dump for subscriptions and one-time SKUs."""
    lines = describe_subscriptions(subscriptions, offers_of)
    for prod in one_time:
        sku = prod["productId"]
        options = prod.get("purchaseOptions", [])
        if not options:
            lines.append(f"{sku} (no purchase options)")
            continue
        for opt in options:
            india = _india(opt.get("regionalPricingAndAvailabilityConfigs")) or {}
            lines.append(
                f"{sku} purchaseOptionId={opt.get('purchaseOptionId')} "
                f"state={opt.get('state')} price={_shown(india.get('price'))} "
                f"availability={india.get('availability')}"
            )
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

# Deterministic proposed IDs used ONLY for genuinely missing resources during planning.
# Existing Play IDs are always preserved and never overwritten.
# Actual catalogue writes still require explicit Owner approval (--ids-json + --apply).
PROPOSED_NEW_RESOURCE_IDS = {
    "basePlanIds": {
        "sub_double_bonanza_weekly": "weekly-499",
        "sub_weekly_creator": "weekly-199",
        "sub_monthly_creator": "monthly-998",
    },
    "offerIds": {
        "sub_double_bonanza_weekly": "intro-1rs-p1d",
    },
    "purchaseOptionIds": {
        "topup_49": "buy-49",
        "topup_99": "buy-99",
        "topup_199": "buy-199",
        "topup_399": "buy-399",
    },
}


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


def _choose_new_id(bucket, sku, explicit_map, used_in_batch, existing_for_scope):
    """Select an explicit ID or a deterministic proposed ID for a genuinely missing resource.

    Validates Play ID format and rejects collisions against existing Play IDs or
    other IDs already claimed in the same sync plan.
    """
    explicit_val = explicit_map.get(sku)
    if explicit_val:
        chosen = _validate_explicit_id(explicit_val, f"{bucket}.{sku}")
        source = "explicit"
    else:
        proposed = (PROPOSED_NEW_RESOURCE_IDS.get(bucket) or {}).get(sku)
        if not proposed:
            return None, None, f"No approved or proposed {bucket}.{sku} defined."
        chosen = _validate_explicit_id(proposed, f"proposed {bucket}.{sku}")
        source = "proposed"

    if chosen in existing_for_scope:
        return chosen, source, (
            f"ID collision: {bucket}.{sku}={chosen!r} already exists in Play for this resource scope."
        )
    owner = used_in_batch.get(chosen)
    if owner and owner != sku:
        return chosen, source, (
            f"ID collision: {bucket}.{sku}={chosen!r} duplicates {bucket}.{owner}."
        )
    used_in_batch[chosen] = sku
    return chosen, source, None


def _draft_listing_matches(have_listings, expected_listing):
    """Verify listing metadata only when Play returns listings in the read-back payload."""
    if not have_listings:
        return []
    match = next((l for l in have_listings if l.get("languageCode") == expected_listing["languageCode"]), None)
    if not match:
        return [f"missing listing {expected_listing['languageCode']}"]
    problems = []
    if match.get("title") != expected_listing["title"]:
        problems.append(f"listing title {match.get('title')!r}, expected {expected_listing['title']!r}")
    if match.get("description") != expected_listing["description"]:
        problems.append("listing description mismatch")
    return problems


def plan_product_sync(approved, subscriptions, one_time, offers_of, explicit_ids=None):
    """Build an idempotent, DRAFT-only creation plan for all 7 approved SKUs.

    1. Reads existing Play IDs first and preserves every matching existing ID.
    2. Generates deterministic proposed stable IDs ONLY for genuinely missing resources.
    3. Validates collisions against existing Play IDs and across planned IDs.
    4. Never overwrites conflicting financial records or activates monetization.
    """
    explicit = explicit_ids or {}
    base_plan_ids = explicit.get("basePlanIds") or {}
    offer_ids = explicit.get("offerIds") or {}
    purchase_option_ids = explicit.get("purchaseOptionIds") or {}

    subs = {s["productId"]: s for s in subscriptions}
    ones = {p["productId"]: p for p in one_time}
    used_bp_ids = {}
    used_offer_ids = {}
    used_po_ids = {}
    actions = []

    for want in approved["subscriptions"]:
        sku = want["productId"]
        have = subs.get(sku)
        existing_plans = (have or {}).get("basePlans", [])
        existing_bp_id_set = {p.get("basePlanId") for p in existing_plans if p.get("basePlanId")}
        matching_bp_id = None

        if have and have.get("archived"):
            actions.append({"action": "CONFLICT", "kind": "subscription", "sku": sku,
                            "detail": "Subscription is archived in Play Console."})
            continue

        if existing_plans:
            good_plans = [
                p for p in existing_plans
                if p.get("autoRenewingBasePlanType", {}).get("billingPeriodDuration") == want["period"]
                and _is_inr((_india(p.get("regionalConfigs")) or {}).get("price"), want["priceInr"])
            ]
            if good_plans:
                chosen_plan = good_plans[0]
                matching_bp_id = chosen_plan.get("basePlanId")
                used_bp_ids[matching_bp_id] = sku
                actions.append({
                    "action": "SKIP",
                    "kind": "subscription",
                    "sku": sku,
                    "basePlanId": matching_bp_id,
                    "idSource": "existing",
                    "expectedState": chosen_plan.get("state"),
                    "detail": (
                        f"Preserved existing basePlanId={matching_bp_id!r}; matches approved "
                        f"{want['period']} INR {want['priceInr']} (state={chosen_plan.get('state')})"
                    ),
                })
            else:
                actions.append({
                    "action": "CONFLICT",
                    "kind": "subscription",
                    "sku": sku,
                    "detail": f"Existing base plan(s) do not match approved {want['period']} INR {want['priceInr']}",
                })
                continue
        else:
            bp_id, id_source, err = _choose_new_id(
                "basePlanIds", sku, base_plan_ids, used_bp_ids, existing_bp_id_set
            )
            if err:
                actions.append({"action": "COLLISION" if "collision" in err.lower() else "REQUIRES_EXPLICIT_ID",
                                "kind": "subscription", "sku": sku, "detail": err})
                continue
            matching_bp_id = bp_id
            actions.append({
                "action": "CREATE_DRAFT",
                "kind": "subscription",
                "sku": sku,
                "basePlanId": matching_bp_id,
                "idSource": id_source,
                "expectedState": "DRAFT",
                "payload": _draft_subscription_body(want, matching_bp_id),
                "detail": (
                    f"DRAFT subscription + basePlanId={matching_bp_id!r} ({id_source}) "
                    f"({want['period']} INR {want['priceInr']})"
                ),
            })

        intro = want.get("introOffer")
        if intro and matching_bp_id:
            existing_offers = offers_of(sku, matching_bp_id) if existing_plans else []
            existing_offer_id_set = {o.get("offerId") for o in existing_offers if o.get("offerId")}
            if existing_offers:
                good_offers = [
                    o for o in existing_offers
                    if len(o.get("phases", [])) == 1
                    and o["phases"][0].get("duration") == intro["duration"]
                    and o["phases"][0].get("recurrenceCount") == intro["recurrenceCount"]
                    and _is_inr((_india(o["phases"][0].get("regionalConfigs")) or {}).get("price"), intro["priceInr"])
                ]
                if good_offers:
                    chosen_offer = good_offers[0]
                    oid = chosen_offer.get("offerId")
                    used_offer_ids[oid] = sku
                    actions.append({
                        "action": "SKIP",
                        "kind": "offer",
                        "sku": sku,
                        "basePlanId": matching_bp_id,
                        "offerId": oid,
                        "idSource": "existing",
                        "expectedState": chosen_offer.get("state"),
                        "detail": (
                            f"Preserved existing offerId={oid!r}; matches approved intro "
                            f"{intro['duration']} INR {intro['priceInr']} (state={chosen_offer.get('state')})"
                        ),
                    })
                else:
                    actions.append({
                        "action": "CONFLICT",
                        "kind": "offer",
                        "sku": sku,
                        "basePlanId": matching_bp_id,
                        "detail": "Existing offer(s) do not match approved ₹1 P1D single-cycle intro",
                    })
            else:
                oid, oid_source, err = _choose_new_id(
                    "offerIds", sku, offer_ids, used_offer_ids, existing_offer_id_set
                )
                if err:
                    actions.append({"action": "COLLISION" if "collision" in err.lower() else "REQUIRES_EXPLICIT_ID",
                                    "kind": "offer", "sku": sku, "basePlanId": matching_bp_id, "detail": err})
                else:
                    actions.append({
                        "action": "CREATE_DRAFT",
                        "kind": "offer",
                        "sku": sku,
                        "basePlanId": matching_bp_id,
                        "offerId": oid,
                        "idSource": oid_source,
                        "expectedState": "DRAFT",
                        "payload": _draft_intro_offer_body(want, matching_bp_id, oid),
                        "detail": (
                            f"DRAFT intro offer offerId={oid!r} ({oid_source}) "
                            f"({intro['duration']} x{intro['recurrenceCount']} INR {intro['priceInr']})"
                        ),
                    })

    for want in approved["oneTime"]:
        sku = want["productId"]
        have = ones.get(sku)
        existing_opts = (have or {}).get("purchaseOptions", [])
        existing_po_id_set = {o.get("purchaseOptionId") for o in existing_opts if o.get("purchaseOptionId")}
        if existing_opts:
            good_opts = [
                o for o in existing_opts
                if "buyOption" in o
                and _is_inr((_india(o.get("regionalPricingAndAvailabilityConfigs")) or {}).get("price"), want["priceInr"])
            ]
            if good_opts:
                chosen_opt = good_opts[0]
                poid = chosen_opt.get("purchaseOptionId")
                used_po_ids[poid] = sku
                actions.append({
                    "action": "SKIP",
                    "kind": "oneTime",
                    "sku": sku,
                    "purchaseOptionId": poid,
                    "idSource": "existing",
                    "expectedState": chosen_opt.get("state"),
                    "detail": (
                        f"Preserved existing purchaseOptionId={poid!r}; matches approved "
                        f"one-time INR {want['priceInr']} (state={chosen_opt.get('state')})"
                    ),
                })
            else:
                actions.append({
                    "action": "CONFLICT",
                    "kind": "oneTime",
                    "sku": sku,
                    "detail": f"Existing purchase option(s) do not match approved INR {want['priceInr']}",
                })
        else:
            poid, po_source, err = _choose_new_id(
                "purchaseOptionIds", sku, purchase_option_ids, used_po_ids, existing_po_id_set
            )
            if err:
                actions.append({"action": "COLLISION" if "collision" in err.lower() else "REQUIRES_EXPLICIT_ID",
                                "kind": "oneTime", "sku": sku, "detail": err})
                continue
            actions.append({
                "action": "CREATE_DRAFT",
                "kind": "oneTime",
                "sku": sku,
                "purchaseOptionId": poid,
                "idSource": po_source,
                "expectedState": "DRAFT",
                "payload": _draft_one_time_body(want, poid),
                "detail": f"DRAFT one-time purchaseOptionId={poid!r} ({po_source}) (INR {want['priceInr']})",
            })

    return actions


def proposed_ids_json(actions):
    """Return a ready-to-review explicit IDs dict for any CREATE_DRAFT actions using proposed IDs."""
    out = {"basePlanIds": {}, "offerIds": {}, "purchaseOptionIds": {}}
    for item in actions:
        if item.get("action") != "CREATE_DRAFT" or item.get("idSource") != "proposed":
            continue
        if item["kind"] == "subscription":
            out["basePlanIds"][item["sku"]] = item["basePlanId"]
        elif item["kind"] == "offer":
            out["offerIds"][item["sku"]] = item["offerId"]
        elif item["kind"] == "oneTime":
            out["purchaseOptionIds"][item["sku"]] = item["purchaseOptionId"]
    return {k: v for k, v in out.items() if v}


def reconcile_draft_sync(approved, subscriptions, one_time, offers_of, planned_actions):
    """Verify exact DRAFT configuration for newly created items and preserved state for SKIP items.

    Unlike reconcile() (which checks live ACTIVE/AVAILABLE state), this validates that
    newly written items remained strictly DRAFT and unavailable to customers, with exact
    approved IDs, periods, recurrence counts, and INR prices.
    """
    subs_want = {w["productId"]: w for w in approved["subscriptions"]}
    ones_want = {w["productId"]: w for w in approved["oneTime"]}
    subs_have = {s["productId"]: s for s in subscriptions}
    ones_have = {p["productId"]: p for p in one_time}

    rows = []
    for item in planned_actions:
        action = item.get("action")
        if action not in ("CREATE_DRAFT", "SKIP"):
            rows.append((FAIL, item["sku"], item["kind"], f"unexpected action {action}"))
            continue

        kind = item["kind"]
        sku = item["sku"]
        expected_state = "DRAFT" if action == "CREATE_DRAFT" else item.get("expectedState")
        is_draft_create = action == "CREATE_DRAFT"

        if kind == "subscription":
            want = subs_want[sku]
            bp_id = item["basePlanId"]
            have = subs_have.get(sku)
            if not have:
                rows.append((FAIL, sku, f"subscription {bp_id}", "not found on read-back"))
                continue
            problems = []
            if have.get("archived"):
                problems.append("archived")
            plan = next((p for p in have.get("basePlans", []) if p.get("basePlanId") == bp_id), None)
            if not plan:
                rows.append((FAIL, sku, f"subscription {bp_id}", f"basePlanId {bp_id!r} missing on read-back"))
                continue
            if plan.get("state") != expected_state:
                problems.append(f"state {plan.get('state')!r}, expected {expected_state!r}")
            renewing = plan.get("autoRenewingBasePlanType") or {}
            if renewing.get("billingPeriodDuration") != want["period"]:
                problems.append(f"period {renewing.get('billingPeriodDuration')!r}, expected {want['period']!r}")
            india = _india(plan.get("regionalConfigs")) or {}
            if not _is_inr(india.get("price"), want["priceInr"]):
                problems.append(f"India price {_shown(india.get('price'))}, expected INR {want['priceInr']}")
            if is_draft_create and india.get("newSubscriberAvailability") is not False:
                problems.append(
                    f"DRAFT newSubscriberAvailability={india.get('newSubscriberAvailability')!r}, expected False"
                )
            if is_draft_create:
                problems += _draft_listing_matches(have.get("listings"), item["payload"]["listings"][0])
            rows.append((
                FAIL if problems else PASS,
                sku,
                f"subscription {bp_id}",
                "; ".join(problems) if problems else f"verified state={plan.get('state')} {want['period']} INR {want['priceInr']}",
            ))

        elif kind == "offer":
            want = subs_want[sku]
            intro = want["introOffer"]
            bp_id = item["basePlanId"]
            oid = item["offerId"]
            offer = next((o for o in offers_of(sku, bp_id) if o.get("offerId") == oid), None)
            if not offer:
                rows.append((FAIL, sku, f"offer {oid}", f"offerId {oid!r} missing on read-back"))
                continue
            problems = []
            if offer.get("state") != expected_state:
                problems.append(f"state {offer.get('state')!r}, expected {expected_state!r}")
            phases = offer.get("phases") or []
            if len(phases) != 1:
                problems.append(f"phases count {len(phases)}, expected 1")
            else:
                ph = phases[0]
                if ph.get("duration") != intro["duration"]:
                    problems.append(f"duration {ph.get('duration')!r}, expected {intro['duration']!r}")
                if ph.get("recurrenceCount") != intro["recurrenceCount"]:
                    problems.append(
                        f"recurrenceCount {ph.get('recurrenceCount')!r}, expected {intro['recurrenceCount']!r}"
                    )
                ph_india = _india(ph.get("regionalConfigs")) or {}
                if not _is_inr(ph_india.get("price"), intro["priceInr"]):
                    problems.append(f"phase India price {_shown(ph_india.get('price'))}, expected INR {intro['priceInr']}")
            if is_draft_create:
                o_india = _india(offer.get("regionalConfigs")) or {}
                if o_india.get("newSubscriberAvailability") is not False:
                    problems.append(
                        f"DRAFT newSubscriberAvailability={o_india.get('newSubscriberAvailability')!r}, expected False"
                    )
            rows.append((
                FAIL if problems else PASS,
                sku,
                f"offer {oid}",
                "; ".join(problems) if problems else f"verified state={offer.get('state')} {intro['duration']} x{intro['recurrenceCount']} INR {intro['priceInr']}",
            ))

        elif kind == "oneTime":
            want = ones_want[sku]
            poid = item["purchaseOptionId"]
            have = ones_have.get(sku)
            if not have:
                rows.append((FAIL, sku, f"oneTime {poid}", "not found on read-back"))
                continue
            opt = next((o for o in have.get("purchaseOptions", []) if o.get("purchaseOptionId") == poid), None)
            if not opt:
                rows.append((FAIL, sku, f"oneTime {poid}", f"purchaseOptionId {poid!r} missing on read-back"))
                continue
            problems = []
            if opt.get("state") != expected_state:
                problems.append(f"state {opt.get('state')!r}, expected {expected_state!r}")
            if "buyOption" not in opt:
                problems.append("not a buyOption")
            india = _india(opt.get("regionalPricingAndAvailabilityConfigs")) or {}
            if not _is_inr(india.get("price"), want["priceInr"]):
                problems.append(f"India price {_shown(india.get('price'))}, expected INR {want['priceInr']}")
            if is_draft_create and india.get("availability") != "NO_LONGER_AVAILABLE":
                problems.append(
                    f"DRAFT availability={india.get('availability')!r}, expected 'NO_LONGER_AVAILABLE'"
                )
            if is_draft_create:
                problems += _draft_listing_matches(have.get("listings"), item["payload"]["listings"][0])
            rows.append((
                FAIL if problems else PASS,
                sku,
                f"oneTime {poid}",
                "; ".join(problems) if problems else f"verified state={opt.get('state')} INR {want['priceInr']}",
            ))

    return rows


def sync_products(service, apply=False, explicit_ids=None):
    """Dry-run by default; creates missing approved SKUs strictly in DRAFT state only.

    Reads existing Play IDs first, preserves them, and proposes deterministic IDs only
    for genuinely missing resources (with collision validation). Actual catalogue writes
    require BOTH explicit Owner-approved IDs (--ids-json) AND --apply.
    After --apply, performs exact DRAFT read-back verification and exits non-zero on
    any mismatch.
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
    existing_lines = describe_catalog(subscriptions, ones, offers_of)
    print("Existing Play IDs:\n" + ("\n".join("  " + line for line in existing_lines) if existing_lines else "  none"))

    actions = plan_product_sync(approved, subscriptions, ones, offers_of, explicit_ids)
    for item in actions:
        print(f"  {item['action']} [{item['kind']}] {item['sku']}: {item['detail']}")

    blocking = [a for a in actions if a["action"] in ("CONFLICT", "COLLISION", "REQUIRES_EXPLICIT_ID")]
    if blocking:
        raise GuardError(
            f"Product sync blocked ({len(blocking)} conflict/collision/ID issue(s)). Nothing was written."
        )

    creates = [a for a in actions if a["action"] == "CREATE_DRAFT"]
    if not creates:
        print("IDEMPOTENT: all 7 approved products already match; zero writes needed.")
        return {"applied": False, "created": 0, "actions": actions}

    proposed = proposed_ids_json(actions)
    if proposed:
        print("Proposed stable IDs for genuinely missing resources (requires Owner approval before --apply):")
        print(json.dumps(proposed, indent=2))

    if not apply:
        print(f"DRY RUN: {len(creates)} DRAFT product/offer creation(s) planned. Nothing was written.")
        return {"applied": False, "created": 0, "actions": actions, "proposedIds": proposed}

    unapproved = [a for a in creates if a.get("idSource") != "explicit"]
    if unapproved:
        raise GuardError(
            f"Refusing --apply: {len(unapproved)} missing resource(s) use proposed IDs without explicit "
            "Owner approval via --ids-json. Review the proposed IDs JSON above, obtain Owner approval, "
            "and re-run with --ids-json. Nothing was written."
        )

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

    # Mandatory exact DRAFT read-back verification (exits non-zero on ANY mismatch).
    rb_subs, rb_ones, rb_offers_of = read_catalog()
    rb_rows = reconcile_draft_sync(approved, rb_subs, rb_ones, rb_offers_of, actions)
    for status, sku, item_name, detail in rb_rows:
        print(f"  READ-BACK {status} {sku} [{item_name}]: {detail}")
    failed_rb = [row for row in rb_rows if row[0] != PASS]
    if failed_rb:
        raise GuardError(
            f"DRAFT read-back verification failed for {len(failed_rb)} item(s). "
            "Inspect the READ-BACK FAIL lines above before retrying or activating anything."
        )
    print(
        f"Saved and read back {len(creates)} DRAFT item(s) with exact DRAFT verification. "
        "Activation and customer-facing monetization remain LOCKED."
    )
    return {"applied": True, "created": len(creates), "actions": actions, "readBack": rb_rows}


def _pages(method, key, **extra):
    items, token = [], None
    while True:
        args = {"packageName": PACKAGE, **extra, **({"pageToken": token} if token else {})}
        page = method(**args).execute()
        items += _items(page, key, "productId" if key != "subscriptionOffers" else "offerId")
        token = page.get("nextPageToken")
        if not token:
            return items


def _in_edit(service, read):
    with Edit(service) as edit:
        return read(edit)


def _items(response, key, id_field):
    """The list under `key`. Google omits empty lists; any other unexpected shape is an error."""
    if not isinstance(response, dict):
        raise ValueError(f"malformed API response: expected an object with '{key}'")
    items = response.get(key, [])
    if not isinstance(items, list) or not all(
            isinstance(i, dict) and isinstance(i.get(id_field), str) for i in items):
        raise ValueError(f"malformed API response: bad '{key}' list")
    return items


def _releases(track):
    releases = track.get("releases", [])
    if not isinstance(releases, list) or not all(isinstance(r, dict) for r in releases):
        raise ValueError("malformed API response: bad 'releases' list")
    return [(r.get("status"), r.get("versionCodes")) for r in releases]


def _probe_track(service, name):
    """Read one track by its API name. Only HTTP 404 means absent; other errors are failures."""
    def read(edit):
        try:
            track = edit.edits.tracks().get(track=name, **edit.args).execute()
        except Exception as error:
            if getattr(getattr(error, "resp", None), "status", None) == 404:
                return "NOT FOUND (HTTP 404)"
            raise
        if not isinstance(track, dict) or track.get("track") != name:
            raise ValueError(f"malformed API response for track '{name}'")
        return f"FOUND, releases={_releases(track)}"
    return _in_edit(service, read)


SKU_STATES = {PASS: "READY", MISSING: "NOT CONFIGURED", FAIL: "BLOCKED"}


def check(service):
    """Read-only report with two separate results.

    Workflow execution: False (non-zero exit) only when authentication, an API call or a
    response could not be trusted. Play readiness: READY or BLOCKED, reported in the log
    and step summary; blockers alone do not fail the run. Upload guards are unaffected.
    """
    errors, blockers, lines = [], [], []

    def area(name, func):
        try:
            return func()
        except Exception as error:
            errors.append(f"{name}: {error}")
            return None

    def details(edit):
        found = edit.edits.details().get(**edit.args).execute()
        if not isinstance(found, dict) or not found.get("defaultLanguage"):
            raise ValueError("malformed API response: app details without defaultLanguage")
        return found

    app = area("app details", lambda: _in_edit(service, details))
    if app is not None:
        lines += ["### App", f"- Package: `{PACKAGE}`",
                  f"- Default language: {app['defaultLanguage']}",
                  f"- Contact website: {app.get('contactWebsite') or '(none)'}"]

    tracks = area("tracks", lambda: _in_edit(service, lambda e: [
        (t["track"], _releases(t))
        for t in _items(e.edits.tracks().list(**e.args).execute(), "tracks", "track")]))
    if tracks is not None:
        lines += ["", "### Tracks (edits.tracks.list)"]
        lines += [f"- `{name}`: releases={releases}" for name, releases in tracks] or ["- none"]

    lines += ["", "### Track probe (edits.tracks.get)"]
    for name in (INTERNAL_TRACK, "internal"):
        result = area(f"track '{name}'", lambda: _probe_track(service, name))
        lines.append(f"- `{name}`: {result or 'ERROR'}")
    if tracks is not None:
        if INTERNAL_TRACK in [name for name, _ in tracks]:
            lines.append(f"- Internal testing identity: READY (`{INTERNAL_TRACK}` is listed)")
        else:
            blockers.append(f"Internal testing track identity unresolved: `{INTERNAL_TRACK}` is not "
                            "listed; `internal` is not verified as its replacement. Upload stays blocked.")
            lines.append("- Internal testing identity: BLOCKED (not verified; upload stays blocked)")

    languages = area("listings", lambda: _in_edit(service, lambda e: [
        l["language"]
        for l in _items(e.edits.listings().list(**e.args).execute(), "listings", "language")]))
    if languages is not None:
        lines += ["", "### Store listings", f"- {', '.join(languages) or 'NOT CONFIGURED'}"]
        if not languages:
            blockers.append("No store listing is configured.")

    def catalog():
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

        one_time = _pages(money.onetimeproducts().list, "oneTimeProducts")
        rows = reconcile(approved, subscriptions, one_time, offers_of)
        skus = [w["productId"] for w in approved["subscriptions"] + approved["oneTime"]]
        return skus, rows, describe_catalog(subscriptions, one_time, offers_of)

    products = area("product reconciliation", catalog)
    if products is not None:
        skus, rows, ids = products
        lines += ["", f"### Products ({len(skus)} approved SKUs)", "",
                  "| SKU | State | Detail |", "|---|---|---|"]
        for sku in skus:
            mine = [row for row in rows if row[1] == sku]
            state = SKU_STATES[overall(mine)]
            detail = "; ".join(f"{item}: {status} ({text})" for status, _, item, text in mine)
            lines.append(f"| `{sku}` | {state} | {detail.replace('|', '/')} |")
            if state != "READY":
                blockers.append(f"{sku}: {state}")
        lines += ["", "IDs reported by Play:"] + ([f"- {line.strip()}" for line in ids] or ["- none"])

    execution = "FAILED" if errors else "SUCCESS"
    readiness = "UNKNOWN (reads failed)" if errors else "BLOCKED" if blockers else "READY"
    head = ["## Play Read-only Check", "", f"**Workflow execution: {execution}**  ",
            f"**Play readiness: {readiness}**", ""]
    if errors:
        head += ["### Execution errors"] + [f"- {e}" for e in errors] + [""]
    if blockers:
        head += ["### Readiness blockers"] + [f"- {b}" for b in blockers] + [""]
    report = "\n".join(head + lines) + "\n"
    print(report)
    summary = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(report)
    if errors:
        print("::error::Play read-only check could not complete; see execution errors.")
    elif blockers:
        print(f"::warning::Play readiness BLOCKED ({len(blockers)} blocker(s)). A green run is not readiness.")
    return not errors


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
