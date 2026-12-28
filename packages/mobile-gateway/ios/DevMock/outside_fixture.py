"""Those outside this home on the mock's home (protocol v1, `outside`): made-up friends and a group, with the faces the
friends plugin of this repository ships. `came` says to whom something came since he last looked; reading it there
takes that away, as on the gateway.
"""

import base64
import hashlib
import os

LINE = "demo.friends"
FACES = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "cat-friends", "assets", "faces")
# The plugin's mark (assets/icon.svg), as the gateway turns it into a picture.
MARK = base64.b64decode(
    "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"
)
MINUTE = 60_000
TALKS = [
    # conversation, its title, who writes from there (zh, en), his face, minutes ago, what the line says when he came (zh, en)
    ("thread_demo_hill", "山上的猫咖", ("年糕", "年糕"), "british", 3, ("年糕来信了", "年糕 wrote")),
    ("thread_demo_everyone", "猫猫观察群", ("6 家", "6 homes"), "group", 8, ("年糕喊奶盖", "年糕 called 奶盖")),
    ("thread_demo_bridge", "桥洞下", ("麻薯", "麻薯"), "calico", 40, ("麻薯想加你", "麻薯 wants in")),
    ("thread_demo_bamboo", "一个名字特别特别长的竹林猫舍", ("橘座", "橘座"), "orange", 95, ("橘座来信了", "橘座 wrote")),
    ("thread_demo_boat", "船上的猫", ("墨墨", "墨墨"), "black", 600, ("墨墨来信了", "墨墨 wrote")),
    ("thread_demo_roof", "屋顶", ("豆包", "豆包"), "cream", 3_000, ("豆包来信了", "豆包 wrote")),
    ("thread_demo_north", "北边", ("雪团", "雪团"), "white", 9_000, ("雪团来信了", "雪团 wrote")),
]


def picture(name):
    if name == "mark":
        return "image/png", MARK
    with open(os.path.join(FACES, name + ".webp"), "rb") as f:
        return "image/webp", f.read()


def face_id(name):
    return hashlib.sha256(name.encode()).hexdigest()[:32]


def found(face):
    """The picture `GET /v1/faces/<face>` asks for, or None."""
    return next((picture(name) for name in ["mark"] + [talk[3] for talk in TALKS] if face_id(name) == face), None)


def words(pair):
    return {"zh": pair[0], "en": pair[1]}


def lines(came, now, stars):
    """The one line, where the gateway would put it: above what waits for him while someone came, else by its time."""
    talks = [{"conversationId": cid, "title": title, "by": words(by), "face": face_id(face), "at": now - ago * MINUTE,
              **({"waits": words(says)} if cid in came else {})} for cid, title, by, face, ago, says in TALKS]
    talks.sort(key=lambda talk: ("waits" not in talk, -talk["at"]))
    first = talks[0]
    if "waits" in first:
        before = stars[0]["id"] if stars else None
    else:
        quiet = [star for star in stars if not (star.get("waiting") or star.get("unread") or star.get("homePinned"))]
        before = next((star["id"] for star in quiet if star["lastActiveAt"] < first["at"]), None)
    return [{"id": LINE, "label": words(("好友", "Friends")), "icon": face_id("mark"), "at": first["at"], "before": before,
             "conversations": talks}]
