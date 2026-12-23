<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/public/logo-oscuro.png">
    <img src="web/public/logo-claro.png" alt="TikZen" height="56">
  </picture>
</h1>

Tu mesa de ayuda de Zendesk en un tablero local, con avisos, bitácora y la IA que prefieras. Nada cambia en Zendesk sin que lo apruebes.

![Tickets de TikZen con datos ficticios](docs/assets/tickets.png)

## Qué hace

| Sección | Para qué |
| --- | --- |
| Inicio | Qué atender primero, vencimientos, tickets sin movimiento y avisos |
| Tablero | Indicadores y gráficos con filtros, de tus tickets de Zendesk o de tu bitácora |
| Tickets | Asignados a mí, de mis grupos o los que sigues, búsqueda en todo Zendesk, notas públicas e internas, "Enviar como" con los estados de tu cuenta, y asignar o devolver a otro grupo o agente |
| Aprobaciones | Cada cambio con su antes y después: apruebas, editas o rechazas |
| Asistente | Conversación con tu IA. Pide permiso para leer y solo puede proponer |
| Avisos | Tickets nuevos, respuestas, reasignaciones, vencimientos y sesión vencida |
| Bitácora | Tu registro de gestión: se importa de Excel, CSV o una hoja de Google, y se exporta a CSV o a Drive |
| Drive | Busca tus archivos de Google y pide a la IA que los lea |

## Instalar

TikZen funciona en tu equipo: no necesita servidor ni nube. Requiere [Node.js](https://nodejs.org) 22.18 o más reciente, [Git](https://git-scm.com) y Chrome o Edge.

```bash
git clone https://github.com/YesidDelgado/TikZen.git
cd TikZen
npm install
npm start
```

El navegador se abre solo. Para conocerlo sin conectar nada, usa `npm run demo`: abre TikZen con datos ficticios.

La guía completa, con la primera configuración y los problemas comunes, está en [docs/INSTALACION.md](docs/INSTALACION.md).

## Comandos

| Comando | Qué hace |
| --- | --- |
| `npm start` | Abre TikZen. Si ya estaba abierto, muestra su ventana |
| `npm run stop` | Lo cierra |
| `npm run demo` | Lo abre con datos ficticios, que se borran al cerrar |
| `npm run check` | Revisa tipos, ejecuta las pruebas y compila |
| `npm run mcp` | Servidor MCP para usarlo desde Claude Code, Cursor u otro cliente |

## Documentación

- [Instalación](docs/INSTALACION.md): requisitos, primera configuración, actualizar, respaldar y resolver problemas.
- [Manual de uso](docs/MANUAL-DE-USO.md): cada sección, paso a paso.
- [Seguridad y datos](docs/SEGURIDAD-Y-DATOS.md): qué se guarda, dónde y qué sale de tu equipo.
- [Arquitectura](docs/ARQUITECTURA.md): cómo está hecho por dentro.
- [Contribuir](CONTRIBUTING.md): cómo cambiarlo y subir los cambios.
- [Cambios](CHANGELOG.md): qué trae cada versión.

## Privacidad

Funciona solo en `127.0.0.1`. Las claves y la sesión se guardan cifradas en tu carpeta de usuario, fuera de este repositorio. No hay telemetría. Confirma que tu empresa permite este acceso a Zendesk antes de usarlo a diario.
