# Guía para trabajar en TikZen

Aplicación local: servidor Fastify en TypeScript (Node lo ejecuta sin compilar), interfaz React con Vite y datos en SQLite (`node:sqlite`).

- `shared/types.ts`: contratos entre servidor e interfaz.
- `server/app.ts`: rutas y seguridad local. `server/proposals.ts`: única puerta de escritura hacia Zendesk.
- `server/zendesk/`: sesión, ventana de inicio y cliente. `server/ai/`: proveedores, herramientas y conversación.
- `server/import.ts`: importa la bitácora (Excel, CSV u hoja por enlace), siempre con revisión previa. `server/google/sheet-window.ts`: hoja privada con la ventana del navegador. `shared/logstats.ts`: filtros y totales de la bitácora.
- `server/feed.ts`: “Alimentar base”, y “Cerrar el día”, borradores de bitácora a partir de Zendesk (solo lectura). La comparación con la hoja y las filas para pegar están en `server/import.ts`; TikZen no escribe en esa hoja.
- `server/reminders.ts`: recordatorios. `server/overdue.ts`: aviso por días en gestión. `server/backup.ts`: copias diarias de la bitácora en `.docum/respaldos`. Lo que reemplace la bitácora llama antes a `backup.before()`.
- `shared/similar.ts`: casos parecidos, sin IA. `shared/report.ts`: informe para copiar.
- `server/following.ts`: tickets marcados con “Seguir”. Lista local; no usa los seguidores de Zendesk.
- `server/viewers.ts`: quién más tiene abierto un ticket. `server/zendesk/radar.ts` lee el canal de presencia de Zendesk (protocolo público en github.com/zendesk/radar) y solo envía `get`, nunca `set`: TikZen no anuncia a la persona. `server/zendesk/radar-window.ts` averigua la dirección mirando la conexión de la propia página. No está en la API oficial: si falla, no debe afectar nada más.
- `server/managed.ts`: cuándo entró y salió cada ticket del grupo y cómo terminó (resuelto, devuelto), leído del historial. Guarda copia de los devueltos hace poco, que la sincronización ya no sigue. `shared/workdays.ts`: festivos de Colombia y días en gestión.
- `server/google/drive.ts`: OAuth y archivos de Drive. `shared/metrics.ts`: cálculos del tablero.
- `server/mcp/server.ts`: servidor MCP por stdio. `web/src/`: interfaz. `scripts/demo/`: Zendesk, Google e IA ficticios. `scripts/scan.ts`: busca claves antes de cada commit.

## Reglas que no se rompen

1. Todo cambio en Zendesk pasa por una propuesta y por la aprobación de la persona en la interfaz. Ni la IA ni MCP tienen una herramienta para aprobar.
2. Un envío de resultado incierto nunca se repite solo: se verifica leyendo.
3. Las claves y la sesión no se escriben en claro, ni en registros, ni se devuelven a la interfaz.
4. El servidor escucha solo en `127.0.0.1` y no cierra procesos ajenos.
5. En Drive solo se escribe cuando la persona lo pide en la interfaz; la IA y MCP solo leen.
6. Las pruebas usan los servicios ficticios, nunca los reales.

## Al cambiar algo

- El nombre visible es TikZen. Los nombres internos con `docum` (carpeta `.docum`, `docum.db`, llavero, cookie y preferencias del navegador) no se cambian: de ellos dependen los datos guardados. "DOCUM DATA" es un área de la bitácora, no la aplicación.
- El código corre con borrado de tipos: sin `enum`, sin propiedades en el constructor e importaciones con extensión `.ts`.
- Un ticket de mensajería no trae sus mensajes en `comments`: están en `conversation_log` y, si esa vía falla, en `ChatStartedEvent` de `audits`. `detail` junta todo; `comments` solo se usa para verificar envíos.
- Un ticket tiene un solo registro de bitácora por día: si ya existe, se actualiza. Solo una hoja importada puede traer más.
- Los estados de los tickets son los de cada cuenta de Zendesk: se leen, no se escriben a mano.
- La política de contenido prohíbe scripts y estilos en línea en el HTML.
- Textos en español, cortos y sin jerga.
- Si cambia lo que ve la persona, actualiza `docs/` y `CHANGELOG.md`. Las capturas salen de `npm run demo`.
- Al repositorio no van datos reales, claves, exportaciones ni los `.bat` personales.
- Termina con `npm run check`.
