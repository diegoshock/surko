# Surko 1.7.0 para Unraid

Un solo contenedor Linux x86-64. Usa únicamente una red de confianza. HTTP no cifra las contraseñas, los códigos ni el audio. No expongas el puerto a Internet.

## Actualizar desde una versión anterior

Si estás escuchando música en la 1.0, guarda la cola como lista antes de actualizar. El guardado automático comienza con las escuchas en la 1.1.

1. Detén Surko y respalda la carpeta de datos completa, normalmente `/mnt/user/appdata/surko`. Conserva la plantilla, los dos volúmenes y el puerto. Deja el archivo de acceso anterior en su sitio hasta completar la actualización.
2. Si usas `ghcr.io/diegoshock/surko:latest`, aplica la actualización desde **Docker → Check for Updates**. Si fijaste una versión, usa `ghcr.io/diegoshock/surko:1.7.0`. Inicia el contenedor y recarga la página.
3. Si vienes de la 0.6.0 o una versión posterior, inicia sesión con tu cuenta habitual. Encontrarás **Temas** en el icono de paleta y el creador en **Biblioteca → Listas → Crear lista**. Puedes combinar género, favoritos y variedad de artistas para guardar hasta 60 canciones en el orden de la vista previa.

La 1.7.0 mantiene la plantilla, los puertos y los volúmenes de la 1.6.0. Abre **Letra** mientras suena una pista. Si no tiene archivo ELRC o LRC, Surko busca [la letra incrustada](../README.md#letras-sincronizadas) dentro del audio. No necesitas activar servicios externos ni modificar los permisos de la carpeta de música. El servidor prepara miniaturas bajo demanda y guarda hasta 24 MiB de imágenes en memoria. Si cambias una portada, pulsa **Biblioteca → Escanear**.

Con una cuenta administradora, abre **Perfil → Rendimiento**. Recorre varios álbumes, vuelve a la misma vista y compara el contador de reutilizaciones, la transferencia ahorrada, la CPU y la memoria. Los contadores se reinician al reiniciar el contenedor. Puedes desactivar **Preparar el siguiente MP3** en **Ajustes de reproducción → Calidad** si necesitas reducir el uso de CPU.

En **Biblioteca → Canciones → Filtros** puedes combinar género, formato y año. **Cola** permite buscar y mezclar las canciones que faltan. En **Biblioteca → Listas**, abre una lista propia y pulsa **Editar lista** para cambiar su nombre o eliminarla. [Novedades de la versión](../README.md#biblioteca-cola-y-rendimiento).

**Biblioteca → Canciones** carga las siguientes pistas al desplazarte. **Aleatorio** incluye todas las coincidencias, aunque todavía no las veas. La cola web admite 3000 pistas y las listas guardadas, 300.

En **Ajustes de reproducción → Calidad** puedes elegir MP3 de 96, 160 o 256 kbps fuera de casa. Por defecto se conserva el original. FFmpeg viene instalado en la imagen. La conversión usa CPU y espacio temporal del contenedor. No requiere montar otra carpeta ni cambiar la plantilla. [Conexiones, consumo y límites](../README.md#biblioteca-y-calidad-por-conexión).

Si actualizas desde una versión anterior a la 1.3, el escáner volverá a leer las etiquetas para detectar ReplayGain. Puede tardar más de lo habitual según la cantidad de canciones. No hace falta borrar la base de datos ni iniciar otro escaneo.

Al actualizar desde una versión anterior a la 0.8.0, el primer escaneo vuelve a leer los FLAC para detectar etiquetas de género múltiples. Conserva las rutas. **Biblioteca → Listas** incluye cuatro listas inteligentes por cuenta y **Sin género** para revisar etiquetas. El historial de escuchas empieza en la 0.8.0 y se guarda en `/data`. La lista de olvidadas requiere 90 días sin escuchar una pista que ya se hubiera reproducido. Los clientes Subsonic deben enviar `scrobble` para que sus escuchas cuenten.

Si vienes de una versión anterior a la 0.6.0, sigue el apartado siguiente. Surko migra la base de datos, retira el antiguo `clave.txt` y asigna los favoritos, listas y dispositivos existentes al primer administrador. Los dispositivos se podrán conectar de nuevo cuando crees la cuenta. Para volver a una versión anterior, restaura también la copia previa de los datos con el contenedor detenido.

## Comprobar la versión y el icono

Abre [**Temas**](../docs/ondas.png) y mira la versión al pie. En **Ondas del logo y la pestaña**, selecciona **Animadas** para activar el movimiento aunque el sistema lo reduzca. La selección se guarda en el navegador. Algunos navegadores limitan la animación de la pestaña.

Si el panel sigue sin mostrar la versión, comprueba en la terminal de Unraid la imagen del contenedor en ejecución.

```bash
docker inspect -f '{{.Config.Image}} {{index .Config.Labels "org.opencontainers.image.version"}}' surko
```

Si la versión es anterior, revisa el campo **Repository** de la plantilla y actualiza el contenedor. Si coincide, abre Surko en una pestaña nueva y recarga con **Ctrl + F5**. Puedes comprobar el GIF añadiendo `/favicon.gif` a la dirección de Surko.

## Crear el primer administrador

En la terminal privada de Unraid, con el contenedor en marcha, ejecuta

```bash
docker exec surko surko setup
```

Si renombraste el contenedor, cambia el primer `surko` por ese nombre. Abre la interfaz web y pega el código en **Código de la consola**. Elige un usuario y una contraseña de al menos 12 caracteres. El código es de un solo uso, dura 15 minutos y se invalida al generar otro. Tras crear el administrador se cierra el registro inicial. No compartas el código ni lo guardes en la plantilla.

En **Perfil → Usuarios** puedes crear cuentas normales o de administrador y suspender o reactivar el acceso. En **Perfil → Seguridad** cada persona puede cambiar su contraseña y activar el segundo factor con una app TOTP. Guarda los ocho códigos de recuperación y mantén sincronizados los relojes del NAS y el móvil. Usa HTTPS para acceder desde el teléfono.

Si pierdes el acceso, prueba primero uno de los códigos de recuperación junto a tu contraseña. Como último recurso, en la terminal del NAS usa `docker exec surko surko recover USUARIO`, sustituyendo `USUARIO` por la cuenta. Abre **Recuperar acceso** y establece otra contraseña con el código temporal. Este proceso cierra sesiones, revoca los dispositivos de esa cuenta y desactiva el 2FA. Vuelve a configurarlo después.

## Escuchar con Surko 1.4

En **Ajustes de reproducción → Sonido** puedes elegir ReplayGain por pista o álbum y ajustar el ecualizador. En **General**, activa **Reproducción continua** para precargar la pista siguiente en el navegador. Si prefieres fundido, desactiva la reproducción continua. **Ahora suena → Audio** muestra el modo activo y la frecuencia de Web Audio cuando está disponible.

En **En línea**, la opción **Fotos y biografías** permite consultar Wikipedia y Wikimedia Commons al abrir un artista. Está desactivada inicialmente y requiere salida HTTPS desde el contenedor. [Consulta los detalles y límites](../README.md#audio-y-perfiles-en-la-13).

Abre **Biblioteca → Artistas** y elige un intérprete. Desde su página puedes ver los álbumes y tus escuchas, iniciar una radio o explorar artistas relacionados. En **Ahora suena**, el nombre del artista y el del álbum abren sus respectivas páginas.

Para añadir una foto, guarda `artist.jpg`, `artist.png` o `artist.webp` en la carpeta del artista desde el NAS y recarga la página. Surko busca también en la carpeta del álbum. El archivo debe pesar como máximo 8 MiB. Puedes conservar el montaje de música en solo lectura. [Ver ejemplos y límites](../README.md#artistas-y-álbumes).

Para cambiar de navegador, pausa la música y abre **Inicio → Retomar** en el otro con la misma cuenta. Elige **Reproducir aquí** o **Cargar en pausa**. Surko guarda la última cola web y la posición en `/data`. Los clientes Subsonic como ReChord mantienen su propia cola. [Más sobre el guardado y los archivos faltantes](../README.md#continúa-donde-lo-dejaste).

En Inicio, **Tu mix diario** alterna escuchas conocidas y descubrimientos. Abre **⋯ → Iniciar radio** en una canción para reemplazar la cola con una selección de la biblioteca. En **Cola → Editar** puedes mover y quitar pistas. Pulsa el icono de lista junto a **Editar** para conservar una copia de la cola como lista. El distintivo bajo el título muestra el formato del archivo original.

El mix y la radio se calculan localmente, sin claves ni servicios externos.

## Estadísticas por cuenta

Abre **Inicio** para ver las canciones más reproducidas y las recientes. **Tu experiencia musical** muestra los minutos de escucha web, las reproducciones y tus principales canción, artista y álbum. En pantallas pequeñas aparece como **Experiencia**. Los totales empiezan en la 0.9.0 y las fechas guardadas por las versiones 0.8.x se conservan en las escuchas recientes. Los avisos de escucha de clientes Subsonic suman reproducciones. El servidor no recibe la duración escuchada en esos clientes.

## Archivos faltantes

En Docker el reproductor utiliza la biblioteca de `/music`. La opción **Música local** queda en la demo HTML. Como administrador, pulsa **Perfil → Quitar archivos faltantes → Reescanear y quitar faltantes** para ver el resultado de la revisión. **Biblioteca → Escanear** y los escaneos automáticos también retiran las pistas ausentes al completar el recorrido.

Surko mantiene la música en solo lectura. Los favoritos, las listas y el historial vuelven a asociarse si la pista reaparece en la misma ruta. Si falla el recorrido de carpetas se cancela la limpieza. Si un volumen se muestra vacío, comprueba el montaje y vuelve a escanear después de restaurarlo.

## Teléfono y letras

Para vincular un teléfono abre **Perfil → Dispositivos → Añadir dispositivo**. En **ReChord Navi · clave API** usa la URL HTTPS final de Surko. En el móvil, abre **Fuentes → Navidrome**, escribe la URL primero, deja el usuario vacío y pega la clave API. Si tienes un proxy, debe permitir `POST /rest/*.view` sin redirecciones.

Elige **Subsonic / Navidrome** para los clientes que piden usuario y contraseña. Usa la dirección de Surko sin `/rest`. Por ejemplo, `http://IP-DE-UNRAID:4690` en una red privada si tu app admite HTTP. Usa HTTPS con tu proxy. Todos los métodos comparten el puerto de la web. Consulta la [guía para ReChord y Subsonic](https://github.com/diegoshock/surko#conectar-rechord-y-clientes-subsonic).

En **Letra**, pulsa **Activar letras en línea** si quieres usar LyricsPlus y LRCLIB. El contenedor necesita acceso saliente HTTPS a `lyricsplus.binimum.org` y `lrclib.net`. No hay que abrir puertos en el router. Consulta las [opciones de letras y privacidad](https://github.com/diegoshock/surko#letras-sincronizadas).

## Instalar con la plantilla XML

1. Elige una carpeta de música y una de datos independientes. El usuario 99, grupo 100, necesita leer la música y poder escribir en los datos. Si `/mnt/user/appdata/surko` aún no existe, puedes crearla desde la terminal de Unraid.

```bash
mkdir -m 700 /mnt/user/appdata/surko && chown 99:100 /mnt/user/appdata/surko
```

2. Descarga [surko.xml](https://raw.githubusercontent.com/diegoshock/surko/main/unraid/surko.xml) y guárdalo en `/boot/config/plugins/dockerMan/templates-user/my-surko.xml`. Puedes hacerlo desde la terminal con este comando. Si encuentras una plantilla anterior, revisa sus valores antes de actualizarla.

```bash
dir=/boot/config/plugins/dockerMan/templates-user
mkdir -p "$dir" && curl -fsSL https://raw.githubusercontent.com/diegoshock/surko/main/unraid/surko.xml -o "$dir/my-surko.xml.new" && mv -n "$dir/my-surko.xml.new" "$dir/my-surko.xml"
```

3. En **Docker → Add Container** selecciona **surko** entre las plantillas de usuario. Revisa las rutas, ajusta el puerto si hace falta y pulsa **Apply**. Si Docker indica que la descarga de GHCR requiere autorización, usa la instalación local descrita abajo.

| Parámetro | Valor inicial | Uso |
| --- | --- | --- |
| Imagen | `ghcr.io/diegoshock/surko:latest` | GitHub Container Registry |
| Puerto | `4690/tcp` | Interfaz web y API |
| Música | `/mnt/user/music` → `/music` | Solo lectura |
| Datos | `/mnt/user/appdata/surko` → `/data` | Catálogo, cuentas y dispositivos |
| `SURKO_SCAN_MINUTES` | `0` | Intervalo de escaneo opcional |

4. Abre la interfaz web, por ejemplo `http://IP-DE-UNRAID:4690/` en una red privada de confianza, y sigue [Crear el primer administrador](#crear-el-primer-administrador). Surko escanea al arrancar.

## Instalación local sin registro

Si descargaste el paquete **Surko-1.7.0-Unraid.zip**, puedes instalarlo sin acceder a GHCR. Elige este método o el anterior. Para el instalador automático deja que el script cree la carpeta de datos.

1. Descomprime el ZIP y copia la carpeta completa a un directorio privado del NAS, separado de tu música y de la futura carpeta de datos. Mantén juntos el script, la imagen, su identificador y las sumas de verificación.
2. En la terminal de Unraid, entra en esa carpeta. Usa una ruta real del servidor para tu biblioteca. Puedes empezar con la carpeta de un álbum. Si tu música está en `/mnt/user/music`, ejecuta lo siguiente.

```bash
bash instalar.sh "/mnt/user/music"
```

3. Sigue [Crear el primer administrador](#crear-el-primer-administrador) en la terminal de Unraid. Si el puerto 4690 está ocupado, por ejemplo por la demo, puedes instalar con `PUERTO=4691 bash instalar.sh "/mnt/user/music"` y abrir el 4691.
4. Busca un álbum, reproduce una pista FLAC o MP3 y salta a la mitad. Marca un favorito y recarga. Para sincronizar cambios posteriores, pulsa **Escanear**. Puedes activar el arranque automático de Surko desde la pestaña Docker de Unraid.

El instalador verifica el paquete, carga la imagen local y crea el contenedor `surko`. Utiliza el usuario 99 y grupo 100. Crea únicamente el directorio de datos `/mnt/user/appdata/surko` con permisos privados. Requiere que exista `/mnt/user/appdata`. Se detiene si encuentra una instalación anterior. No cambia los permisos de tu música ni toca Navidrome. La música debe ser legible por ese usuario y sus subcarpetas deben permitirle el paso. El puerto queda publicado en las interfaces del servidor. Comprueba que solo sea accesible en tu LAN.

## Alternativa desde Docker en Unraid

Si prefieres gestionar la configuración mediante plantilla, sigue este método en lugar del script. Carga la imagen desde la carpeta descomprimida con `docker load -i surko-1.7.0-amd64.tar.gz`. Prepara una carpeta de datos exclusiva para Surko, escribible por 99:100. Copia `surko-local.xml` como `/boot/config/plugins/dockerMan/templates-user/my-surko.xml` si no existe una plantilla con ese nombre. En **Docker → Add Container**, selecciona la plantilla de usuario y ajusta música, datos y puerto. La etiqueta `surko:1.7.0` es local. Si tu versión de DockerMan intenta descargarla desde Internet, usa el comando manual con la imagen cargada.

## Comando manual y reutilización de datos

Con la imagen ya cargada y los directorios disponibles, adapta la ruta de música y el puerto. Reutiliza únicamente datos de Surko. Evita abrir la misma base de datos en dos contenedores. Si ya existe un contenedor llamado surko, consérvalo y revisa su configuración antes de crear otro.

```bash
docker run -d --name surko --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  -p 4690:4690 \
  --mount type=bind,src=/mnt/user/music,dst=/music,readonly \
  --mount type=bind,src=/mnt/user/appdata/surko,dst=/data \
  surko:1.7.0
```

## Datos y diagnóstico

- `/music` se monta en solo lectura. Si ves cero pistas, revisa la ruta del host, la lectura del usuario 99 y el registro con `docker logs --tail 30 surko`. El registro puede mostrar nombres de archivos.
- `/data` contiene la base de datos, incluidos los secretos TOTP y de dispositivos. Protege esta carpeta y sus copias de seguridad. No la compartas por SMB ni la sitúes dentro de la música. Las sesiones web se invalidan al reiniciar el servidor.
- Escaneo al iniciar y manual. La variable opcional `SURKO_SCAN_MINUTES` permite programar un intervalo en minutos. El valor 0 desactiva la programación para evitar despertar discos por temporizadores.
- Para detener la prueba, usa **Docker → surko → Stop**. Los archivos de tu biblioteca permanecen intactos.
- Hay una biblioteca privada compartida, cuentas individuales y accesos por dispositivo. El audio web se sirve en calidad original o en MP3 según tus ajustes. La reproducción depende del navegador, en particular para ALAC. La API Subsonic permite lectura y descarga sin transcodificar.
- La plantilla y el instalador todavía requieren validación en un NAS Unraid real. Esta plantilla manual no implica que Surko ya esté en Community Apps.
