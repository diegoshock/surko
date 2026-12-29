# Surko Desktop 1.0.0 para Windows

Cliente Subsonic para Windows 10 y 11 de 64 bits (x64). Surko sigue funcionando en el NAS. El PC necesita acceso al servidor y Microsoft Edge WebView2, sin Docker ni acceso a la carpeta de música.

[Instalador para Windows](https://github.com/diegoshock/surko/releases/download/desktop-v1.0.0/Surko-Desktop-1.0.0-Windows-x64-Setup.exe) · [Descargas y sumas SHA-256](https://github.com/diegoshock/surko/releases/tag/desktop-v1.0.0)

![Conexión Subsonic de Surko Desktop](../docs/desktop-conexion.png)

## Conectar con Surko en Unraid

1. Abre la web de Surko con tu cuenta. En **Perfil → Dispositivos**, crea un dispositivo Subsonic con usuario y contraseña o una clave API. Asigna un nombre distinto para cada PC. Guarda el secreto al crearlo.
2. Ejecuta el instalador para tu usuario de Windows. También puedes descargar el ejecutable independiente. Si falta WebView2, instala el [runtime Evergreen de Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Escribe la URL completa de tu servidor. Por ejemplo, `https://musica.ejemplo.com`. Puedes incluir el prefijo de un proxy. El cliente añade `/rest/` si falta. HTTP solo se admite en direcciones locales de confianza. El tráfico HTTP viaja sin cifrar, incluidas las claves API.
4. Elige el tipo de acceso y usa las **credenciales del dispositivo**. La cuenta web y el segundo factor se gestionan desde Surko en el NAS.
5. Si tu servidor utiliza Cloudflare Access, despliega **Cloudflare Access y cabeceras**. Usa el ID y secreto de un [token de servicio](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) autorizado por una política de **Service Auth** de tu aplicación. Ambos campos requieren HTTPS. Es posible añadir otras cabeceras. El cliente no sigue redirecciones de inicio de sesión y mantiene la validación de certificados.
6. Marca **Recordar en este Windows** si quieres reconectar al abrir la app. Windows guarda una sola conexión en el Administrador de credenciales de tu cuenta. Pulsa **Conectar**. Para cambiarla, abre **Conexión → Desconectar y olvidar**. También puedes eliminar la entrada genérica `SurkoDesktop/Subsonic/v1` en Windows. Revoca el dispositivo en el NAS si pierdes el PC.

![Reproductor y letras de la biblioteca de prueba](../docs/desktop-reproductor.png)

## Alcance

- Búsqueda local sin tildes, favoritos del servidor, listas, cola, reproducción aleatoria, repetición, volumen, avance y pausa con la barra espaciadora. **Sincronizar** vuelve a consultar el índice del NAS. Las listas y favoritos se editan en el servidor.
- Audio original con rangos HTTP, portadas y letra con tiempos por línea si el servidor la ofrece. WebView2 reproduce FLAC y otros formatos compatibles con el equipo. La salida de Windows puede remuestrear. El cliente comunica las escuchas mediante `scrobble` al alcanzar 30 segundos o media pista, lo que ocurra primero.
- Pensado para Surko 1.4.1. Otros servidores necesitan POST de formulario Subsonic, respuesta JSON y `search3` con consulta vacía y paginación. El catálogo se carga en memoria en páginas de 500 hasta un límite de 100 000 pistas. El modo de usuario utiliza token y sal nueva en cada petición. La clave API requiere OpenSubsonic.
- El proceso Rust sirve la interfaz integrada a su ventana Tauri por un puerto aleatorio de `127.0.0.1` y una ruta aleatoria por ejecución. Solo expone operaciones específicas. Envía las credenciales y las cabeceras al servidor configurado. Ningún puerto del PC necesita abrirse a la red.

## Firma y descargas

Los ejecutables de esta entrega carecen de firma Authenticode. Windows puede avisar de un editor desconocido. Verifica el origen y la suma publicada. No desactives las protecciones de Windows.

```powershell
Get-FileHash .\Surko-Desktop-1.0.0-Windows-x64-Setup.exe -Algorithm SHA256
```

Para firmar futuras versiones, el editor debe disponer de una identidad de firma de código de confianza, por ejemplo Microsoft Artifact Signing si está disponible en su región, o un certificado Authenticode de una entidad reconocida. Firma primero el ejecutable y después el instalador con sello de tiempo. Verifica con `Get-AuthenticodeSignature` y calcula las sumas después de firmar. Mantén el material de firma fuera del repositorio. Una firma válida acredita al editor, pero SmartScreen también evalúa reputación.

## Compilación

En Windows x64 instala Node 22, Rust estable MSVC, Visual Studio Build Tools con C++ y el SDK de Windows, y WebView2. Desde la raíz del repositorio ejecuta lo siguiente.

```powershell
npm ci
npx --no-install tsc -p desktop/tsconfig.json
node desktop/build.mjs
Set-Location desktop
npx --yes --package=@tauri-apps/cli@2.13.1 tauri build --ci --bundles nsis -- --locked
cargo test --release --locked --features tauri/custom-protocol
```

El instalador queda en `desktop/target/release/bundle/nsis/`. En Linux, el binario de desarrollo abre únicamente el servidor local de pruebas. Con las siete pistas desechables de la [guía de pruebas](../README.md#desarrollo-y-pruebas), el servidor activo, las variables de prueba y Chromium, usa `node desktop/build.mjs`, `cargo build --locked --manifest-path desktop/Cargo.toml` y `node desktop/test.cjs` desde la raíz. La prueba crea y revoca dispositivos temporales.
