/** IA de mentira con API estilo OpenAI: responde con un guion según lo último que recibió. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

type Msg = { role: string; content?: unknown; tool_calls?: { id: string; function: { name: string } }[]; tool_call_id?: string };
export type Reply = { text?: string; calls?: { name: string; args: unknown }[]; status?: number };
export type Script = (messages: Msg[], tools: string[]) => Reply;

const textOf = (m: Msg | undefined) => (typeof m?.content === "string" ? m.content : Array.isArray(m?.content) ? m.content.map((p: { text?: string }) => p.text ?? "").join("") : "");

/** Guion de la demostración: lee el ticket y propone una respuesta. */
export const demoScript: Script = (messages, tools) => {
  const last = messages.at(-1);
  const ask = textOf(messages.findLast((m) => m.role === "user"));
  if (/herramienta confirmar/.test(ask) && tools.includes("confirmar")) return { calls: [{ name: "confirmar", args: { ok: true } }] };
  const ticket = Number(/#?(\d{5,})/.exec(ask)?.[1] ?? 0);
  if (last?.role === "tool") {
    const name = messages.findLast((m) => m.role === "assistant" && m.tool_calls?.length)?.tool_calls?.[0].function.name;
    if (/permiso|denied/i.test(textOf(last)) && name === "ver_ticket") return { text: "Entendido, no leo el ticket. ¿Me cuentas tú qué necesita el solicitante?" };
    if (name === "ver_ticket" && /^Resume el ticket/.test(ask)) return { text: "**Qué pide:** corregir un radicado de salida que aparece dos veces.\n\n**Qué se ha hecho:** se confirmó que las dos copias tienen la misma fecha y el mismo destinatario.\n\n**En qué va:** la segunda copia no tiene adjunto.\n\n**Qué falta:** revisar por qué se generó y anular la copia." };
    if (name === "ver_ticket") {
      return {
        text: "El reporte falla con **Error 504** desde esta mañana y lo necesita para las 3. Preparo una respuesta pidiendo el dato que falta.",
        calls: [
          {
            name: "proponer_respuesta",
            args: {
              ticket,
              publica: true,
              texto: "Hola, Ana.\n\nGracias por avisarnos. Ya estamos revisando el Error 504 al descargar el reporte mensual de radicados.\n\n¿Nos confirmas qué rango de fechas elegiste al generarlo? Con ese dato lo reproducimos y te contamos el avance.",
              nuevo_estado: "Espera por cliente",
              motivo: "Falta el rango de fechas para reproducir el error.",
            },
          },
        ],
      };
    }
    if (name === "proponer_respuesta") return { text: "Dejé la respuesta lista en la tarjeta. Revísala, edítala si quieres y decide si se envía." };
    return { text: "Tienes **6 tickets activos**. Empezaría por estos:\n\n1. **#90107** – radicado duplicado: urgente y con el tiempo cumplido.\n2. **#90110** – reporte mensual con error 504: sin atender y por vencer.\n3. **#90095** – diferencia en el informe: 5 días sin movimiento." };
  }
  if (ticket) return { text: "Leo la conversación del ticket.", calls: [{ name: "ver_ticket", args: { ticket } }] };
  return { text: "Reviso tu tablero.", calls: [{ name: "resumen_tablero", args: {} }] };
};

export async function startFakeAi(script: Script = demoScript, delayMs = 0) {
  const seen: { messages: Msg[]; tools: string[]; auth: string | undefined }[] = [];
  const state = { script };
  let n = 0;
  const server = createServer((req, res) => {
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "modelo-demo" }, { id: "modelo-demo-2" }] }));
    }
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { messages: Msg[]; tools?: { function: { name: string } }[]; stream?: boolean };
      const tools = (body.tools ?? []).map((t) => t.function.name);
      seen.push({ messages: body.messages, tools, auth: req.headers.authorization });
      const r = state.script(body.messages, tools);
      if (r.status) {
        res.writeHead(r.status, { "content-type": "application/json" });
        return res.end(JSON.stringify({ error: { message: "fallo simulado" } }));
      }
      const calls = (r.calls ?? []).map((c, index) => ({ index, id: "llamada-" + ++n, type: "function", function: { name: c.name, arguments: JSON.stringify(c.args) } }));
      const finish = calls.length ? "tool_calls" : "stop";
      const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
      if (!body.stream) {
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(JSON.stringify({ id: "r", object: "chat.completion", created: 1, model: "modelo-demo", choices: [{ index: 0, finish_reason: finish, message: { role: "assistant", content: r.text ?? null, ...(calls.length ? { tool_calls: calls } : {}) } }], usage }));
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const chunk = (delta: object, finish_reason: string | null = null) => res.write("data: " + JSON.stringify({ id: "r", object: "chat.completion.chunk", created: 1, model: "modelo-demo", choices: [{ index: 0, delta, finish_reason }] }) + "\n\n");
      for (const word of (r.text ?? "").match(/\S+\s*/g) ?? []) {
        chunk({ role: "assistant", content: word });
        if (delayMs) await new Promise((ok) => setTimeout(ok, delayMs));
      }
      if (calls.length) chunk({ role: "assistant", tool_calls: calls });
      chunk({}, finish);
      res.end("data: [DONE]\n\n");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/v1", seen, state, close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))) };
}
