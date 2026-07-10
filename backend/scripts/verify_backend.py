"""End-to-end verification of the backend.

Covers REST authorization, group admin enforcement, DM get-or-create idempotency,
client_id de-duplication, and the full WebSocket lifecycle: ack, delivery, read
receipts, typing, presence on connect and disconnect, error frames that do not kill
the socket, and the offline delivery backlog.

Prerequisites: a freshly seeded backend on :8000.
    .venv/bin/python -m app.seed
    .venv/bin/uvicorn app.main:app --port 8000
    .venv/bin/python scripts/verify_backend.py
"""

import os

import asyncio
import json
import urllib.error
import urllib.request
import uuid

import websockets

BASE = os.environ.get("E2E_API_URL", "http://localhost:8000")
WS = os.environ.get("E2E_WS_URL", "ws://localhost:8000/ws")

PASS, FAIL = [], []


def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(f"  {'PASS' if cond else 'FAIL'}  {name}" + (f"  — {detail}" if detail and not cond else ""))


def req(method, path, token=None, body=None):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, method=method)
    r.add_header("content-type", "application/json")
    if token:
        r.add_header("authorization", f"Bearer {token}")
    try:
        with urllib.request.urlopen(r) as resp:
            raw = resp.read()
            return resp.status, (json.loads(raw) if raw else None)
    except urllib.error.HTTPError as e:
        raw = e.read()
        return e.code, (json.loads(raw) if raw else None)


def login(phone):
    st, d = req("POST", "/api/auth/login", body={"phone": phone, "otp": "123456"})
    assert st == 200, (st, d)
    return d["access_token"], d["user"]["id"]


async def main():
    alice, alice_id = login("+14155550101")
    bob, bob_id = login("+14155550102")
    carol, _ = login("+14155550103")
    emma, emma_id = login("+14155550105")
    grace, grace_id = login("+14155550107")

    print("\n── REST: authorization")
    st, _ = req("GET", "/api/conversations/2", token=bob)
    check("non-participant gets 404 on foreign conversation", st == 404, f"got {st}")
    st, _ = req("GET", "/api/conversations/2", token=alice)
    check("participant reads own conversation", st == 200, f"got {st}")
    st, _ = req("GET", "/api/conversations/2/messages", token=bob)
    check("non-participant cannot page foreign history", st == 404, f"got {st}")

    print("\n── REST: direct get-or-create is idempotent")
    st1, c1 = req("POST", "/api/conversations/direct", token=alice, body={"user_id": emma_id})
    st2, c2 = req("POST", "/api/conversations/direct", token=alice, body={"user_id": emma_id})
    check("two creates return same conversation", st1 == 200 and st2 == 200 and c1["id"] == c2["id"],
          f"{st1}/{st2} {c1 and c1.get('id')} vs {c2 and c2.get('id')}")
    st3, c3 = req("POST", "/api/conversations/direct", token=emma, body={"user_id": alice_id})
    check("reverse direction resolves to same conversation", c3["id"] == c1["id"], f"{c3['id']} vs {c1['id']}")
    st, d = req("POST", "/api/conversations/direct", token=alice, body={"user_id": alice_id})
    check("cannot DM yourself", st == 409 and d["detail"]["code"] == "SELF_CHAT", str(d))
    check("direct conversation is titled by counterpart", c1["name"] == "Emma Wilson", c1["name"])

    print("\n── REST: group admin enforcement (conversation 5 = Design Team, alice is admin)")
    st, d = req("POST", "/api/conversations/5/members", token=bob, body={"user_ids": [grace_id]})
    check("non-admin cannot add members", st == 403 and d["detail"]["code"] == "NOT_ADMIN", str(d))
    st, d = req("DELETE", "/api/conversations/5/members/2", token=bob)
    check("non-admin cannot remove members", st == 403, f"got {st}")
    st, members = req("POST", "/api/conversations/5/members", token=alice, body={"user_ids": [grace_id]})
    check("admin adds member", st == 200 and any(m["user"]["id"] == grace_id for m in members), str(st))
    st, d = req("POST", "/api/conversations/5/members", token=alice, body={"user_ids": [grace_id]})
    check("re-adding existing member is a conflict", st == 409 and d["detail"]["code"] == "ALREADY_MEMBER", str(d))

    st, msgs = req("GET", "/api/conversations/5/messages?limit=3", token=alice)
    sys_msgs = [m for m in msgs["items"] if m["type"] == "system"]
    check("add produced a system message", any("added Grace" in m["content"] for m in sys_msgs),
          str([m["content"] for m in msgs["items"]]))

    st, _ = req("DELETE", "/api/conversations/5/members/1", token=alice)
    check("admin cannot remove self via remove endpoint", st == 409, f"got {st}")

    st, _ = req("POST", "/api/conversations/5/leave", token=grace)
    check("member can leave", st == 204, f"got {st}")
    st, _ = req("GET", "/api/conversations/5", token=grace)
    check("after leaving, conversation is invisible", st == 404, f"got {st}")

    print("\n── REST: message send idempotency + edit/delete/reactions")
    cid = str(uuid.uuid4())
    st, m1 = req("POST", "/api/conversations/1/messages", token=alice,
                 body={"content": "idempotency probe", "client_id": cid})
    st2, m2 = req("POST", "/api/conversations/1/messages", token=alice,
                  body={"content": "idempotency probe", "client_id": cid})
    check("same client_id does not duplicate", m1["id"] == m2["id"], f"{m1['id']} vs {m2['id']}")

    st, e = req("PATCH", f"/api/messages/{m1['id']}", token=alice, body={"content": "edited"})
    check("sender can edit", st == 200 and e["is_edited"] and e["content"] == "edited", str(st))
    st, _ = req("PATCH", f"/api/messages/{m1['id']}", token=bob, body={"content": "hijack"})
    check("non-sender cannot edit", st == 403, f"got {st}")

    st, r = req("POST", f"/api/messages/{m1['id']}/reactions", token=bob, body={"emoji": "🔥"})
    check("reaction added", st == 200 and r["reactions"][0]["count"] == 1, str(r.get("reactions")))
    st, r = req("POST", f"/api/messages/{m1['id']}/reactions", token=bob, body={"emoji": "🔥"})
    check("reaction toggles off", st == 200 and not r["reactions"], str(r.get("reactions")))
    st, _ = req("POST", f"/api/messages/{m1['id']}/reactions", token=carol, body={"emoji": "🔥"})
    check("outsider cannot react to foreign message", st == 404, f"got {st}")

    st, d = req("DELETE", f"/api/messages/{m1['id']}", token=alice)
    check("sender can delete (tombstone)", st == 200 and d["is_deleted"] and d["content"] == "", str(st))

    print("\n── REST: reply integrity")
    st, d = req("POST", "/api/conversations/1/messages", token=alice,
                body={"content": "reply to foreign", "reply_to_id": 20})
    check("cannot reply across conversations", st == 404 and d["detail"]["code"] == "REPLY_NOT_FOUND", str(d))

    print("\n── WebSocket: auth")
    try:
        async with websockets.connect(f"{WS}?token=garbage"):
            check("bad token rejected", False, "connection accepted")
    except Exception:
        check("bad token rejected", True)

    print("\n── WebSocket: send → deliver → read lifecycle")

    class Collector:
        """Frames arrive interleaved (presence, delivery backlog, fan-out), so we
        never assert on frame *position* — only on whether a matching frame shows up."""

        def __init__(self, ws):
            self.ws, self.frames = ws, []
            self._task = asyncio.create_task(self._pump())

        async def _pump(self):
            try:
                async for raw in self.ws:
                    self.frames.append(json.loads(raw))
            except Exception:
                pass

        async def wait(self, pred, timeout=3.0):
            deadline = asyncio.get_event_loop().time() + timeout
            while asyncio.get_event_loop().time() < deadline:
                for f in self.frames:
                    if pred(f):
                        return f
                await asyncio.sleep(0.05)
            return None

        async def absent(self, pred, settle=0.6):
            await asyncio.sleep(settle)
            return not any(pred(f) for f in self.frames)

        def clear(self):
            self.frames.clear()

        async def close(self):
            self._task.cancel()

    def of(t):
        return lambda f: f["type"] == t

    async with websockets.connect(f"{WS}?token={alice}") as a_ws, \
               websockets.connect(f"{WS}?token={bob}") as b_ws:
        a, b = Collector(a_ws), Collector(b_ws)

        # Presence only fires on the *first* socket for a user. Bob may already be
        # online from a stray browser tab, so test presence with Emma, who shares the
        # direct conversation created above and has connected nowhere else.
        async with websockets.connect(f"{WS}?token={emma}"):
            pres = await a.wait(lambda f: f["type"] == "presence:update"
                                and f["payload"]["user_id"] == emma_id and f["payload"]["is_online"])
            check("presence:update on connect", pres is not None)

        offline = await a.wait(lambda f: f["type"] == "presence:update"
                               and f["payload"]["user_id"] == emma_id and not f["payload"]["is_online"])
        check("presence:update on disconnect", offline is not None)

        client_id = str(uuid.uuid4())
        await a_ws.send(json.dumps({"type": "message:send", "payload": {
            "conversation_id": 1, "content": "ws hello", "client_id": client_id}}))

        ack = await a.wait(lambda f: f["type"] == "message:ack" and f["payload"]["client_id"] == client_id)
        check("sender receives message:ack with client_id echo", ack is not None)
        new_id = ack["payload"]["message_id"] if ack else -1

        new_b = await b.wait(lambda f: f["type"] == "message:new" and f["payload"]["id"] == new_id)
        check("recipient receives message:new", new_b is not None)
        check("recipient's copy carries no status", new_b and new_b["payload"]["status"] is None,
              str(new_b and new_b["payload"]["status"]))

        new_a = await a.wait(lambda f: f["type"] == "message:new" and f["payload"]["id"] == new_id)
        check("sender's other tabs receive message:new too", new_a is not None)

        deliv = await a.wait(lambda f: f["type"] == "message:status"
                             and f["payload"]["message_id"] == new_id
                             and f["payload"]["status"] == "delivered")
        check("sender told 'delivered' once recipient's socket got it", deliv is not None)

        await b_ws.send(json.dumps({"type": "message:read", "payload": {
            "conversation_id": 1, "last_read_message_id": new_id}}))
        read = await a.wait(lambda f: f["type"] == "message:status"
                            and f["payload"]["message_id"] == new_id
                            and f["payload"]["status"] == "read")
        check("sender told 'read' when recipient opens conversation", read is not None)

        b.clear(); a.clear()
        await a_ws.send(json.dumps({"type": "typing:start", "payload": {"conversation_id": 1}}))
        typing = await b.wait(lambda f: f["type"] == "typing:start" and f["payload"]["user_id"] == alice_id)
        check("typing:start reaches the other participant", typing is not None)
        check("typing is not echoed to the typist", await a.absent(of("typing:start")))

        # Conversation 4 is Bob↔David — Alice is genuinely not a participant.
        a.clear()
        await a_ws.send(json.dumps({"type": "message:send", "payload": {
            "conversation_id": 4, "content": "not my conversation"}}))
        err = await a.wait(of("error"))
        check("send to foreign conversation returns error frame", err is not None, str(err))
        check("foreign send is not persisted", req("GET", "/api/conversations/4/messages", token=bob)[1]["items"][0]
              ["content"] != "not my conversation")

        await a_ws.send(json.dumps({"type": "ping", "payload": {}}))
        check("socket survives an error frame (ping/pong)", await a.wait(of("pong")) is not None)

        await a.close(); await b.close()

    print("\n── WebSocket: offline delivery backlog")
    # Carol has never connected in this run, so conversation 2 is a clean offline test.
    # (Bob is unreliable here: any stray browser tab logged in as Bob keeps him online.)
    st, off = req("POST", "/api/conversations/2/messages", token=alice, body={"content": "while offline"})
    check("offline message starts as 'sent'", off["status"] == "sent", str(off["status"]))

    async with websockets.connect(f"{WS}?token={alice}") as a_ws:
        await asyncio.sleep(0.2)
        async with websockets.connect(f"{WS}?token={carol}"):
            got = {}
            deadline = asyncio.get_event_loop().time() + 3
            while asyncio.get_event_loop().time() < deadline:
                try:
                    f = json.loads(await asyncio.wait_for(a_ws.recv(), timeout=1.0))
                except TimeoutError:
                    break
                got.setdefault(f["type"], []).append(f["payload"])
                if any(p.get("message_id") == off["id"] and p["status"] == "delivered"
                       for p in got.get("message:status", [])):
                    break
            check("backlog flips to 'delivered' when recipient reconnects",
                  any(p.get("message_id") == off["id"] and p["status"] == "delivered"
                      for p in got.get("message:status", [])), str(got.get("message:status")))

    print(f"\n{'='*60}\n  {len(PASS)} passed, {len(FAIL)} failed")
    if FAIL:
        for f in FAIL:
            print(f"   ✗ {f}")
        raise SystemExit(1)


asyncio.run(main())
