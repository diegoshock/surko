# Surko Desktop 1.1.0 para Windows

Cliente Subsonic para Windows 10 y 11 de 64 bits (x64). Surko sigue funcionando en el NAS. El PC necesita acceso al servidor y Microsoft Edge WebView2, sin Docker ni acceso a la carpeta de música.

[Instalador para Windows](https://github.com/diegoshock/surko/releases/download/desktop-v1.1.0/Surko-Desktop-1.1.0-Windows-x64-Setup.exe) · [Descargas y sumas SHA-256](https://github.com/diegoshock/surko/releases/tag/desktop-v1.1.0)

## Inicio, actividad y letras

Para usar todas las funciones, actualiza el contenedor a [Surko 1.5.1](https://github.com/diegoshock/surko/releases/tag/v1.5.1) y cierra la aplicación antes de instalar Desktop 1.1.0. Si ya tenías un dispositivo, conserva sus credenciales. Mantén **Automática · Proxy de Windows** en redes administradas. Si actualizas el servidor con la aplicación abierta, cierra y vuelve a abrir Desktop para que detecte las nuevas funciones.

![Inicio en Windows con una biblioteca de demostración](../docs/desktop-inicio.png)

- **Inicio** muestra el último álbum añadido o la pista actual, el mix diario, las canciones más escuchadas, las reproducciones recientes y hasta 13 álbumes nuevos. Pulsa un álbum para ver todas sus canciones. El buscador junto a Surko abre los resultados de toda la biblioteca.
- **Continúa donde lo dejaste** aparece si otro reproductor de la cuenta guardó una cola. Confirma para cargarla en pausa o reproducirla. Al retomar en Windows, la web puede seguir sonando. La posición se guarda al cambiar de pista, al pausar y aproximadamente cada diez segundos. Se comparten hasta 3000 pistas distintas alrededor de la actual. Una cola mayor sigue disponible completa en Windows.
- **Tu experiencia musical** reúne los minutos escuchados, las reproducciones y la canción, artista y álbum principales. Los datos pertenecen al usuario del dispositivo. El tiempo de Desktop se comunica por intervalos de 15 segundos y al pausar o cambiar de canción. Si cierras la ventana de golpe o se interrumpe la red, el último intervalo puede perderse.
- En **Ahora suena → Letra**, pulsa un verso para saltar a él. El botón **Línea a línea** o **Palabra a palabra** permite adelantar o retrasar la letra en pasos de 0,25 s hasta ±4 s. Las marcas por sílaba o palabra dependen de la fuente. Si solo hay texto sin tiempos, se muestra para leerlo.
- Surko busca primero archivos `.elrc` o `.lrc` junto a la pista en el NAS. Para consultar otras fuentes, pulsa **Activar letras en línea** en una pista sin letra, o marca **Conexión → Buscar letras en línea**. Puedes desactivarlo allí. Con **Recordar en este Windows**, la preferencia se guarda en la conexión de Windows. La fuente elegida y el ajuste por canción duran la sesión.
- En automático, el servidor prueba primero la letra local, luego LyricsPlus y finalmente LRCLIB. El selector también permite elegir una fuente. Solo se envían al proveedor los metadatos de búsqueda que necesita, como título, artista y duración. El audio y las cabeceras de acceso quedan fuera de esas consultas.

### Configurar una conexión

![Conexión Subsonic de Surko Desktop](../docs/desktop-conexion.png)

## Conectar con Surko en Unraid

1. Abre la web de Surko con tu cuenta. En **Perfil → Dispositivos**, crea un dispositivo Subsonic con usuario y contraseña o una clave API. Asigna un nombre distinto para cada PC. Guarda el secreto al crearlo.
2. Ejecuta el instalador para tu usuario de Windows. También puedes descargar el ejecutable independiente. Si falta WebView2, instala el [runtime Evergreen de Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Escribe la URL completa de tu servidor. Por ejemplo, `https://musica.ejemplo.com`. Puedes incluir el prefijo de un proxy. El cliente añade `/rest/` si falta. HTTP solo se admite en direcciones locales de confianza. El tráfico HTTP viaja sin cifrar, incluidas las claves API.
4. Elige el tipo de acceso y usa las **credenciales del dispositivo**. La cuenta web y el segundo factor se gestionan desde Surko en el NAS.
5. Si tu servidor utiliza Cloudflare Access, despliega **Cloudflare Access y cabeceras**. Usa el ID y secreto de un [token de servicio](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) autorizado por una política de **Service Auth** de tu aplicación. Ambos campos requieren HTTPS. Es posible añadir otras cabeceras. El cliente no sigue redirecciones de inicio de sesión y mantiene la validación de certificados.
6. Deja **Conexión → Automática · Proxy de Windows**. Pulsa **Probar servidor** para comprobar la ruta antes de iniciar sesión.
7. Marca **Recordar en este Windows** si quieres reconectar al abrir la app. Windows guarda una sola conexión en el Administrador de credenciales de tu cuenta. Pulsa **Conectar**. Para cambiarla, abre **Conexión → Desconectar y olvidar**. También puedes eliminar la entrada genérica `SurkoDesktop/Subsonic/v1` en Windows. Revoca el dispositivo en el NAS si pierdes el PC.

## Diagnosticar la conexión

Cierra Surko Desktop e instala la actualización sobre la anterior. Las conexiones guardadas en 1.0.0 y 1.0.1 se abren en modo automático incluso si antes usaban IPv4. Puedes conservar el dispositivo y el contenedor de Unraid. Para Cloudflare usa la URL pública HTTPS, con el prefijo si corresponde. En un túnel HTTPS habitual el puerto 4690 pertenece al origen interno.

1. Introduce las cabeceras de acceso para esa dirección. La sesión web de Cloudflare del navegador es independiente del token de servicio.
2. **Automática · Proxy de Windows** utiliza WinHTTP y consulta las reglas del sistema, incluido el proxy fijo o automático (PAC/WPAD). Windows decide cómo acceder a cada URL. La prueba, el inicio de sesión y la reproducción usan este mismo modo, con validación TLS para HTTPS y sin seguir redirecciones. Si falla, Surko no cambia de modo por su cuenta.
3. **Probar servidor** envía las cabeceras configuradas y un POST a `/rest/ping.view` sin usuario, contraseña ni clave API de Surko. La prueba no guarda datos ni abre una sesión. Una respuesta Subsonic que pide credenciales también confirma que la ruta responde.
4. Cuando veas **Subsonic respondió**, pulsa **Conectar** con las credenciales del dispositivo. Solo se guardan si la autenticación tiene éxito y **Recordar en este Windows** está marcado.

Los modos de compatibilidad conservan el cliente anterior para redes que lo admitan. **IPv4 e IPv6** reintenta una vez por IPv4 si la conexión a un dominio agota su plazo inicial. **Solo IPv4** fija esa familia de direcciones. En redes administradas con detección de proxy, mantén el modo automático y consulta al equipo de TI si la aplicación requiere autorización.

| Mensaje | Qué revisar |
| --- | --- |
| PROXY-01 | Windows no pudo obtener las reglas automáticas del proxy. Consulta con TI la configuración de red de tu cuenta. |
| PROXY-02 o HTTP 407 | Comprueba con TI si el proxy admite la autenticación de aplicaciones de Windows. Las cabeceras de Cloudflare sirven para otra etapa. |
| TLS-01 | Pide a TI que revise la cadena de confianza del certificado del servidor o del proxy. |
| DNS-01 o RED-01 a RED-05 | Comprueba el dominio, la conexión y el proxy de Windows. Para separar la red local de la ruta pública, puedes probar desde una LAN de confianza la dirección local de Surko sin cabeceras de Access y sin credenciales con **Probar servidor**. |
| HTTP 3xx, HTTP 401, HTTP 403 o HTML-01 | Comprueba la URL final, la política **Service Auth** de esa aplicación y el token de servicio autorizado. Mantén Access activo. |
| HTTP 404 o JSON-01/02 | Comprueba que el proxy dirige la ruta de Subsonic a Surko y que el prefijo es correcto. |
| ORIGEN-01 | Revisa el estado del túnel, la URL interna y el puerto del contenedor. |
| SUB-01 o SUB-02 | El servidor respondió. Revisa el tipo de dispositivo y sus permisos en **Perfil → Dispositivos**. |

Para pedir ayuda basta con el código de error y los segundos que tardó. Mantén en privado las claves, el dominio y las cabeceras.

![Reproductor y letras de la biblioteca de prueba](../docs/desktop-reproductor.png)

## Alcance

- Búsqueda local sin tildes, favoritos del servidor, listas, cola, reproducción aleatoria, repetición, volumen, avance y pausa con la barra espaciadora. **Sincronizar** vuelve a consultar el índice del NAS. Las listas y favoritos se editan en el servidor.
- Audio original con rangos HTTP, portadas y letras sincronizadas según la fuente. WebView2 reproduce FLAC y otros formatos compatibles con el equipo. La salida de Windows puede remuestrear. El cliente comunica las escuchas mediante `scrobble` al alcanzar 30 segundos o media pista, lo que ocurra primero.
- Probado con Surko 1.5.0 y 1.5.1. En 1.5.0 siguen disponibles el catálogo, los álbumes recientes, el mix diario y las letras locales por línea. Para sincronizar la cola, la actividad y los minutos, consultar proveedores y recibir las marcas de palabra se necesita la extensión de Surko 1.5.1 o posterior. Otros servidores necesitan POST de formulario Subsonic, respuesta JSON y `search3` con consulta vacía y paginación. El catálogo se carga en memoria en páginas de 500 hasta un límite de 100 000 pistas. El modo de usuario utiliza token y sal nueva en cada petición. La clave API requiere OpenSubsonic.
- El proceso Rust sirve la interfaz integrada a su ventana Tauri por un puerto aleatorio de `127.0.0.1` y una ruta aleatoria por ejecución. Solo expone operaciones específicas. Envía las credenciales y las cabeceras al servidor configurado. Ningún puerto del PC necesita abrirse a la red.

## Firma y descargas

Los ejecutables de esta entrega carecen de firma Authenticode. Windows puede avisar de un editor desconocido. Verifica el origen y la suma publicada. No desactives las protecciones de Windows.

```powershell
Get-FileHash .\Surko-Desktop-1.1.0-Windows-x64-Setup.exe -Algorithm SHA256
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

El instalador queda en `desktop/target/release/bundle/nsis/`. En Linux, el binario de desarrollo abre únicamente el servidor local de pruebas. Con las siete pistas desechables de la [guía de pruebas](../README.md#desarrollo-y-pruebas), el servidor activo, las variables de prueba y Chromium, usa `node desktop/build.mjs`, `cargo build --locked --manifest-path desktop/Cargo.toml` y `node desktop/test.cjs` desde la raíz. La prueba crea y revoca dispositivos temporales. Con OpenSSL instalado, `node desktop/test-network.cjs` simula una conexión TLS que se queda en espera y comprueba el segundo intento por IPv4 en localhost con credenciales ficticias.
