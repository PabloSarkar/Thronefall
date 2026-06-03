// Thin WebSocket client for Nightward rooms. Wraps the relay protocol from
// server.mjs and exposes typed events to the React layer.

export interface RoomMember { id: string; name: string; color: number; }

type Handlers = {
  onConnect?: () => void;
  onError?: (code: string, msg: string) => void;
  onRoom?: (info: { code: string; selfId: string; hostId: string; members: RoomMember[] }) => void;
  onPeerJoin?: (m: RoomMember) => void;
  onPeerLeave?: (id: string) => void;
  onPeerRename?: (id: string, name: string) => void;
  onHost?: (id: string) => void;
  onStart?: (seed: number) => void;
  onMsg?: (from: string, data: any) => void;
  onClose?: () => void;
};

export class NetClient {
  ws: WebSocket | null = null;
  selfId = "";
  hostId = "";
  code = "";
  members: RoomMember[] = [];
  private h: Handlers;
  private queue: any[] = [];

  constructor(handlers: Handlers) {
    this.h = handlers;
  }

  get isHost() {
    return this.selfId !== "" && this.selfId === this.hostId;
  }

  connect() {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      for (const m of this.queue) ws.send(JSON.stringify(m));
      this.queue = [];
      this.h.onConnect?.();
    };
    ws.onmessage = (ev) => this.handle(JSON.parse(ev.data));
    ws.onclose = () => this.h.onClose?.();
    ws.onerror = () => {};
  }

  private raw(obj: any) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(obj));
    else this.queue.push(obj);
  }

  create(name: string) { this.raw({ t: "create", name }); }
  join(code: string, name: string) { this.raw({ t: "join", code, name }); }
  leave() { this.raw({ t: "leave" }); }
  rename(name: string) { this.raw({ t: "rename", name }); }
  start(seed: number) { this.raw({ t: "start", seed }); }
  send(data: any) { this.raw({ t: "msg", data }); }

  close() { try { this.ws?.close(); } catch {} this.ws = null; }

  private handle(m: any) {
    switch (m.t) {
      case "created":
      case "joined":
        this.selfId = m.id; this.hostId = m.hostId; this.code = m.code; this.members = m.members;
        this.h.onRoom?.({ code: m.code, selfId: m.id, hostId: m.hostId, members: m.members });
        break;
      case "peer-join":
        this.members = [...this.members.filter((x) => x.id !== m.member.id), m.member];
        this.h.onPeerJoin?.(m.member);
        break;
      case "peer-leave":
        this.members = this.members.filter((x) => x.id !== m.id);
        this.h.onPeerLeave?.(m.id);
        break;
      case "peer-rename":
        this.members = this.members.map((x) => (x.id === m.id ? { ...x, name: m.name } : x));
        this.h.onPeerRename?.(m.id, m.name);
        break;
      case "host":
        this.hostId = m.id; this.h.onHost?.(m.id);
        break;
      case "start":
        this.h.onStart?.(m.seed);
        break;
      case "msg":
        this.h.onMsg?.(m.from, m.data);
        break;
      case "error":
        this.h.onError?.(m.code, m.msg);
        break;
    }
  }
}
