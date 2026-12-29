/**
 * Radar de mentira para la demostración y las pruebas: responde `get` como el servidor público de Zendesk
 * (github.com/zendesk/radar) y anota todo lo que recibe. Trae lo mínimo de WebSocket para no sumar dependencias.
 */
import { createHash } from "node:crypto";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";

type Raw = Record<string, unknown>;
export type FakeViewer = { name: string; edited?: boolean; focused?: boolean; /** No publica qué está haciendo. */ silent?: boolean; userType?: number };

export function startFakeRadar(server: Server, allowed: (req: IncomingMessage) => boolean) {
  const sockets = new Set<Duplex>();
  const state = {
    token: "radar-demo-1",
    /** Quién está en cada ticket, por número de persona. */
    viewers: new Map<number, Record<number, FakeViewer>>(),
    received: [] as Raw[],
    /** Deja de responder, como una conexión que se perdió. */
    mute: false,
  };

  function answer(m: Raw): Raw | null {
    if (m.auth !== state.token) return { op: "err", value: "auth", origin: { op: m.op, to: m.to } };
    if (m.op === "nameSync") return { op: "ack", value: m.ack };
    const [, type, ticket] = /^(presence|status):\/demo\/ticket\/(\d+)$/.exec(String(m.to)) ?? [];
    if (m.op !== "get" || !type) return null;
    const here = Object.entries(state.viewers.get(Number(ticket)) ?? {});
    const value =
      type === "presence"
        ? here.map(([id, v]) => [id, { clients: { ["c" + id]: { id: Number(id), name: v.name } }, userType: v.userType ?? 2 }])
        : here.filter(([, v]) => !v.silent).map(([id, v]) => [id, JSON.stringify({ states: { edited: v.edited ?? false, focused: v.focused ?? true } })]);
    return { op: "get", to: m.to, value: Object.fromEntries(value) };
  }

  server.on("upgrade", (req, socket: Duplex) => {
    if (!req.url?.startsWith("/engine.io/") || !allowed(req)) return void socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    const accept = createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " + accept + "\r\n\r\n");
    const send = (text: string) => {
      const body = Buffer.from(text);
      const head = body.length < 126 ? Buffer.from([0x81, body.length]) : Buffer.from([0x81, 126, body.length >> 8, body.length & 255]);
      socket.write(Buffer.concat([head, body]));
    };
    send("0" + JSON.stringify({ sid: "s" + sockets.size, upgrades: [], pingInterval: 25_000, pingTimeout: 20_000 }));
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 6) {
        const short = buffer[1] & 127;
        const at = short === 126 ? 4 : 2;
        const size = short === 126 ? buffer.readUInt16BE(2) : short;
        if (buffer.length < at + 4 + size) return;
        const mask = buffer.subarray(at, at + 4);
        const text = Buffer.from(buffer.subarray(at + 4, at + 4 + size).map((b, i) => b ^ mask[i % 4])).toString("utf8");
        const kind = buffer[0] & 15;
        buffer = buffer.subarray(at + 4 + size);
        if (kind === 8) return void socket.end();
        if (kind !== 1 || !text.startsWith("4")) continue;
        const m = JSON.parse(text.slice(1)) as Raw;
        state.received.push(m);
        const reply = state.mute ? null : answer(m);
        if (reply) send("4" + JSON.stringify(reply));
      }
    });
  });

  /** Lo que hace la página de Zendesk al abrirse: conectarse e identificarse. */
  const pageScript = () =>
    "<script>setTimeout(()=>{const s=new WebSocket('ws://'+location.host+'/engine.io/?EIO=4&transport=websocket');" +
    "s.onmessage=(e)=>{if(e.data[0]==='0')s.send('4'+JSON.stringify(" +
    JSON.stringify({ op: "nameSync", to: "control:/demo/clientName", ack: 1, auth: state.token, userId: 1, userType: 2, accountName: "demo", userData: { id: 1, name: "Persona Demo" }, options: { association: { id: "x", name: "y" } } }) +
    "))}},200)</script>";
  return { state, pageScript, close: () => sockets.forEach((s) => s.destroy()) };
}
