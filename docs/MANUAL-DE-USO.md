# Manual de uso

## Contenido

1. [Tickets](#tickets)
2. [Aprobaciones](#aprobaciones)
3. [Asistente](#asistente)
4. [Bitácora](#bitácora)
5. [Alimentar base](#alimentar-base)
6. [Cerrar el día](#cerrar-el-día)
7. [Tablero](#tablero)
8. [Google Drive](#google-drive)
9. [Usarlo desde otro asistente (MCP)](#usarlo-desde-otro-asistente-mcp)

## Tickets

Hay tres vistas: **Asignados a mí**, **De mis grupos** y **Siguiendo**. Puedes verlas en columnas o en lista y filtrarlas. Con Enter, el buscador consulta todo Zendesk.

Al abrir un ticket:

- **Conversación:** **Ver todo** trae los comentarios públicos e internos, los mensajes de chat (web, WhatsApp y demás mensajería), las imágenes y los cambios de estado, grupo, responsable, prioridad y asunto, en orden. **Públicas** e **Internas** muestran solo esos comentarios. Las imágenes se ven ahí mismo y, al pulsarlas, en grande. Si una no se puede traer, dice el motivo y permite reintentar. Los demás archivos se abren en Zendesk.
- **Tickets de chat:** los mensajes llevan la marca **Chat** y cuentan como públicos. Lo que respondas desde TikZen queda como comentario y podría no llegar al chat; para contestar ahí, usa Zendesk. Si Zendesk no deja leer el chat, un aviso lo dice.
- **Pedir respuesta a la IA / Resumir ticket:** abren el asistente con el pedido listo. La IA pide permiso antes de leer el ticket.
- **Responder:** elige **Respuesta pública** o **Nota interna** antes de escribir.
- **Enviar como / Otro estado:** los estados son los de tu cuenta y los que permite el formulario del ticket.
- **Asignar a grupo / Agente:** para asignar o devolver, elige el grupo y, si quieres, el agente. Sin agente, el ticket queda para que lo tome el grupo.
- **Registrar en bitácora:** abre el registro ya lleno con lo que dicen Zendesk y tu bitácora. En uno resuelto o devuelto pone ese día, el estado y tu nota. Si el ticket ya tiene registro de ese día, actualiza ese y te dice qué cambia. Si es de otro día, prepara el nuevo con los mismos datos y te deja actualizar el anterior.
- **Seguir:** lo deja en la vista **Siguiendo**, sea de quien sea y aunque cambie de grupo o se resuelva, hasta que pulses **Dejar de seguir**. Es una marca de tu equipo: no cambia el ticket ni avisa a nadie en Zendesk.
- **Quién está en el ticket** (arriba a la derecha): muestra quién más lo tiene abierto en Zendesk y si lo edita (borde azul), lo mira o lo dejó en otra pestaña. La primera vez pulsa **Ver quién está**: se abre la ventana de Zendesk, entras si te lo pide y se cierra sola. Se actualiza cada 5 segundos.
  - TikZen solo lee: tus compañeros **no te ven a ti** en el ticket mientras lo tienes abierto aquí.
  - **Nadie, sin confirmar:** todavía no ha visto a nadie en ningún ticket. Para comprobarlo, abre ese ticket en Zendesk: debe cambiar a **Nadie más**.
  - **No se sabe quién está:** el canal no respondió. Pasa el cursor para ver por qué, o púlsalo para activarlo de nuevo. Es un canal interno de Zendesk y puede cambiar sin aviso; el resto del ticket sigue igual.
- **Recordarme** (el reloj): elige cuándo y, si quieres, una nota. TikZen te avisa a esa hora o, si estaba cerrado, al abrirlo. Hay un recordatorio por ticket. Los pendientes salen en **Inicio** hasta que marcas que ya los atendiste. No cambia nada en Zendesk.
- **Volvió 2 veces:** sale en los que han regresado dos o más veces a tu grupo, tras devolverlos o resolverlos. Al pulsarlo ves las fechas y quién lo movió.
- **Casos parecidos:** sale cuando en tu bitácora hay casos de otro ticket con palabras parecidas en el asunto. Al pulsarlo ves qué hiciste. Se compara en tu equipo, sin IA.

**Días en gestión:** cada ticket muestra cuántos días hábiles lleva en tu grupo. Sale en Tickets, en la Bitácora y en las dos fuentes del Tablero.

- Cuenta de lunes a viernes, sin los festivos de Colombia. El día de llegada es el día 1.
- Si se devuelve a otro grupo, deja de mostrarse. Si vuelve, o si se reabre después de resuelto, empieza de cero.
- En un ticket resuelto queda el total hasta ese día.
- Pasarlo a otra persona del mismo grupo no reinicia la cuenta.
- En la bitácora, cada registro muestra los días que llevaba el ticket **ese día**: 1 si llegó ese día, 2 al día hábil siguiente, y así. En uno devuelto o resuelto, los que alcanzó. Sale de Zendesk: no se guarda en la bitácora ni va en lo que exportas o pegas en tu hoja.
- Al llegar a 3 días hábiles, los días cambian de color y recibes un aviso, si el ticket está asignado a ti. En **Ajustes → Avisos** cambias ese número; con 0 no avisa.
- La primera vez, los días van apareciendo a medida que TikZen lee el historial. Si no puede leerlo, no los muestra.

Si el ticket tiene más de dos etiquetas, quedan guardadas en un botón que dice cuántas son.

La prioridad se muestra, pero TikZen no la cambia.

## Aprobaciones

Todo cambio en Zendesk pasa por aquí. Ves el antes y el después, y decides: **Aprobar**, **Editar texto** o **Rechazar**. Nada se envía hasta que apruebas.

![Revisión de un cambio antes de aplicarlo, con datos ficticios](assets/aprobacion.png)

- Si el ticket cambió mientras decidías, TikZen no aplica nada y te muestra la situación nueva.
- Si se corta la conexión al enviar, no repite el envío. Pulsa **Verificar**: lee Zendesk y te dice si el cambio llegó.

## Asistente

Conversa con la IA que conectaste. Puede leer tus tickets, avisos y bitácora, con tu permiso, y proponer respuestas o cambios. No puede aprobarlos.

Funciona con Claude, ChatGPT, Gemini, DeepSeek, Mistral, Grok, Groq, OpenRouter, Ollama y servicios compatibles con la API de OpenAI. Las suscripciones de ChatGPT, Claude o Gemini no incluyen clave de API.

## Bitácora

Es tu registro de gestión: qué hiciste en cada ticket y cada día.

- **Registrar:** agrega un registro a mano. Al escribir el número puedes pulsar **Llenar con los datos del ticket**. Un ticket tiene un solo registro por día: si ya existe, te ofrece abrirlo.
- **Filtros:** por ticket o texto, sprint, estado y fechas. El recuadro dice cuántos registros ves y por qué filtros. Siguen puestos al abrir un ticket y volver.
- **Exportar:** descarga en CSV lo que estás viendo.
- **Importar:** elige un archivo .xlsx o .csv, o pega el enlace de una hoja de Google. Hacen falta las columnas `# Ticket`, `Fecha gestión` y `Estado`. Antes de guardar ves qué es nuevo, qué cambia y qué se omite. Repetirlo no duplica ni borra.
- **Informe:** resume un sprint o unas fechas: resueltos, devueltos, pendientes y promedio de días en gestión, con la lista de tickets. Cada ticket cuenta una vez, según su último registro. **Copiar informe** lo deja listo para pegar en un correo; **Descargar** lo guarda como texto.
- **Copias:** TikZen guarda una copia al empezar cada día y otra antes de importar. Si borras o cambias algo por error, vuelve a una de ellas en **Ajustes → Copias de la bitácora**. Quedan las de los últimos 30 días de uso.

La hoja de Google no tiene que ser pública. **Entrar con Google** abre una ventana, entras con tu cuenta y el navegador la descarga con tus permisos. Si tu empresa no permite descargarla, tampoco se podrá leer aquí.

## Alimentar base

Te ayuda a completar tu bitácora y tu hoja, siempre por pasos:

1. Busca en Zendesk los días en que comentaste, cambiaste el estado o devolviste un ticket y que faltan en la bitácora. También los que registraste y ese mismo día se resolvieron o devolvieron: esos se actualizan, no se repiten. Solo lee.
2. Muestra un borrador por ticket y día para corregir o descartar. **Redactar con IA** es opcional y envía solo la conversación de ese ticket.
3. Guarda en la bitácora lo que apruebas.
4. Compara con tu hoja y prepara las filas que faltan. Las deja copiadas y abre la hoja en la celda exacta: ahí pulsas Ctrl + V. TikZen no escribe en tu hoja: si una fila que ya existe dice algo distinto, te muestra cuál para que la corrijas tú.
5. **Comprobar** vuelve a leer la hoja y confirma que las filas llegaron.

## Cerrar el día

Está en **Inicio** y en **Bitácora**. Lee Zendesk y te muestra juntos:

- **Trabajaste hoy y falta anotarlos:** vienen marcados.
- **Quedaron “en curso”:** marca los que no se resolvieron hoy y su registro cambia de estado.
- **Siguen abiertos y hoy no los tocaste:** marca solo los que quieras dejar anotados.

Corriges lo que haga falta y guardas todo de una vez. No cambia los tickets ni escribe en tu hoja.

## Tablero

Tiene dos fuentes, **Zendesk** y **Bitácora**. Los filtros valen para todos los gráficos de la bitácora, y puedes pulsar una barra para filtrar por ella.

En **Zendesk**, **Con 3 días o más** y **Rebotan** cuentan los activos que llevan mucho en gestión y los que han vuelto dos o más veces. Al pulsarlos, la tabla muestra cuáles son.

Elige un **Día** (hasta 59 días atrás) para ver qué tickets estaban en gestión, cuáles llegaron, cuáles se resolvieron, cuáles se devolvieron y cuántos días llevaba cada uno. El estado que muestra es el de hoy. Los devueltos aparecen aunque ya los tenga otro grupo. Si uno se devolvió con TikZen cerrado, lo encuentra cuando lo comentaste o está en tu bitácora. Los que pasaron a otra persona de tu mismo grupo no aparecen.

![Tablero de tickets con datos ficticios](assets/tablero.png)

## Google Drive

Busca tus archivos y pide a la IA que los lea. TikZen puede crear o actualizar solo los archivos que él mismo crea, y solo cuando tú lo pides.

## Usarlo desde otro asistente (MCP)

Si usas Claude Code, Cursor u otro cliente con MCP, abre en él la carpeta `TikZen`: el archivo `.mcp.json` lo conecta. TikZen debe estar abierto. Ese cliente puede leer y proponer; aprobar se hace siempre en la ventana de TikZen.
