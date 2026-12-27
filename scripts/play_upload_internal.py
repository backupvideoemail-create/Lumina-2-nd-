"""Upload a signed AAB to the Google Play *internal* testing track only.

Reads the service-account key from PLAY_SERVICE_ACCOUNT_JSON. Never prints it.
"""
import json
import os
import sys

PACKAGE_NAME = "com.aiprimestudio.app"
TRACK = "internal"  # hard-coded on purpose: this script cannot reach production
ALLOWED_STATUS = ("draft", "completed")
SCOPE = "https://www.googleapis.com/auth/androidpublisher"


def upload(service, aab_media, status):
    """Create an edit, upload the bundle, assign it to the internal track, commit."""
    if status not in ALLOWED_STATUS:
        raise ValueError(f"status must be one of {ALLOWED_STATUS}, got {status!r}")
    edits = service.edits()
    edit_id = edits.insert(packageName=PACKAGE_NAME, body={}).execute()["id"]
    bundle = edits.bundles().upload(
        packageName=PACKAGE_NAME, editId=edit_id, media_body=aab_media
    ).execute()
    version_code = bundle["versionCode"]
    edits.tracks().update(
        packageName=PACKAGE_NAME,
        editId=edit_id,
        track=TRACK,
        body={"track": TRACK, "releases": [{"status": status, "versionCodes": [str(version_code)]}]},
    ).execute()
    edits.commit(packageName=PACKAGE_NAME, editId=edit_id).execute()
    return version_code


def main(argv):
    if len(argv) != 3:
        print("usage: play_upload_internal.py <app-release.aab> <draft|completed>")
        return 2
    aab_path, status = argv[1], argv[2]
    raw_key = os.environ.get("PLAY_SERVICE_ACCOUNT_JSON", "").strip()
    if not raw_key:
        print("::error::GitHub secret PLAY_SERVICE_ACCOUNT_JSON is missing.")
        return 1
    if not os.path.isfile(aab_path):
        print(f"::error::AAB not found: {aab_path}")
        return 1

    from google.oauth2 import service_account
    from googleapiclient.discovery import build
    from googleapiclient.http import MediaFileUpload

    credentials = service_account.Credentials.from_service_account_info(
        json.loads(raw_key), scopes=[SCOPE]
    )
    service = build("androidpublisher", "v3", credentials=credentials, cache_discovery=False)
    media = MediaFileUpload(aab_path, mimetype="application/octet-stream", resumable=True)
    version_code = upload(service, media, status)
    print(f"Uploaded versionCode {version_code} to '{TRACK}' track with status '{status}'.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
