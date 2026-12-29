# Cambios

Las versiones siguen el formato *mayor.menor.arreglo*.

## Sin publicar

- **Quién está en el ticket:** arriba a la derecha muestra quién más lo tiene abierto en Zendesk y si lo está editando. Se activa una vez con **Ver quién está**. Solo lee.
- **Cerrar el día:** en Inicio y en Bitácora. Muestra juntos los tickets que trabajaste y faltan en la bitácora, los que quedaron “en curso” y los que no tocaste, para revisarlos y guardarlos de una vez.
- **Aviso por días en gestión:** avisa cuando un ticket tuyo llega a 3 días hábiles. El número se cambia en Ajustes.
- **Tickets que rebotan:** marca los que han vuelto dos o más veces a tu grupo, con fechas y quién los movió. El Tablero los cuenta.
- **Recordarme:** pon hora y nota a un ticket y TikZen te avisa. Queda en tu equipo.
- **Casos parecidos:** al abrir un ticket, muestra qué hiciste en casos parecidos de tu bitácora. Sin IA.
- **Informe:** resumen de un sprint o unas fechas, listo para copiar o descargar.
- **Copias de la bitácora:** una al empezar cada día y otra antes de importar. Se restauran en Ajustes.
- **Días en gestión:** cada ticket, en el Tablero, en Tickets y en la Bitácora, dice cuántos días hábiles lleva en tu grupo, sin sábados, domingos ni festivos de Colombia. Si sale del grupo y vuelve, o se reabre, empieza de cero. En la Bitácora, cada registro dice cuántos llevaba ese día.
- **Imágenes del ticket:** se reconocen aunque Zendesk las entregue como archivo genérico o con la dirección de otra marca, y se abren en grande. Si una no carga, dice por qué.
- **Tema oscuro:** los bloques se distinguen del fondo, la opción elegida resalta y las notas internas vuelven a verse en naranja.
- **Tablero por día:** en Zendesk puedes elegir un día y ver qué tickets estaban en gestión, cuáles llegaron y cuáles se resolvieron.
- **Devueltos en el tablero:** al elegir un día también salen los tickets que se devolvieron, aunque ya los tenga otro grupo.
- **Registrar desde el ticket:** el registro se abre lleno. Si el ticket ya está en la bitácora ese día, se actualiza en vez de crear otro; si es de otro día, avisa y deja elegir. Las propuestas de la IA hacen lo mismo.
- **Alimentar base:** reconoce los tickets devueltos sin comentario y pone al día los registros que quedaron atrás. Al comparar con tu hoja, dice qué filas tienen datos distintos.
- **Repositorio más ordenado:** el servidor MCP pasó a `server/mcp/` y los datos ficticios a `scripts/demo/`. Hay configuración de MCP para VS Code, revisión de claves antes de cada commit, pruebas automáticas en GitHub y un aviso claro si falta actualizar Node.js.
- **Mensajes de chat:** los tickets que llegan por mensajería ya muestran la conversación pública, no solo la nota interna. Zendesk los guarda aparte de los comentarios. La IA también los lee al resumir o proponer. El ticket se abre siempre en "Ver todo".
- **Nombre y logo nuevos:** DOCUM ahora se llama **TikZen**, con logo para modo claro y oscuro. Tus datos, conexiones y preferencias siguen igual.
- **Seguir tickets:** botón **Seguir** en cada ticket y vista **Siguiendo**. La marca queda en tu equipo y no cambia nada en Zendesk.
- **Resumir ticket:** botón que le pide a la IA un resumen, con el mismo permiso de lectura de siempre.
- **Conversación completa:** "Ver todo" incluye las imágenes pegadas, los cambios de estado, grupo, responsable, prioridad y asunto, y los tickets con más de 500 comentarios. Los adjuntos se pueden abrir.
- **Ticket más compacto:** botones más bajos, etiquetas recogidas y sin el botón "Asignar o devolver", que repetía los campos de abajo.

## 1.0.0 (2026-12-23)

Primera versión.

- **Tickets:** asignados a mí y de mis grupos, notas públicas e internas, envío con los estados de la cuenta, y asignar o devolver a otro grupo o agente.
- **Aprobaciones:** todo cambio en Zendesk se revisa y se aprueba antes de enviarse.
- **Asistente:** varios proveedores de IA, con permiso para leer y sin poder aprobar.
- **Bitácora:** importar desde Excel, CSV o una hoja de Google, filtrar, exportar y completar con **Alimentar base**.
- **Tablero:** indicadores de Zendesk y de la bitácora.
- **Google Drive:** buscar archivos y guardar la bitácora.
- **MCP:** uso desde Claude Code, Cursor y otros clientes.
- **Demostración:** datos ficticios con `npm run demo`.
