# Surko 0.5.0 para Unraid

Un solo contenedor Linux x86-64. Usa únicamente una red de confianza. HTTP no cifra la clave ni el audio. No expongas el puerto a Internet.

## Actualizar desde 0.3 o 0.4

Si usas `ghcr.io/diegoshock/surko:latest`, conserva la plantilla y ambos volúmenes. Antes de actualizar, puedes detener Surko y respaldar la carpeta de datos. En **Docker → Check for Updates** aplica la actualización de Surko. Si el repositorio está fijado a la etiqueta `0.3.0` o `0.4.0`, cámbiala a `0.5.0`. Recarga la página e inicia sesión con la misma clave. No necesitas reinstalar la plantilla ni cambiar permisos.

El primer escaneo tras actualizar vuelve a leer las etiquetas para incorporar canales, género y año. Puede tardar si la biblioteca es grande. Los archivos de música permanecen en solo lectura. Las siguientes pasadas vuelven a ser incrementales.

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
| Datos | `/mnt/user/appdata/surko` → `/data` | Catálogo, accesos, listas y clave |
| `SURKO_SCAN_MINUTES` | `0` | Intervalo de escaneo opcional |

4. Consulta la clave en una terminal privada. Abre `http://IP-DE-UNRAID:4690/`, pega la clave y entra en **Biblioteca**. Surko escanea al arrancar.

```bash
docker exec surko cat /data/clave.txt
```

## Instalación local sin registro

Si descargaste el paquete **Surko-0.5.0-Unraid.zip**, puedes instalarlo sin acceder a GHCR. Elige este método o el anterior. Para el instalador automático deja que el script cree la carpeta de datos.

1. Descomprime el ZIP y copia la carpeta completa a un directorio privado del NAS, separado de tu música y de la futura carpeta de datos. Mantén juntos el script, la imagen, su identificador y las sumas de verificación.
2. En la terminal de Unraid, entra en esa carpeta. Usa una ruta real del servidor para tu biblioteca. Puedes empezar con la carpeta de un álbum. Si tu música está en `/mnt/user/music`, ejecuta lo siguiente.

```bash
bash instalar.sh "/mnt/user/music"
```

3. Para consultar tu clave en la terminal privada del servidor, ejecuta lo siguiente. No compartas el resultado ni envíes capturas de la clave.

```bash
docker exec surko cat /data/clave.txt
```

4. Abre `http://IP-DE-UNRAID:4690/` desde tu red y pega la clave. Si el puerto 4690 está ocupado, por ejemplo por la demo, puedes instalar con `PUERTO=4691 bash instalar.sh "/mnt/user/music"` y abrir el 4691.
5. Busca un álbum, reproduce una pista FLAC o MP3 y salta a la mitad. Marca un favorito y recarga. Para sincronizar cambios posteriores, pulsa **Escanear**. Puedes activar el arranque automático de Surko desde la pestaña Docker de Unraid.

El instalador verifica el paquete, carga la imagen local y crea el contenedor `surko`. Utiliza el usuario 99 y grupo 100. Crea únicamente el directorio de datos `/mnt/user/appdata/surko` con permisos privados. Requiere que exista `/mnt/user/appdata`. Se detiene si encuentra una instalación anterior. No cambia los permisos de tu música ni toca Navidrome. La música debe ser legible por ese usuario y sus subcarpetas deben permitirle el paso. El puerto queda publicado en las interfaces del servidor. Comprueba que solo sea accesible en tu LAN.

## Alternativa desde Docker en Unraid

Si prefieres gestionar la configuración mediante plantilla, sigue este método en lugar del script. Carga la imagen desde la carpeta descomprimida con `docker load -i surko-0.5.0-amd64.tar.gz`. Prepara una carpeta de datos exclusiva para Surko, escribible por 99:100. Copia `surko-local.xml` como `/boot/config/plugins/dockerMan/templates-user/my-surko.xml` si no existe una plantilla con ese nombre. En **Docker → Add Container**, selecciona la plantilla de usuario y ajusta música, datos y puerto. La etiqueta `surko:0.5.0` es local. Si tu versión de DockerMan intenta descargarla desde Internet, usa el comando manual con la imagen cargada.

## Comando manual y reutilización de datos

Con la imagen ya cargada y los directorios disponibles, adapta la ruta de música y el puerto. Reutiliza únicamente datos de Surko. Evita abrir la misma base de datos en dos contenedores. Si ya existe un contenedor llamado surko, consérvalo y revisa su configuración antes de crear otro.

```bash
docker run -d --name surko --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  -p 4690:4690 \
  --mount type=bind,src=/mnt/user/music,dst=/music,readonly \
  --mount type=bind,src=/mnt/user/appdata/surko,dst=/data \
  surko:0.5.0
```

## Datos y diagnóstico

- `/music` se monta en solo lectura. Si ves cero pistas, revisa la ruta del host, la lectura del usuario 99 y el registro con `docker logs --tail 30 surko`. El registro puede mostrar nombres de archivos.
- `/data` contiene la base SQLite y `clave.txt`. No compartas ese directorio por SMB ni lo sitúes dentro de la música. Para una copia consistente, detén el contenedor y guarda el directorio completo. Los favoritos permanecen al reiniciar. Las sesiones se invalidan y puedes volver a entrar con la misma clave.
- Para cambiar la clave, detén Surko, mueve `clave.txt` a un lugar privado fuera de la carpeta de datos y vuelve a iniciar. Se genera una clave nueva. Los accesos de dispositivos anteriores dejan de funcionar. Revócalos y crea otros desde el perfil.
- Escaneo al iniciar y manual. La variable opcional `SURKO_SCAN_MINUTES` permite programar un intervalo en minutos. El valor 0 desactiva la programación para evitar despertar discos por temporizadores.
- Para detener la prueba, usa **Docker → surko → Stop**. Los archivos de tu biblioteca permanecen intactos.
- Hay una biblioteca privada compartida, una clave web y accesos por dispositivo. Esta versión sirve los originales. La reproducción depende del navegador, en particular para ALAC. La API Subsonic permite lectura y descarga sin transcodificar. La cola web reproduce la página elegida con un máximo de 60 pistas.
- La plantilla y el instalador todavía requieren validación en un NAS Unraid real. Esta plantilla manual no implica que Surko ya esté en Community Apps.
