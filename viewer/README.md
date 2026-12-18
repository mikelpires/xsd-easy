# XSD Easy Viewer

Visor de esquemas XSD y servicios WSDL para Windows: el mismo visor que abre XSD Easy al hacer doble clic en un
fichero, como aplicacion aparte. Sin workspaces, sin ventana principal y sin conexion a internet.

## Que hace

- Cada .xsd o .wsdl se abre en su propia ventana, con todos los XSD que incluye o importa leidos del disco
  (rutas relativas, un fichero con ese nombre en la carpeta o en la de arriba, imports solo con namespace y
  wsdl:import). Los que no encuentra se avisan en la barra ("Faltan N dependencias").
- Pestana **Diagrama**: el Diagrama XSD completo (vista XSD y arbol, busqueda, panel de detalle, leyenda, raiz,
  pantalla completa, Excalidraw) y, con un WSDL, el panel de servicio > puerto > operaciones y el detalle de cada
  operacion.
- Pestana **Validar XML**: valida uno o varios XML contra ese XSD (y sus dependencias).
- **Resumen**: documentacion de todos los campos (y del servicio, con un WSDL), exportable como HTML o PDF.
- **Abrir...** (o Ctrl+O) en cualquier ventana abre mas ficheros, cada uno en su ventana.
- **Aviso de licencia (EULA)**, a la derecha de la linea de ayuda bajo el diagrama, muestra el EULA de XSD Easy
  Viewer (tambien en la portable). El instalador lo muestra antes de instalar y queda como EULA.txt junto al
  ejecutable.

## Instalable y portable

- **Instalable** (`XSD-Easy-Viewer-1.4.1-Setup.exe`): se instala para el usuario actual y queda como programa por
  defecto de .xsd y .wsdl (doble clic) y en "Abrir con...". Al desinstalar devuelve el programa que hubiera antes.
  En Windows 10/11, si ya habias elegido otro programa con "Usar siempre esta aplicacion", Windows respeta esa
  eleccion y puede preguntar una vez con que abrirlos: elige XSD Easy Viewer.
- **Portable** (`XSD-Easy-Viewer-1.4.1-Portable.exe`): no instala nada. Abre el visor vacio, con el boton
  **Abrir...** para elegir el fichero. Tambien se le puede arrastrar un .xsd o .wsdl encima del .exe.
- Abierto sin fichero (portable o menu Inicio) muestra el visor vacio: "Abrir..." (o Ctrl+O) o arrastrar el fichero a
  la ventana lo carga en ella; si eliges varios, el resto se abre cada uno en su ventana.
- Si ya esta abierto, un nuevo doble clic abre el fichero en la misma aplicacion (en la ventana vacia si la hay, si no
  en una nueva). Abrirlo otra vez sin fichero trae al frente la ultima ventana.
- Puede convivir con XSD Easy (son aplicaciones distintas). Si estan las dos instaladas, el doble clic en .xsd y
  .wsdl abre el Viewer, y XSD Easy sigue en "Abrir con...".

## Compilar

Requisitos: Node.js 18 o superior (https://nodejs.org) y Windows para generar los .exe.

```
build.bat
```

o a mano:

```
npm install
npm run build      (genera en dist/ "XSD-Easy-Viewer-1.4.1-Setup.exe" y "XSD-Easy-Viewer-1.4.1-Portable.exe")
npm start          (lo arranca sin empaquetar)
```

## Estructura

| Fichero | Para que |
|---|---|
| `index.html` | La pagina completa de XSD Easy, tal cual (no va en el .exe). Para actualizar el Viewer, copiar aqui el index.html de XSD Easy. |
| `strip.js` | Genera `viewer.html` a partir de `index.html` dejando solo lo que usa el visor (se ejecuta solo con `npm start` y `npm run build`). |
| `viewer.html` | La pagina que va en el .exe (generada, no se edita a mano). |
| `main.js` | Selector de archivos, una ventana por fichero, lectura de dependencias y PDF del resumen. |
| `splash.html` | Animacion de carga mientras arranca, hasta que se ve la primera ventana. |
| `build/splash.bmp` | Imagen fija que ensena el portable mientras se descomprime. |
| `preload.js` | Lo unico que ve la pagina: su XSD, abrir mas ficheros y guardar el PDF. |
| `build/installer.nsh` | Asociacion de .xsd y .wsdl en el instalador y su retirada al desinstalar. |
| `build/icon.ico`, `build/EULA.txt` | Icono y licencia. |

## Que va dentro del .exe

Solo `viewer.html`: el visor (diagrama, panel WSDL, detalle, resumen, validador XML y la ventana del visor). El
resto de XSD Easy (Disenador ER, generacion de SQL, Diagrama SQL, Generador XML y mapeo, Comparador, Generador JAXB,
workspaces, tutorial, XML de ejemplo) no esta, ni su codigo ni su HTML: del .exe no se puede sacar.

`strip.js` lo hace a partir de marcas en `index.html` (comentarios, que no cambian nada en XSD Easy):
`<script data-mod="...">` en cada script, y `/*@mod nombre*/ ... /*@end nombre*/` o `<!--@mod nombre--> ... <!--@end nombre-->`
dentro. Se quedan los modulos `base`, `xsd`, `wsdl`, `diagram`, `val`, `visor` e `i18n` (idiomas; sus diccionarios no cuentan para `FORBIDDEN`). La build falla si un script no tiene
`data-mod` o si en el resultado queda algo de las otras herramientas (lista `FORBIDDEN`), asi que nada nuevo se cuela
sin darse cuenta. `npm run strip` lo genera sin compilar y dice cuanto ocupa y que ha quitado.

## Acerca de

Ajustes > Acerca de... abre una ventana con tres pestanas: el autor (con el enlace a Ko-fi), la licencia de uso
(EULA) y el changelog por versiones (en XSD Easy Viewer solo las dos primeras). La pagina escribe esa ventana
(`about:blank`, permitida en `main.js` sin preload ni puente); sus enlaces se abren en el navegador. Si no se puede
abrir una ventana, sale lo mismo en un dialogo dentro de la app.

## Escala

Ajustes > Escala (80 % a 150 %) reescala todas las ventanas con `webFrame.setZoomFactor` (`xsdEasyZoom` en
`preload.js`), independiente de la escala de Windows. Se guarda en `localStorage` (`xsdeasy.escala`).

## Seguridad

- Ventanas con `contextIsolation`, `sandbox` y sin `nodeIntegration`; solo navegan a su propia pagina y los
  enlaces externos se abren en el navegador.
- La pagina solo recibe el contenido de los ficheros que abres y sus dependencias; no puede leer otras rutas.
- El PDF se imprime en una ventana oculta con JavaScript desactivado.

## Licencia

Ver EULA.txt. Copyright (c) 2026 Mikel Pires Goni.
