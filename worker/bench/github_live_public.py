"""Live check of the GitHub connector's parsing against the REAL GitHub REST API, no account needed.

Uses public repositories through an UNAUTHENTICATED client (60 requests/hour per IP), so it proves response
parsing (repository list, languages, README skills, manifests, CI flags) and rate-limit handling on live data.
It does NOT prove OAuth (initiation, consent, token exchange, /user/repos with a user token, revocation): that
needs a real GitHub account approving the OAuth app. Nothing is written to any database.

  python -m bench.github_live_public [owner=pallets] [repos=3]
"""

from __future__ import annotations

import json
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from connectors import github  # noqa: E402


class PublicClient(github.GithubClient):
    """GithubClient without the Authorization header; same error handling (rate limits included)."""

    def __init__(self) -> None:
        super().__init__(token="")
        self.last_headers: Dict[str, str] = {}

    def get(self, path: str) -> Tuple[Any, Dict[str, str]]:
        req = urllib.request.Request(
            path if path.startswith("http") else github.API + path,
            headers={"Accept": "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "ai-tathastu-worker"},
        )
        try:
            with urllib.request.urlopen(req, timeout=20) as res:
                self.last_headers = dict(res.headers)
                return json.loads(res.read()), dict(res.headers)
        except urllib.error.HTTPError as exc:
            if exc.code == 429 or (exc.code == 403 and exc.headers.get("x-ratelimit-remaining") == "0"):
                raise RuntimeError("GitHub rate limit reached; will retry") from exc
            raise


def main() -> None:
    owner = sys.argv[1] if len(sys.argv) > 1 else "pallets"
    n = int(sys.argv[2]) if len(sys.argv) > 2 else 3
    client = PublicClient()
    repos, _ = client.get(f"/users/{owner}/repos?sort=pushed&per_page={n}&type=owner")
    repos = [r for r in repos if not r.get("fork")][:n]
    languages = {r["full_name"]: client.get(f"/repos/{r['full_name']}/languages")[0] for r in repos}
    signals = github.collect_signals(client, repos, {}, owner)
    print(json.dumps({
        "owner": owner,
        "repos": [r["full_name"] for r in repos],
        "private_in_list": [r["full_name"] for r in repos if r.get("private")],
        "languages": {k: sorted(v, key=v.get, reverse=True)[:4] for k, v in languages.items()},
        "signals": {k: {kk: (vv if not isinstance(vv, list) else vv[:8]) for kk, vv in v.items() if kk != "pushedAt"} for k, v in signals.items()},
        "rate_limit_remaining": client.last_headers.get("x-ratelimit-remaining") or client.last_headers.get("X-RateLimit-Remaining"),
    }, indent=1, default=str))


if __name__ == "__main__":
    main()
