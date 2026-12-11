# Visor de fotos

Visor de fotos y vídeos para **Windows y Linux**, hecho con Tauri 2 (Rust) y React, como el explorador de archivos. Usa el mismo tema que el explorador y Respiro (Boreal: grafito con luz polar, claro u oscuro, con el color de acento de Boreal, del sistema o uno propio).

## Qué hace

- Abre una foto o un vídeo y recorre **todas las fotos y vídeos de su carpeta** con las flechas, los botones laterales, la rueda (si se elige en Opciones), los botones atrás/adelante del ratón o la tira de miniaturas.
- Cuando se abre desde el explorador, usa **el mismo orden que la vista** del explorador (nombre, fecha, tamaño o tipo, ascendente o descendente).
- **Un clic oculta el HUD** (en la foto, o fuera del centro del vídeo): sin tira, sin flechas y sin barra de vídeo, y sigue oculto al pasar de un archivo a otro. Aun así, el centro del vídeo pausa y las franjas de los lados cambian de archivo. Otro clic lo vuelve a mostrar.
- **Zoom** con la rueda o Ctrl + rueda (alrededor del cursor), con los botones y el menú de niveles, `+`/`-`, `Ctrl+0` (ajustar) y `Ctrl+1` (tamaño real). Doble clic alterna entre ajustar y tamaño real. Con zoom, la foto se arrastra.
- **Girar** (`Ctrl+R`, `Ctrl+Mayús+R`): guarda la foto girada (JPG, PNG, WebP y BMP, conservando EXIF y perfil de color). Los demás formatos se giran solo en pantalla.
- **Eliminar** (`Supr`): a la papelera, con confirmación (se puede quitar).
- **Información** (`Ctrl+I`): fecha de captura, cámara, objetivo, exposición, dimensiones, tamaño, ubicación y carpeta.
- **Pantalla completa** (`F11` o `F`) y **presentación** (`F5`), con tiempo por foto y orden aleatorio; los vídeos se ven enteros.
- **Copiar** (`Ctrl+C`) al portapapeles del sistema para pegar el archivo en otra aplicación; **Abrir con**, **Mostrar en la carpeta**, **Establecer como fondo** e **Imprimir** (`Ctrl+P`, solo la foto).
- Arrastrar un archivo a la ventana lo abre. `Ctrl+O` abre el diálogo.
- Formatos: JPG, PNG, GIF y WebP animados, BMP, ICO, SVG y AVIF directamente; TIFF, TGA, HEIC/HEIF, JPEG XL y RAW (DNG, CR2, CR3, NEF, ARW…) convertidos al vuelo (en Windows con los códecs instalados; en Linux con `image` y los cargadores de gdk-pixbuf, p. ej. libheif). Vídeo: MP4, WebM, MOV, MKV… lo que admita el WebView; si no puede, ofrece abrirlo con otra aplicación.

## Opciones

Apariencia (modo y color, igual que el explorador), fondo de la foto (del tema o negro), rueda del ratón (zoom o cambiar de foto), volver al principio, tira de miniaturas, ampliar fotos pequeñas, confirmar al eliminar, orden por defecto, vídeo (reproducir al abrir, sin sonido, repetir —el botón del reproductor cambia este mismo ajuste y se recuerda para el próximo vídeo—, y los segundos que retroceden y avanzan sus botones) y presentación (segundos por foto, aleatorio).

## Aplicación predeterminada

En **Opciones → Aplicación predeterminada → Hacer predeterminada**:

- **Windows**: el visor se registra en `HKCU` (sin administrador) y se abre Configuración → Aplicaciones → Aplicaciones predeterminadas. Allí se escribe el tipo (`.jpg`, `.png`, `.mp4`…) y se elige **Visor de fotos**. Windows no permite que un programa se ponga predeterminado solo, y Windows 11 no siempre lista una aplicación registrada por usuario: la primera vez puede hacer falta **Elegir una aplicación en el PC** y buscar `visor-fotos.exe`; a partir de ahí aparece en la lista de los demás tipos. Windows guarda la elección en `UserChoiceLatest`.
- **Linux**: instala `~/.local/share/applications/visor-fotos.desktop` y su icono, y lo pone como predeterminado con `xdg-mime` (lo que usan GNOME, KDE, XFCE…).
- «Quitar registro» quita el registro del visor (en Windows, las elecciones ya hechas se cambian en Configuración). Desde una terminal: `visor-fotos --register` / `visor-fotos --unregister`.

El explorador de archivos detecta si el visor es el predeterminado y le pasa el orden de su vista (`visor-fotos --sort=modified:desc archivo.jpg`). Si la predeterminada es otra aplicación, el explorador la respeta.

## Desarrollo

```powershell
npm install
npm run tauri dev
```

```powershell
npm test
```

```powershell
npm run test:rust
```

Compilar el ejecutable (`src-tauri/target/release/visor-fotos.exe` en Windows, `visor-fotos` en Linux):

```powershell
npx tauri build --no-bundle
```

En Linux hacen falta las bibliotecas de desarrollo de WebKitGTK 4.1 y GTK 3 (las mismas que el explorador). Para miniaturas de vídeo, `ffmpegthumbnailer` o `totem-video-thumbnailer`; para HEIC, el cargador de gdk-pixbuf de libheif.

## Estructura

```
src/                  Interfaz (React + TypeScript)
  App.tsx             Ventana, barra de acciones, teclado, presentación
  components/Stage    La foto o el vídeo: zoom, arrastre, anterior/siguiente
  components/Filmstrip  Tira de miniaturas (solo pinta las visibles)
  components/InfoPanel  Información y EXIF
  components/SettingsDialog  Opciones y aplicación predeterminada
  base.css            Boreal, compartido con el explorador
src-tauri/src/
  media.rs            Tipos admitidos, lista de la carpeta, EXIF
  thumbs.rs           Miniaturas y conversión a PNG (Shell / image / gdk-pixbuf)
  assoc.rs, win.rs    Aplicación predeterminada (registro de Windows, .desktop y xdg-mime)
  images.rs           Girar guardando el archivo
  clipboard.rs        Portapapeles de archivos (igual que el explorador)
```
