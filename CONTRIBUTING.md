# Contribuir a TikZen

## Preparar el entorno

```bash
git clone https://github.com/YesidDelgado/TikZen.git
cd TikZen
npm install
npm run demo
```

Trabaja siempre con la demostración. Las pruebas usan servicios ficticios y nunca deben tocar tickets reales.

## Antes de subir un cambio

```bash
npm run check
```

Busca claves, revisa los tipos, ejecuta las pruebas y compila. `npm install` también activa una revisión que detiene el commit si lleva claves o archivos personales, y GitHub repite todo en cada subida a `main`. Algunas pruebas abren Chrome o Edge sin ventana, así que uno de los dos debe estar instalado.

Comprueba también que:

- El cambio tiene una prueba si modifica un comportamiento.
- No lleva claves, datos reales ni capturas con información de clientes.
- La documentación y [CHANGELOG.md](CHANGELOG.md) dicen lo que ahora hace TikZen.

Las reglas del código y las que no se rompen están en [AGENTS.md](AGENTS.md).

## Subir cambios

Directo a la rama principal, si trabajas por tu cuenta:

```bash
git status
git add .
git commit -m "Describe el cambio en una frase"
git push
```

Con revisión previa, en una rama aparte:

```bash
git switch -c mejora-filtros
git add .
git commit -m "Describe el cambio en una frase"
git push -u origin mejora-filtros
```

Después abre un *pull request* en GitHub.

## Publicar una versión

1. Cambia el número en `package.json` y en `server/config.ts` (`VERSION`), y ejecuta `npm install` para actualizar `package-lock.json`.
2. Anota los cambios en [CHANGELOG.md](CHANGELOG.md).
3. Ejecuta `npm run check`.
4. Haz el commit y crea la etiqueta: `git tag v1.1.0` y `git push --tags`.
