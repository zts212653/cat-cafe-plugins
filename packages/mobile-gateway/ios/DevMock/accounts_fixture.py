"""Made-up accounts for the phone's account page, answered as the gateway answers for the host
(`GET /v1/accounts/usage`, `…/trend`, `POST …/refresh`, `…/switch/preview|commit`).

The scenes: `pool` (four AGY accounts, all its cats on one), `split` (one AGY cat put on an account of its own),
`old` (a host without this page). `switch` says how the next switch comes out: `refuse` (nothing changes), `landed` (it goes
through, and its answer never arrives), or done.
"""

import time

HOUR = 3600 * 1000
DAY = 24 * HOUR
CATS = {
    "claude": [("opus55", "宪宪"), ("fable-5", "小狐狸")],
    "codex": [("codex63-astra", "小星星"), ("codex61-sol", "小太阳")],
    "agy": [("gemini-neon", "奶盖"), ("gemini-carbon", "碳碳"), ("gemini-helium", "海盐")],
    "kimi": [("kimi", "墨墨")],
}


def words(language, zh, en):
    return en if language == "en" else zh


def window(wid, zh, en, left, resets, points=None, expected=None, pool=None, **more):
    """One limit: `resets` ms from now; with `points`, how far off an even pace it is."""
    return {"id": wid, "names": (zh, en), "left": left, "resets": resets, "points": points, "expected": expected, "pool": pool, **more}


def gemini(week, week_resets, points, five, claude=100):
    return [
        window("g-week", "每周", "Weekly", week, week_resets, points, week - points, "Gemini"),
        window("g-5h", "5 小时", "5 hours", five, 3 * HOUR + 23 * 60_000, five - 69, 69, "Gemini"),
        window("c-week", "每周", "Weekly", claude, week_resets + 9 * HOUR, claude - 83, 83, "Claude / GPT"),
    ]


ACCOUNTS = {
    "claude": [
        {"id": "claude-main", "name": "主号", "plan": "Max 20x", "windows": [
            window("w", "每周 · 全部模型", "Weekly · All models", 41, 2 * DAY + 4 * HOUR, -9, 50),
            window("h", "5 小时", "5 hours", 72, 2 * HOUR + 10 * 60_000, 30, 42),
            window("m", "每周 · Fable", "Weekly · Fable", 0, 2 * DAY + 4 * HOUR, exhausted=True, low=True)]},
        {"id": "claude-spare", "name": "备用", "plan": "Pro", "needsSignIn": True, "windows": []},
    ],
    "codex": [
        {"id": "codex-main", "name": "工作号", "plan": "Pro", "windows": [window("w", "每周", "Weekly", 8, 4 * DAY + 6 * HOUR, -53, 61, low=True)]},
        {"id": "codex-two", "name": "第二个号", "plan": "Plus", "windows": [
            window("w", "每周", "Weekly", 97, -5 * HOUR, elapsed=True), window("h", "5 小时", "5 hours", 100, 5 * HOUR, notStarted=True)]},
    ],
    "agy": [
        {"id": "agy-main", "name": "主号", "windows": gemini(90, 5 * DAY + 10 * HOUR, 12, 100)},
        {"id": "agy-1", "name": "小号 1", "windows": gemini(0, 8 * HOUR + 59 * 60_000, 0, 40)},
        {"id": "agy-2", "name": "小号 2", "windows": gemini(50, 2 * DAY + 3 * HOUR, 19, 88)},
        {"id": "agy-3", "name": "小号 3", "windows": gemini(80, 3 * DAY + 23 * HOUR, 23, 63, 91)},
    ],
    "kimi": [{"id": "kimi", "name": "Moonlight", "plan": "Allegro", "windows": [
        window("h", "5 小时", "5 hours", 78, HOUR + 47 * 60_000, 40, 38), window("w", "每周", "Weekly", 55, 3 * DAY + 17 * HOUR, 1, 54)]}],
}


class Accounts:
    def __init__(self):
        self.play({})

    def play(self, body):
        self.scene = body.get("scene") or "pool"
        self.outcome = body.get("switch")
        self.delay_ms = int(body.get("delayMs", 0))
        self.start = int(time.time() * 1000)
        self.read_at = {}
        self.on = {cat: {"claude": "claude-main", "codex": "codex-main", "agy": "agy-3", "kimi": "kimi"}[family]
                   for family, cats in CATS.items() for cat, _ in cats}
        self.apart = {"gemini-carbon"} if self.scene == "split" else set()
        if self.scene == "split":
            self.on["gemini-carbon"] = "agy-2"
        return {}

    def answer(self, method, parts, query, body):
        """`(status, body)` of a route under `/v1/accounts/`, or nothing for one it does not have; None as the body: the line breaks."""
        if self.scene == "old":
            return 404, {"code": "not_found", "message": "Not found"}
        if method == "GET" and parts == ["usage"]:
            return 200, self.usage(query.get("language"))
        if method == "GET" and len(parts) == 2 and parts[1] == "trend":
            return 200, self.trend(parts[0], query.get("range"), query.get("language"))
        if method == "POST" and len(parts) == 3 and parts[2] == "refresh":
            time.sleep(self.delay_ms / 1000)
            self.read_at[parts[0]] = int(time.time() * 1000)
            return 200, {}
        if method == "POST" and len(parts) == 4 and parts[2] == "switch":
            return self.switch(parts[0], parts[1], parts[3], body)
        return None

    def switch(self, account, family, step, body):
        everyone = bool(body.get("includeOverrides"))
        cats = [{"catId": cat, "name": name, "previousAccountRef": self.on[cat]} for cat, name in CATS[family]]
        moving = [c for c in cats if everyone or c["catId"] not in self.apart]
        plan = {"previewToken": "demo-%s-%s-%s" % (account, everyone, sorted(self.on.items())), "targets": moving,
                "exceptions": [c for c in cats if c not in moving]}
        if step == "preview":
            return 200, plan
        time.sleep(self.delay_ms / 1000)
        if body.get("previewToken") != plan["previewToken"]:
            return 409, {"error": "Binding preview changed; please review it again"}
        outcome, self.outcome = self.outcome, None
        if outcome == "refuse":
            return 409, {"error": "made_up_reason"}
        for cat in moving:
            self.on[cat["catId"]] = account
            self.apart.discard(cat["catId"])
        return 200, None if outcome == "landed" else plan

    def usage(self, language):
        return {"v": 1, "now": int(time.time() * 1000), "families": [self.family(f, language) for f in ACCOUNTS]}

    def family(self, family, language):
        accounts = [self.account(a, family, language) for a in ACCOUNTS[family]]
        used = [a for a in accounts if a["inUse"]]
        # The host names the cats only where they are on more than one account.
        if len(used) == 1:
            used[0]["usedBy"] = []
        # The host's order: most left first, then what has no number to go by.
        spare = sorted((a for a in accounts if not a["inUse"]), key=lambda a: -self.compared(a))
        lefts = [w["left"] for a in used for w in a["windows"] if w.get("pool") != "Claude / GPT" and not w["id"] == "m"]
        return {"id": family, "left": min(lefts), "low": min(lefts) <= 20, "accounts": used + spare,
                **({"comparedPool": "Gemini"} if family == "agy" else {})}

    @staticmethod
    def compared(account):
        found = [w for w in account["windows"] if w["id"] == account.get("compared", {}).get("window")]
        return found[0]["left"] if found and not found[0]["elapsed"] else -1

    def account(self, a, family, language):
        users = [{"id": cat, "name": name} for cat, name in CATS[family] if self.on[cat] == a["id"]]
        read_at = self.read_at.get(a["id"], self.start - 4 * 60_000)
        windows = [self.window(w, language, read_at) for w in a["windows"]]
        return {"id": a["id"], "name": a["name"], **({"plan": a["plan"]} if a.get("plan") else {}), "inUse": bool(users), "usedBy": users,
                **({"face": users[0]["id"]} if users else {}), "needsSignIn": bool(a.get("needsSignIn")), "readFailed": False,
                "canRefresh": True, "canSwitch": family != "kimi" and not a.get("needsSignIn"), "windows": windows,
                **({"compared": {"window": windows[0]["id"]}} if windows else {})}

    def window(self, w, language, read_at):
        flags = {k: bool(w.get(k)) for k in ("low", "exhausted", "elapsed", "notStarted")}
        flags["exhausted"] = flags["exhausted"] or w["left"] == 0
        flags["low"] = flags["low"] or w["left"] <= 10
        paced = w["points"] is not None and not flags["exhausted"]
        return {"id": w["id"], "name": words(language, *w["names"]), **({"pool": w["pool"]} if w["pool"] else {}), "left": w["left"], **flags,
                **({} if flags["notStarted"] else {"resetsAt": self.start + w["resets"]}),
                **({"pace": {"expected": w["expected"], "points": w["points"]}} if paced else {}), "observedAt": read_at}

    def trend(self, account_id, span, language):
        a = next(a for accounts in ACCOUNTS.values() for a in accounts if a["id"] == account_id)
        now = int(time.time() * 1000)
        back = {"24h": DAY, "7d": 7 * DAY, "30d": 30 * DAY}.get(span)
        # The month is still being collected: the page says since when.
        if span == "30d":
            return {"v": 1, "now": now, "range": span, "from": now - back, "to": now, "since": now - HOUR, "drawable": False, "lines": []}
        start, end = now - (back or 3 * DAY), now if back else now + 4 * DAY
        lines = []
        for i, w in enumerate(a["windows"]):
            fell = (100 - w["left"]) / 24
            points = [[start + (now - start) * n // 24, round(100 - fell * n, 1)] for n in range(25)]
            line = {"id": w["id"], "name": words(language, *w["names"]) + (" · " + w["pool"] if w["pool"] else ""), "points": points,
                    "outlook": {"kind": "usedUp" if w["left"] == 0 else "lasts" if (w["points"] or 0) >= 0 else "runsOut"}}
            if line["outlook"]["kind"] == "runsOut":
                line["outlook"]["at"] = now + DAY + i * HOUR
            if not back and w["left"]:
                line["forecast"] = [now + DAY, 0] if line["outlook"]["kind"] == "runsOut" else [end, max(0, w["left"] - 30)]
            lines.append(line)
        return {"v": 1, "now": now, "range": span, "from": start, "to": end, "since": start, "drawable": bool(lines), "lines": lines}
