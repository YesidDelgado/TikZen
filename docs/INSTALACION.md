# Instalación

TikZen se instala y se ejecuta en tu propio equipo. No hay que desplegar nada en internet.

## Contenido

1. [Requisitos](#requisitos)
2. [Instalar](#instalar)
3. [Primera configuración](#primera-configuración)
4. [Abrir y cerrar](#abrir-y-cerrar)
5. [Actualizar](#actualizar)
6. [Opciones](#opciones)
7. [Respaldar o cambiar de equipo](#respaldar-o-cambiar-de-equipo)
8. [Desinstalar](#desinstalar)
9. [Problemas comunes](#problemas-comunes)

## Requisitos

| Necesitas | Para qué |
| --- | --- |
| [Node.js](https://nodejs.org) 22.18 o más reciente | Ejecutar TikZen. Compruébalo con `node --version` |
| [Git](https://git-scm.com) | Descargarlo y actualizarlo |
| Chrome o Edge | Iniciar sesión en Zendesk y en Google desde una ventana |
| Una cuenta de Zendesk | Ver y gestionar tus tickets |
| Una clave de API de IA (opcional) | Usar el asistente. Con [Ollama](https://ollama.com) no hace falta clave |

Se ha probado en Windows 11. El código contempla macOS y Linux, pero todavía no se ha probado en ellos. En Linux hace falta un llavero compatible con Secret Service, como GNOME Keyring.

## Instalar

```bash
git clone https://github.com/YesidDelgado/TikZen.git
cd TikZen
npm install
npm start
```

La primera vez prepara la interfaz y puede tardar un poco. Después se abre el navegador. Deja abierta la terminal mientras lo uses.

¿Quieres verlo antes de conectar tu cuenta? `npm run demo` lo abre con Zendesk, Google e IA ficticios. No toca tus datos.

## Primera configuración

1. **Zendesk.** En **Conexiones**, escribe la dirección de tu mesa de ayuda (`https://tuempresa.zendesk.com`) y elige cómo conectar:

   | Forma | Cómo funciona |
   | --- | --- |
   | Ventana (recomendada) | Se abre Chrome o Edge con un perfil aparte e inicias sesión tú. TikZen no ve tu contraseña |
   | Sesión pegada | Copias una petición como cURL desde las herramientas del navegador (F12 → Red) |
   | Token OAuth | Lo crea quien administra Zendesk. Es la vía más estable |

2. **IA (opcional).** En la misma página elige un proveedor, guarda su clave, escoge un modelo y pulsa **Probar**. El modelo debe saber usar herramientas.
3. **Avisos.** En **Inicio**, activa las notificaciones. Llegan mientras TikZen esté abierto en una pestaña.
4. **Bitácora (opcional).** En **Bitácora → Importar**, trae tu base desde Excel, CSV o una hoja de Google. Escribe el sprint actual y tu área en **Ajustes**.
5. **Google Drive (opcional).** En **Conexiones** están los pasos para crear un cliente gratuito de tipo *App de escritorio*. No hace falta para importar una hoja de Google.

## Abrir y cerrar

- **Abrir:** `npm start` dentro de la carpeta `TikZen`.
- **Cerrar:** `npm run stop`, o Ctrl + C en su terminal. Cerrar solo la pestaña no lo detiene.

TikZen usa el puerto 4860. Si está ocupado, toma el siguiente libre y no toca al otro programa.

## Actualizar

```bash
npm run stop
git pull
npm install
npm start
```

La interfaz se vuelve a preparar sola si cambió. Tus datos no se tocan: viven fuera de esta carpeta.

## Opciones

Se definen como variables de entorno antes de abrirlo. Ninguna es obligatoria.

| Variable | Qué cambia | Por defecto |
| --- | --- | --- |
| `TIKZEN_PORT` | Puerto preferido | `4860` |
| `TIKZEN_DATA_DIR` | Carpeta de datos | `.docum` en tu carpeta de usuario |
| `TIKZEN_OPEN_BROWSER` | Con `0` no abre el navegador al iniciar | Lo abre |
| `TIKZEN_BROWSER` | Ruta de Chrome o Edge si no lo encuentra | Se busca solo |
| `TIKZEN_MASTER_KEY` | Clave maestra (32 bytes en base64) si no hay llavero en el sistema | Se guarda en el llavero |

TikZen antes se llamaba DOCUM. La carpeta de datos (`.docum`) y la entrada del llavero (`docum`) conservan ese nombre para que nadie pierda sus datos al actualizar. Las variables con el prefijo anterior, `DOCUM_`, también funcionan.

En PowerShell:

```powershell
$env:TIKZEN_PORT = "5000"
npm start
```

En macOS o Linux:

```bash
TIKZEN_PORT=5000 npm start
```

## Respaldar o cambiar de equipo

- **Copias de la bitácora:** TikZen las hace solo cada día. Están en `.docum/respaldos` y se restauran en **Ajustes**. No protegen si se daña el disco.
- **Respaldo en el mismo equipo:** cierra TikZen y copia la carpeta `.docum` de tu usuario, mejor a otro disco.
- **Otro equipo:** instala TikZen allí, vuelve a conectar tus cuentas y pasa tu bitácora con **Exportar CSV** e **Importar**. Copiar `.docum` no basta, porque la clave que la descifra está en el llavero del equipo original.

## Desinstalar

1. En **Conexiones**, desconecta Zendesk y Google.
2. Cierra TikZen con `npm run stop`.
3. Borra la carpeta `TikZen` y, si no quieres conservar tu bitácora, también `.docum` en tu carpeta de usuario.
4. Borra la entrada `docum` del llavero del sistema (en Windows, *Administrador de credenciales*).

## Problemas comunes

| Qué pasa | Qué hacer |
| --- | --- |
| PowerShell dice que la ejecución de scripts está deshabilitada | Usa `npm.cmd install` y `npm.cmd start`, o abre *Símbolo del sistema* |
| Error de sintaxis o de `node:sqlite` al iniciar | Tu Node.js es anterior a 22.18. Actualízalo |
| "TikZen está cerrado para esta ventana" | Ábrelo con `npm start`: cada navegador necesita la llave que entrega el inicio |
| Actualicé y sigo viendo lo anterior | Seguía abierto. Ejecuta `npm run stop`, luego `npm start` y recarga la pestaña |
| No se abre la ventana de inicio de sesión | Instala Chrome o Edge, o indica su ruta en `TIKZEN_BROWSER` |
| La sesión de Zendesk venció | La duración la decide tu empresa. Reconecta en **Conexiones**; tus datos siguen ahí |
| Google Drive pide reconectar cada 7 días | Tu aplicación de Google está en modo de prueba. Publícala o márcala como interna |
| "No se pudo usar el llavero del sistema" | Activa el llavero o define `TIKZEN_MASTER_KEY`. Guárdala bien: sin ella no se abren los datos cifrados |

Puedes crear una clave maestra con:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```
