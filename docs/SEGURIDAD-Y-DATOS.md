# Seguridad y datos

## Qué se guarda y dónde

Todo queda en la carpeta `.docum` de tu usuario, fuera de este repositorio.

| Dato | Cómo se guarda |
| --- | --- |
| Sesión de Zendesk, permiso de Drive y claves de IA | Cifrados (AES-256-GCM) |
| Acceso para ver quién está en un ticket | Cifrado |
| Conversaciones con la IA | Cifradas |
| Copia local de tickets y bitácora | Sin cifrar |
| Copias de la bitácora | Sin cifrar, en la subcarpeta `respaldos` |
| Tickets que sigues | Solo sus números, sin cifrar |
| Recordatorios | Número del ticket, hora y tu nota, sin cifrar |
| Imágenes de los comentarios | No se guardan: se traen de Zendesk al abrir el ticket |
| Perfiles de las ventanas de Zendesk y Google | En carpetas aparte. Se borran al desconectar |
| Clave maestra | En el llavero del sistema, no en la carpeta |

Al desconectar Zendesk se borran la sesión, el acceso para ver quién está en un ticket, el perfil del navegador y los tickets guardados, también los devueltos. La bitácora, sus copias, los recordatorios y la lista de los que sigues se conservan.

## Qué sale de tu equipo

- **A Zendesk:** tus consultas y los cambios que apruebas. Si activas ver quién está en un ticket, también se consulta su canal interno de presencia, solo para leer.
- **A tu proveedor de IA:** lo que la IA lee. Por defecto se ocultan correos, teléfonos y números de documento, pero **los nombres no se ocultan**. Con un modelo local de Ollama no sale nada.
- **A Google:** solo si conectas Drive o una hoja.

No hay telemetría.

## Cómo se protege

- El servidor escucha solo en `127.0.0.1`, y cada navegador necesita la llave que entrega el inicio.
- Ni la IA ni los clientes MCP pueden aprobar cambios.
- La aprobación corresponde exactamente a lo que viste. Si algo cambió, hay que revisarlo de nuevo.
- Un envío de resultado incierto no se repite solo: se verifica leyendo.

## Antes de usarlo en tu trabajo

TikZen actúa con tu usuario y tus permisos. Confirma que tu empresa permite este acceso a Zendesk, y el uso de IA con información de los tickets.

## Qué no debe subirse al repositorio

Claves, sesiones, bases de datos, exportaciones de la bitácora (Excel o CSV) ni capturas con información real. `.gitignore` excluye los archivos habituales y `npm run scan` detiene el commit si reconoce una clave o un archivo personal. Ninguno reconoce datos de clientes pegados en el código o en un documento: eso revísalo tú. Para capturas usa `npm run demo`.

Si alguna vez subes una clave por error, cámbiala en su proveedor. Borrarla del repositorio no basta, porque queda en el historial.
