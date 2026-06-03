// Custom Next.js server + WebSocket room relay for Nightward multiplayer.
// One HTTP server serves the Next app AND a `ws` endpoint at /ws.
// Rooms are host-authoritative: the host peer runs the sim and broadcasts state;
// clients send input intents. The server is a thin relay + room registry.

import { createServer } from "node:http";
import { parse } from "node:url";
import next from "next";
import { WebSocketServer } from "ws";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

// ---- Room registry -------------------------------------------------------
/** @typedef {{ id:string, name:string, ws:import('ws').WebSocket, color:number }} Member */
/** @type {Map<string, { code:string, hostId:string, members:Map<string,Member>, createdAt:number, started:boolean }>} */
const rooms = new Map();

const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no ambiguous chars
function makeCode() {
  let code;
  do {
    code = Array.from({ length: 4 }, () => CODE_CHARS[(Math.random() * CODE_CHARS.length) | 0]).join("");
  } while (rooms.has(code));
  return code;
}
let idCounter = 1;
function makeId() {
  return "p" + (idCounter++).toString(36) + Date.now().toString(36).slice(-3);
}

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}
function roomMembersPayload(room) {
  return [...room.members.values()].map((m) => ({ id: m.id, name: m.name, color: m.color }));
}
function broadcast(room, obj, exceptId) {
  for (const m of room.members.values()) {
    if (m.id !== exceptId) send(m.ws, obj);
  }
}

function leaveRoom(ws) {
  const room = ws._room && rooms.get(ws._room);
  if (!room) return;
  const id = ws._id;
  room.members.delete(id);
  ws._room = null;
  if (room.members.size === 0) {
    rooms.delete(room.code);
    return;
  }
  // Reassign host if the host left.
  if (room.hostId === id) {
    const next = room.members.values().next().value;
    room.hostId = next.id;
    broadcast(room, { t: "host", id: room.hostId });
  }
  broadcast(room, { t: "peer-leave", id });
}

async function main() {
  await app.prepare();

  const server = createServer((req, res) => {
    try {
      handle(req, res, parse(req.url, true));
    } catch (err) {
      console.error("request error", err);
      res.statusCode = 500;
      res.end("internal error");
    }
  });

  const wss = new WebSocketServer({ server, path: "/ws" });

  wss.on("connection", (ws) => {
    ws._id = makeId();
    ws._room = null;
    ws.isAlive = true;
    ws.on("pong", () => (ws.isAlive = true));

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      switch (msg.t) {
        case "create": {
          leaveRoom(ws);
          const code = makeCode();
          const room = { code, hostId: ws._id, members: new Map(), createdAt: Date.now(), started: false };
          const member = { id: ws._id, name: (msg.name || "Host").slice(0, 16), ws, color: 0 };
          room.members.set(ws._id, member);
          rooms.set(code, room);
          ws._room = code;
          send(ws, { t: "created", code, id: ws._id, hostId: ws._id, members: roomMembersPayload(room) });
          break;
        }
        case "join": {
          const code = (msg.code || "").toUpperCase().trim();
          const room = rooms.get(code);
          if (!room) return send(ws, { t: "error", code: "no-room", msg: "Room not found." });
          if (room.members.size >= 4) return send(ws, { t: "error", code: "full", msg: "Room is full (4 max)." });
          if (room.started) return send(ws, { t: "error", code: "started", msg: "That game already started." });
          leaveRoom(ws);
          const color = room.members.size;
          const member = { id: ws._id, name: (msg.name || "Player").slice(0, 16), ws, color };
          room.members.set(ws._id, member);
          ws._room = code;
          send(ws, { t: "joined", code, id: ws._id, hostId: room.hostId, members: roomMembersPayload(room) });
          broadcast(room, { t: "peer-join", member: { id: member.id, name: member.name, color } }, ws._id);
          break;
        }
        case "leave": {
          leaveRoom(ws);
          break;
        }
        case "start": {
          const room = ws._room && rooms.get(ws._room);
          if (room && room.hostId === ws._id) {
            room.started = true;
            broadcast(room, { t: "start", seed: msg.seed }, null);
          }
          break;
        }
        case "msg": {
          // Relay gameplay payloads to everyone else in the room.
          const room = ws._room && rooms.get(ws._room);
          if (!room) return;
          broadcast(room, { t: "msg", from: ws._id, data: msg.data }, ws._id);
          break;
        }
        case "rename": {
          const room = ws._room && rooms.get(ws._room);
          if (!room) return;
          const m = room.members.get(ws._id);
          if (m) {
            m.name = (msg.name || m.name).slice(0, 16);
            broadcast(room, { t: "peer-rename", id: ws._id, name: m.name }, null);
          }
          break;
        }
      }
    });

    ws.on("close", () => leaveRoom(ws));
    ws.on("error", () => leaveRoom(ws));
  });

  // Heartbeat: drop dead sockets.
  const interval = setInterval(() => {
    wss.clients.forEach((ws) => {
      if (ws.isAlive === false) return ws.terminate();
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {}
    });
  }, 30000);
  wss.on("close", () => clearInterval(interval));

  server.listen(port, hostname, () => {
    console.log(`\n  ⚔  Nightward ready on http://${hostname}:${port}\n`);
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
