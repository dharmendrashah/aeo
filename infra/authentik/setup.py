#!/usr/bin/env python3
"""Create-or-update the `aeo` OAuth2 provider and application in Authentik.

Idempotent. Copies flows, signing key and scope mappings from an existing
confidential OAuth2 provider (AUTHENTIK_TEMPLATE_PROVIDER_PK).

Environment: AUTHENTIK_BASE_URL (https://auth.example.com), AUTHENTIK_TOKEN (or in
the repo's .env), AUTHENTIK_TEMPLATE_PROVIDER_PK. Writes AUTHENTIK_* for Elmo into .env.

    python3 infra/authentik/setup.py --app-url http://localhost:3410 [--app-url https://...]
"""
import argparse
import json
import os
import re
import secrets
import sys
import urllib.error
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SLUG = "aeo"


def required(name):
    value = os.environ.get(name) or read_env(os.path.join(ROOT, ".env")).get(name)
    if not value:
        sys.exit(f"{name} is required (environment or {ROOT}/.env)")
    return value


def read_env(path):
    out = {}
    if os.path.exists(path):
        for line in open(path):
            m = re.match(r"^([A-Z0-9_]+)=(.*)$", line.strip())
            if m:
                out[m.group(1)] = m.group(2).strip().strip('"')
    return out


BASE = required("AUTHENTIK_BASE_URL").rstrip("/")
API = f"{BASE}/api/v3"
TOKEN = required("AUTHENTIK_TOKEN")
SOURCE_PROVIDER_PK = int(required("AUTHENTIK_TEMPLATE_PROVIDER_PK"))


def call(method, path, body=None):
    req = urllib.request.Request(
        f"{API}{path}",
        method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        sys.exit(f"{method} {path} -> {e.code}: {e.read().decode()[:600]}")


def set_env(path, values):
    lines = open(path).read().splitlines() if os.path.exists(path) else []
    keys = set(values)
    lines = [l for l in lines if l.split("=", 1)[0] not in keys]
    lines += [f"{k}={v}" for k, v in values.items()]
    open(path, "w").write("\n".join(lines) + "\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--app-url", action="append", help="repeatable; the first is the launch URL")
    urls = [u.rstrip("/") for u in (ap.parse_args().app_url or ["http://localhost:3410"])]
    app_url = urls[0]

    src = call("GET", f"/providers/oauth2/{SOURCE_PROVIDER_PK}/")
    redirect_uris = []
    for u in urls:
        redirect_uris += [
            {"matching_mode": "strict", "url": f"{u}/api/auth/sso/callback/authentik", "redirect_uri_type": "authorization"},
            {"matching_mode": "strict", "url": f"{u}/", "redirect_uri_type": "logout"},
            {"matching_mode": "strict", "url": f"{u}/auth/login", "redirect_uri_type": "logout"},
        ]
    attrs = {
        "name": "aeo",
        "authorization_flow": src["authorization_flow"],
        "invalidation_flow": src["invalidation_flow"],
        "client_type": "confidential",
        "client_id": SLUG,
        "grant_types": ["authorization_code", "refresh_token"],
        "issuer_mode": "per_provider",
        "sub_mode": "hashed_user_id",
        "include_claims_in_id_token": True,
        "signing_key": src["signing_key"],
        "property_mappings": src["property_mappings"],
        "redirect_uris": redirect_uris,
    }

    found = [p for p in call("GET", f"/providers/oauth2/?page_size=100").get("results", []) if p["client_id"] == SLUG]
    if found:
        pk = found[0]["pk"]
        provider = call("PATCH", f"/providers/oauth2/{pk}/", attrs)
        print(f"updated provider pk={pk}")
    else:
        provider = call("POST", "/providers/oauth2/", {**attrs, "client_secret": secrets.token_urlsafe(48)})
        pk = provider["pk"]
        print(f"created provider pk={pk}")

    app_attrs = {"name": "aeo", "slug": SLUG, "provider": pk, "meta_launch_url": f"{app_url}/"}
    apps = [a for a in call("GET", "/core/applications/?page_size=100").get("results", []) if a["slug"] == SLUG]
    if apps:
        call("PATCH", f"/core/applications/{SLUG}/", app_attrs)
        print("updated application aeo")
    else:
        call("POST", "/core/applications/", app_attrs)
        print("created application aeo")

    provider = call("GET", f"/providers/oauth2/{pk}/")
    set_env(
        os.path.join(ROOT, ".env"),
        {
            "AUTHENTIK_ISSUER": f"{BASE}/application/o/{SLUG}/",
            "AUTHENTIK_CLIENT_ID": provider["client_id"],
            "AUTHENTIK_CLIENT_SECRET": provider["client_secret"],
        },
    )
    print("wrote AUTHENTIK_* to .env; issuer", f"{BASE}/application/o/{SLUG}/")


main()
