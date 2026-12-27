"""Google Play Developer API tool for one app. Commands: check, upload, listing, testers.

Authentication: a short-lived access token in PLAY_ACCESS_TOKEN (from GitHub OIDC +
Workload Identity Federation). No key files are read or written.

Hard limits, by construction: no production/open-testing track writes, releases are
drafts only, and no product, price, order, purchase or refund writes.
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
    tracks = edit.edits.tracks().list(**edit.args).execute().get("tracks", [])
    print(f"tracks reported by Play: {sorted(t.get('track', '?') for t in tracks)}")
    for track in tracks:
        if track.get("track") == INTERNAL_TRACK:
            return track
    names = sorted(t.get("track", "?") for t in tracks)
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


def _price(money):
    return int(money.get("units", 0)) + money.get("nanos", 0) / 1e9


def compare_products(approved, subscriptions, one_time):
    """Return mismatches between approved SKUs and what Play reports (India prices)."""
    problems = []
    subs = {s["productId"]: s for s in subscriptions}
    ones = {p["productId"]: p for p in one_time}
    for want in approved["subscriptions"]:
        have = subs.get(want["productId"])
        if not have:
            problems.append(f"{want['productId']}: missing")
            continue
        found = [(p.get("autoRenewingBasePlanType", {}).get("billingPeriodDuration"), _price(c["price"]))
                 for p in have.get("basePlans", []) for c in p.get("regionalConfigs", [])
                 if c.get("regionCode") == "IN" and c.get("price")]
        if (want["period"], want["priceInr"]) not in found:
            problems.append(f"{want['productId']}: expected {want['period']} INR {want['priceInr']}, found {found}")
    for want in approved["oneTime"]:
        have = ones.get(want["productId"])
        if not have:
            problems.append(f"{want['productId']}: missing")
            continue
        found = [_price(c["price"]) for o in have.get("purchaseOptions", [])
                 for c in o.get("regionalPricingAndAvailabilityConfigs", [])
                 if c.get("regionCode") == "IN" and c.get("price")]
        if want["priceInr"] not in found:
            problems.append(f"{want['productId']}: expected INR {want['priceInr']}, found {found}")
    return problems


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
    """Read-only report. Each area is PASS/FAIL on its own; returns True if all reads pass."""
    ok = True

    def area(name, func):
        nonlocal ok
        try:
            print(f"PASS {name}: {func()}")
        except Exception as error:
            ok = False
            print(f"FAIL {name}: {error}")

    with_edit = lambda read: lambda: _in_edit(service, read)
    area("app details", with_edit(lambda e: e.edits.details().get(**e.args).execute()
                                  .get("contactWebsite", "(no website)")))
    area("tracks", with_edit(lambda e: [
        (t["track"], [(r.get("status"), r.get("versionCodes")) for r in t.get("releases", [])])
        for t in e.edits.tracks().list(**e.args).execute().get("tracks", [])]))
    area("listings", with_edit(lambda e: [
        l["language"] for l in e.edits.listings().list(**e.args).execute().get("listings", [])]))

    def products():
        money = service.monetization()
        approved = json.loads((ROOT / "play/approved_products.json").read_text(encoding="utf-8"))
        problems = compare_products(
            approved, _pages(money.subscriptions().list, "subscriptions"),
            _pages(money.onetimeproducts().list, "oneTimeProducts"))
        return "all 7 match" if not problems else "NOT MATCHING " + "; ".join(problems)

    area("products (read-back)", products)

    def plan_ids():
        subs_api = service.monetization().subscriptions()
        found = describe_subscriptions(
            _pages(subs_api.list, "subscriptions"),
            lambda product, plan: _pages(subs_api.basePlans().offers().list, "subscriptionOffers",
                                         productId=product, basePlanId=plan))
        return "\n" + "\n".join(found) if found else "no base plans exist yet"

    area("base plan and offer IDs", plan_ids)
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
