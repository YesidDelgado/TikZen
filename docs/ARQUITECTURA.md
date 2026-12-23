# Arquitectura

TikZen es una aplicación local de un solo proceso: un servidor en Node.js que entrega la interfaz y habla con Zendesk, Google y la IA.

```mermaid
flowchart LR
  W[Interfaz React] --> S[Servidor local]
  M[Cliente MCP] -->|lee y propone| S
  S --> D[(SQLite en .docum)]
  S --> I[Proveedor de IA]
  S --> G[Google Drive y hojas]
  S -->|lee| Z[Zendesk]
  S --> P[Propuestas]
  W -->|aprueba| P
  P -->|escribe| Z
```

## Tecnología

| Parte | Con qué |
| --- | --- |
| Servidor | Fastify y TypeScript. Node.js lo ejecuta sin compilar |
| Interfaz | React y Vite |
| Datos | SQLite, incluido en Node.js (`node:sqlite`) |
| Cifrado | AES-256-GCM, con la clave en el llavero del sistema |
| IA | AI SDK, con varios proveedores |
| Pruebas | `node:test`, con servicios ficticios |

## Carpetas

| Carpeta | Contenido |
| --- | --- |
| `server/` | Rutas, propuestas, sincronización, bitácora y base de datos |
| `server/zendesk/` | Sesión, ventana de inicio y cliente |
| `server/google/` | Drive y lectura de hojas |
| `server/ai/` | Proveedores, herramientas, conversación y ocultamiento de datos |
| `server/mcp/` | Servidor MCP |
| `shared/` | Tipos y cálculos que usan el servidor y la interfaz |
| `web/` | Interfaz |
| `scripts/` | Abrir, cerrar, compilar, demostración y búsqueda de claves |
| `scripts/demo/` | Zendesk, Google e IA ficticios, para la demostración y las pruebas |
| `tests/` | Pruebas |

## Cómo se aplica un cambio

1. La persona, la IA o un cliente MCP crea una **propuesta**. No se escribe nada.
2. TikZen lee el ticket y arma la vista previa, con una huella de su contenido.
3. La persona aprueba. La aprobación lleva esa huella: solo vale para lo que vio.
4. TikZen comprueba que el ticket no haya cambiado y envía.
5. Si la respuesta no llega, la propuesta queda como **incierta** y se resuelve leyendo, nunca reenviando.

`server/proposals.ts` es la única puerta de escritura hacia Zendesk. Las reglas que no se deben romper están en [AGENTS.md](../AGENTS.md).
