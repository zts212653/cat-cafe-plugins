"""Helpers cats sent off, as the gateway passes them on (`Message.subagents`, the `subagents` event). All made up."""

REPORT = ("登录过期是两件事叠在一起：\n\n1. **手机的钟快了 40 秒**，新发的钥匙被当成过期的\n2. 换钥匙失败后没有再试\n\n"
          "| 处 | 改什么 |\n|---|---|\n| `session.ts` | 放宽一分钟 |\n| `refresh.ts` | 失败后再试一次 |")

# (message id, helper key) -> what it reported, the one to read first at the front
REPORTS = {}


def helper(key, status, now, title=None, name=None, ago=60_000, took=None, reports=(), depth=0, sent_again=False, **more):
    """`reports`: the one to read first at the front; all of them are from before when it was sent out again."""
    row = {"key": '["demo","%s"]' % key, "taskId": key, "status": status, "depth": depth, "startedAt": now - ago,
           "durationMs": None if status == "running" else (took or ago), "reports": len(reports), **more}
    if title:
        row["title"] = title
    if name:
        row["name"] = name
    return row, [{"id": f"{key}-{i}", "at": now - i * 1000, "phase": phase, "content": content, **({"earlier": True} if i or sent_again else {})}
                 for i, (phase, content) in enumerate(reports)]


def view(mid, phases, title=None):
    """`phases`: [(title, shown, folded)] of `helper()` rows; registers their reports under the message."""
    out, rows = [], []
    for name, shown, folded in phases:
        for row, reports in shown + folded:
            REPORTS[(mid, row["key"])] = reports
        here = [row for row, _ in shown + folded]
        rows += here
        out.append({"finished": sum(r["status"] == "completed" for r in here), "total": len(here),
                    "shown": [row for row, _ in shown], "folded": [row for row, _ in folded], **({"title": name} if name else {})})
    counts = {s: sum(r["status"] == s for r in rows) for s in ("running", "failed", "interrupted", "completed")}
    return {"total": len(rows), **counts, "phases": out, **({"title": title} if title else {})}


def play(state, message, author, owner, cats, cid, scene, step, now):
    def say(mid, who, text, at, subagents=None):
        said = message(cid, mid, who if who is owner else author(who), text, at)
        if subagents:
            said["subagents"] = subagents
        state.add_message(said)
        return mid

    if scene == "reset":
        for held, messages in state.messages.items():
            state.messages[held] = [m for m in messages if not m["id"].startswith("msg_demo_helpers_")]
        state.__dict__.pop("subagents_live_at", None)
        state.set_status(cid, {"kind": "replied", "key": "replied", "text": "刚回", "at": now})
        return {}

    if scene == "several":
        lead, codex, agy = (f"msg_demo_helpers_{who}_{now}" for who in ("lead", "codex", "agy"))
        say(f"msg_demo_helpers_q_{now}", owner, "手机老掉登录，你们各派两个帮手查一下？", now - 240_000)
        say(lead, cats["lead"], "找到了：手机的钟快了 40 秒，新钥匙一发下来就被当成过期。我来改。", now - 90_000, view(lead, [(None, [
            helper("clock", "completed", now, "查手机和电脑的钟差多少", "Explore", 150_000, 42_000, [("final_answer", REPORT)]),
            helper("refresh", "completed", now, "翻换钥匙那段代码", "general-purpose", 149_000, 71_000, [("final_answer", "换钥匙失败后没有再试。")]),
        ], [])]))
        say(codex, cats["codex"], "我这边只复现了一半，另一个帮手没跑成。", now - 60_000, view(codex, [(None, [
            helper("reproduce_expiry", "completed", now, None, "Gauss", 140_000, 96_000,
                   [("final_answer", "真机上复现了 3 次。"), ("commentary", "第二次也复现了"), ("commentary", "先装一台干净的")]),
            helper("read_device_logs", "failed", now, None, "Euler", 139_000, 12_000, reason="示例：没有读这台手机日志的权限，配对记录里也找不到它，换一台再试"),
        ], [])]))
        say(agy, cats["agy"], "界面这边没问题，过期后会好好说一声。", now - 30_000, view(agy, [(None, [
            helper("walk_login", "completed", now, "走一遍登录页", "research", 130_000, 55_000, [("final_answer", "过期后有提示，文案也对。")]),
        ], [])]))
        return {"lead": lead, "codex": codex, "agy": agy}

    if scene == "live":
        mid, run = "msg_demo_helpers_live", "helpers_live"
        started = state.__dict__.setdefault("subagents_live_at", now)
        first = helper("clock", "running", now, "查手机和电脑的钟差多少", "Explore", now - started + 8_000,
                       action={"kind": "search", "tool": "Grep"}, toolUses=9)
        back = helper("clock", "completed", now, "查手机和电脑的钟差多少", "Explore", now - started + 8_000, 42_000, [("final_answer", REPORT)])
        second = helper("refresh", "running", now, "翻换钥匙那段代码", "general-purpose", now - started + 7_000,
                        action={"kind": "other", "tool": "demo_trace"}, toolUses=2)
        if step == "start":
            say(f"msg_demo_helpers_ask_{now}", owner, "手机老掉登录，派两个帮手查一下？", now - 9_000)
            state.set_status(cid, {"kind": "working", "text": "在等子代理", "at": now, "cat": cats["lead"],
                                   "executionId": f"exec_{run}", "invocationId": f"inv_{run}"})
            state.emit("subagents", {"conversationId": cid, "messageId": mid, "catId": cats["lead"]["id"],
                                     "subagents": view(mid, [(None, [first, second], [])])})
        elif step == "words":
            state.emit("delta", {"conversationId": cid, "streamId": f"stream_{run}", "catId": cats["lead"]["id"],
                                 "text": "第一个回来了，在等第二个。", "mode": "append"})
            state.emit("subagents", {"conversationId": cid, "messageId": mid, "catId": cats["lead"]["id"],
                                     "subagents": view(mid, [(None, [back, second], [])])})
        elif step == "done":
            done = helper("refresh", "completed", now, "翻换钥匙那段代码", "general-purpose", now - started + 7_000, 71_000,
                          [("final_answer", "换钥匙失败后没有再试。")])
            said = message(cid, mid, author(cats["lead"]), "两个都回来了：钟快了 40 秒，换钥匙失败后也没再试。", now)
            said["subagents"] = view(mid, [(None, [back, done], [])])
            state.add_message(said, replaces=f"stream_{run}")
            state.set_status(cid, {"kind": "replied", "key": "replied", "text": "刚回", "at": now})
        return {"live": mid}

    if scene == "batch":
        mid = f"msg_demo_helpers_batch_{now}"
        parts = ["配对", "登录", "换钥匙", "推送", "断线重连", "头像缓存", "听写", "桌面小组件"]
        look = [helper(f"look-{i}", "completed", now, f"看「{p}」这一块", None, 400_000, 60_000 + i * 9_000,
                       [("final_answer", f"「{p}」没发现问题。")]) for i, p in enumerate(parts)]
        judge = [helper("judge-0", "completed", now, "核一遍发现的问题", None, 200_000, 80_000, [("final_answer", "两条是真的。")]),
                 helper("judge-1", "failed", now, "试着推翻第一条", None, 200_000, 15_000, reason="示例：到了用量上限"),
                 helper("judge-2", "interrupted", now, "试着推翻第二条", None, 200_000, 30_000)]
        say(f"msg_demo_helpers_bq_{now}", owner, "把手机端从头到尾审一遍", now - 420_000)
        say(mid, cats["lead"], "审完了，两条是真的，其余没事。", now - 1_000,
            view(mid, [("分头看", [], look), ("互相核", judge[1:], judge[:1])], "审一遍手机端"))
        return {"batch": mid}

    if scene == "stopped":
        mid = f"msg_demo_helpers_stopped_{now}"
        # Sent out again after its first report, and stopped before the second.
        again = helper("refresh", "interrupted", now, "翻换钥匙那段代码", "general-purpose", 19_000, 9_000, [("final_answer", REPORT)], sent_again=True)
        say(f"msg_demo_helpers_sq_{now}", owner, "算了，先别查了", now - 5_000)
        say(mid, cats["lead"], "", now, view(mid, [(None, [helper("clock", "interrupted", now, "查手机和电脑的钟差多少", "Explore", 20_000, 14_000),
                                                          again], [])]))
        return {"stopped": mid}

    if scene == "unannounced":
        # Read while it was being written; then the run ends and its last `message` never reaches the phone.
        mid = "msg_demo_helpers_unannounced"
        def reply(status, **more):
            said = message(cid, mid, author(cats["lead"]), "", now)
            said["subagents"] = view(mid, [(None, [helper("clock", status, now, "查手机和电脑的钟差多少", "Explore", 20_000, **more)], [])])
            state.messages[cid] = [m for m in state.messages[cid] if m["id"] != mid] + [said]
        if step == "start":
            state.set_status(cid, {"kind": "working", "text": "在等子代理", "at": now, "cat": cats["lead"],
                                   "executionId": "exec_helpers_un", "invocationId": "inv_helpers_un"})
            reply("running")
        else:
            reply("interrupted", took=14_000)
            state.set_status(cid, {"kind": "replied", "key": "replied", "text": "刚回", "at": now})
        return {"unannounced": mid}
    return {}
