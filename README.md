# XSD Easy

Aplicación de escritorio para Windows que hace fácil trabajar con esquemas XSD: verlos como diagrama, compararlos, convertirlos en tablas SQL, generar y validar XML y crear las clases Java (JAXB).

Web y descargas: **[xsd-easy.com](https://xsd-easy.com)**

## Contenido del repositorio

| Carpeta | Qué es |
|---|---|
| [`app/`](app) | XSD Easy: el proyecto Electron completo (instalable y portable). |
| [`viewer/`](viewer) | XSD Easy Viewer: la versión solo visor, que se genera a partir de la misma app con `strip.js`. |
| [`web/`](web) | La web estática de xsd-easy.com (español en `/`, inglés en `/en/`), tal como se publica en Cloudflare Pages. |

Cada proyecto tiene su propio README con los detalles de compilación.

## Compilar

Requisitos: Node.js y Windows para generar los `.exe`.

```bat
cd app
npm install
npm run build
```

Para el visor (`npm run build` ejecuta antes `strip.js`):

```bat
cd viewer
npm install
npm run build
```

También puedes usar el `build.bat` de cada carpeta. Los `.exe` quedan en `dist/`.

## Licencia

El uso de XSD Easy se rige por su [EULA](app/EULA.txt). Que el código sea visible no implica una licencia de código abierto.

## Apoyar el proyecto

Si te resulta útil, puedes invitarme a un café en [Ko-fi.com/mikelpires](https://ko-fi.com/mikelpires).

---

Creada con IA. Diseñada por un humano.
