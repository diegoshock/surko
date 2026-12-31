# <img src="web/favicon.gif" width="32" height="32" alt=""> Surko

Tu música de Unraid en el navegador. Un solo contenedor sirve la biblioteca, la API en Rust y el reproductor web en español. Los archivos de música se montan en solo lectura. No necesitas Docker Compose.

[**Surko Desktop para Windows x64**](desktop/README.md) · [Descargar la aplicación](https://github.com/diegoshock/surko/releases/tag/desktop-v1.1.0)

[Instalación en Unraid](unraid/LEEME.md) · [Plantilla XML](https://raw.githubusercontent.com/diegoshock/surko/main/unraid/surko.xml) · [Plan del proyecto](PLAN.md)

![Surko Web con la portada y letra de demostración de Donde cae el sol](docs/surko-web.png)

[Ver la vista web para teléfono](docs/surko-phone.png)

## Surko Web 1.7.0

### Letras de tu colección

Surko Web lee las letras incrustadas en los archivos de música. En **Letra** puedes ver si proceden de un archivo LRC, ELRC o de las etiquetas del audio. Las letras sin tiempos se leen con desplazamiento manual. [Cómo funciona y qué formatos admite](#letras-sincronizadas).

### Carátulas y rendimiento

Las filas de canciones usan imágenes de hasta 96 px y las cuadrículas de álbumes y artistas, de hasta 384 px. Surko conserva la proporción y la transparencia. El reproductor, la ampliación y los clientes Subsonic conservan la portada original. Funciona con imágenes de carpeta y carátulas incrustadas en los archivos de música.

- **Actualizar una imagen**. Reemplaza la portada o la foto y pulsa **Biblioteca → Escanear**. La web vuelve a solicitar las imágenes al terminar el escaneo, incluso si la canción sigue sonando.
- **Medir la transferencia**. Abre [**Perfil → Rendimiento**](docs/rendimiento.png) como administrador. **Carátulas** compara el tamaño de cada miniatura entregada con el de su original. La estimación excluye audio, cabeceras y solicitudes de tamaño completo. Los contadores abarcan todas las cuentas desde el arranque.
- **Consumo en el NAS**. Surko prepara las miniaturas de una en una al solicitarlas. Guarda en memoria hasta 1536 imágenes o 24 MiB de datos de imagen. La primera visita requiere CPU para reducir las portadas. Este límite de caché es independiente de la memoria temporal para decodificar y de la memoria total del proceso. La caché se vacía al reiniciar y no escribe en la biblioteca.
- **Límites**. Se admiten JPEG, PNG y WebP de hasta 8 MiB. Para generar miniaturas se admiten hasta 8192 píxeles por lado, 20 megapíxeles y 96 MiB de píxeles decodificados. Si falla la conversión se usa la ilustración predeterminada y se registra el error en el panel.


### Inicio y letras en Windows

Surko Desktop 1.1.0 comparte el mix diario, la actividad y el punto de escucha de tu cuenta con la web. Usa el contenedor 1.5.1 o posterior y conserva tu dispositivo Subsonic. El modo automático de letras busca primero archivos locales. Activa la búsqueda en línea en Windows si quieres que tu servidor consulte LyricsPlus y LRCLIB.

### Biblioteca, cola y rendimiento

- **Biblioteca → Canciones → Filtros** combina género, formato y año con búsqueda y favoritos. Reconoce varias etiquetas de género en una pista. Para revisar tus FLAC sin etiquetar, elige **FLAC** y **Sin género**. Ordena por título, artista, álbum, fecha de incorporación, año o duración. **Restablecer** quita estos filtros y recupera el orden original.
- **Ahora suena → Cola** permite buscar sin alterar el orden, saltar a la pista actual y mezclar las siguientes. La mezcla conserva la canción en curso y todas las anteriores. Las flechas de edición mueven pistas en la cola completa. Guardar como lista conserva toda la cola aunque estés buscando.
- **Biblioteca → Listas → una lista propia → Editar lista** permite cambiar el nombre o confirmar la eliminación. Conserva los archivos, la cola actual y las listas de otras cuentas. Las listas inteligentes son automáticas.
- **Ajustes de reproducción → Calidad → Preparar el siguiente MP3** adelanta la conversión en el servidor antes del cambio de pista. Se activa por defecto al elegir MP3. Puedes desactivarla si prefieres ahorrar CPU. Solo intenta preparar una pista si el conversor está libre. La preparación devuelve una respuesta sin audio. La pista empieza a transferirse al reproducirla o al comenzar el fundido.
- **Biblioteca → Ver detalles** muestra al administrador las primeras diez rutas omitidas y qué revisar. Las demás cuentas solo reciben los totales. El informe se renueva con cada escaneo.
- **Perfil → Rendimiento** muestra al administrador la versión, memoria residente de Surko, tiempos de CPU, uso de FFmpeg y caché de MP3. El panel consulta los datos cada cinco segundos mientras está abierto. Los tiempos se acumulan desde el arranque. La CPU de los procesos hijos se incluye cuando terminan. Para consultar el total del contenedor en tiempo real, usa `docker stats surko`.
- **Atajos de teclado** fuera de formularios y diálogos. **K** reproduce o pausa, **J / L** saltan diez segundos, **P / N** cambian de pista y **M** silencia o restaura el sonido. El volumen se recuerda por cuenta y navegador. Los controles multimedia del sistema muestran el progreso y permiten saltos de tiempo cuando el navegador lo admite.

[Ver filtros en escritorio](docs/filtros.png) · [Filtros en móvil](docs/filtros-movil.png) · [Cola](docs/cola-nueva.png) · [Rendimiento](docs/rendimiento.png)

En **Ahora suena**, la [barra inferior del escritorio](docs/barra-artista.png) muestra la carátula y el artista. Pulsa ahí para abrir su ficha. El formato y la calidad se consultan en el distintivo bajo el título. En las demás vistas, el minirreproductor mantiene el título, el artista y la carátula.

### Biblioteca y calidad por conexión

En **Biblioteca → Canciones** desplázate hacia abajo. La web carga bloques de 60 pistas antes de llegar al final y mantiene la posición al volver hacia arriba. Para bibliotecas y colas largas, solo conserva en pantalla las filas visibles y una zona de margen. Usa el buscador de Surko para buscar en todo el catálogo. El contador muestra cuántas has cargado. Si falla la red, pulsa **Reintentar**. También puedes usar **Cargar más** con el teclado.

**Aleatorio** elige entre todas las coincidencias del servidor, incluso si solo has visto las primeras 60. Sin filtros participa toda la biblioteca. Con una búsqueda, favoritos o una lista, se respeta la selección. **Reproducir** conserva el orden. Cada cola web admite hasta 3000 canciones. Si hay más, Aleatorio toma una muestra nueva sin repetir pistas de todo el conjunto. Las listas guardadas mantienen el límite de 300.

En **Ajustes de reproducción → Calidad** puedes mantener el original en casa y reducir el consumo fuera. El ajuste inicial es Original en ambas conexiones. La elección se guarda por cuenta en este navegador. **Ahora suena → Audio** distingue el formato del archivo de la transferencia.

| Perfil fuera de casa | Datos de audio aproximados por hora |
| --- | --- |
| MP3 a 96 kbps | 43 MB |
| MP3 a 160 kbps | 72 MB |
| MP3 a 256 kbps | 115 MB |

[Ver el selector de calidad](docs/calidad.png) · [Vista móvil](docs/calidad-movil.png)

- **Automática** trata como local una IP privada, localhost o un nombre terminado en `.local` o `.lan`. Si el navegador indica red móvil o ahorro de datos, usa el perfil externo. En una VPN o con un dominio propio puedes forzar **En casa** o **Fuera de casa**. Esta estimación solo cambia la calidad de audio.
- **MP3** prepara la pista completa en el NAS antes de empezar. La primera escucha puede tardar unos segundos. Permite buscar por tiempo y usar el fundido. La reproducción continua en memoria se suspende hasta volver a Original. Si falla la conversión, puedes reintentar o elegir Original. Los archivos que ya tenían menos bitrate podrían consumir más al convertirlos.
- **Recursos**. FFmpeg convierte una pista a la vez a estéreo de 44,1 kHz, con un máximo de 45 segundos de conversión y 15 segundos de espera para obtener turno. La caché conserva cuatro archivos temporales de menos de 32 MiB cada uno en el volumen `/data`. Al crearlos se desvinculan del directorio para que no se incluyan en copias de seguridad. Se liberan al salir de la caché y terminar las lecturas. El montaje de música sigue en solo lectura. Subsonic y ReChord reciben el original.
- **Medición de referencia**. Convertir cuatro minutos de señal de prueba FLAC estéreo de 24 bits a 48 kHz en el entorno de desarrollo (AMD EPYC 9V74, FFmpeg 7.1.5) consumió 2,58 segundos de CPU a 160 kbps y produjo 4,8 MB. El tiempo real depende del NAS y del archivo.

### Audio y perfiles en la 1.3

Abre **Ajustes de reproducción** con el icono de deslizadores. La web guarda las preferencias de sonido por cuenta en este navegador. Si actualizas desde una versión anterior a la 1.3, el primer escaneo vuelve a leer las etiquetas de la biblioteca una sola vez. Los originales se mantienen en solo lectura.

- **General → Reproducción continua** prepara dos pistas en memoria y programa la segunda en el reloj de Web Audio justo donde termina la primera. Al activarla se suspende el fundido. Al desactivarla se recupera su valor anterior. Usa más memoria y datos, especialmente al saltar entre canciones.
- **Sonido → ReplayGain** permite normalizar por pista o por álbum. Si falta la ganancia del álbum se usa la de pista. Si ambas faltan se conserva el nivel. Surko lee `REPLAYGAIN_TRACK_GAIN`, `REPLAYGAIN_ALBUM_GAIN` y los picos `REPLAYGAIN_TRACK_PEAK` y `REPLAYGAIN_ALBUM_PEAK`. Limita el aumento al margen del pico y evita amplificar si falta el pico correspondiente.
- **Sonido → Ecualizador** ofrece seis bandas de 60 Hz a 12 kHz, con ajustes de ±9 dB. Puedes elegir Cálido, Voces, Rock o Electrónica, ajustar cada banda y volver a Plano. Se reserva margen según la banda con mayor realce.
- **Ahora suena → Audio** distingue el archivo original, la transferencia y el procesamiento. Con Web Audio activo muestra la frecuencia de muestreo del contexto. La frecuencia física y la profundidad de bits del DAC quedan sin verificar.
- **En línea → Fotos y biografías** permite que el servidor consulte el nombre del artista al abrir su ficha. Está desactivado inicialmente. Surko busca un artículo musical del mismo nombre en Wikipedia en español y después en inglés. Si no hay foto local, intenta obtener la miniatura desde Wikimedia Commons. La ficha incluye enlaces al artículo y a los créditos de la imagen. Las coincidencias pueden ser incompletas o ambiguas. No se modifican archivos del NAS.

Al volver de una ficha, Surko conserva la cuadrícula de artistas y sus imágenes cargadas. En la primera visita, cada retrato tiene espacio reservado y muestra una inicial hasta que llega la foto o la portada.

![Ecualizador de seis bandas en Surko Web](docs/ecualizador.png)

[Ecualizador en el teléfono](docs/ecualizador-movil.png) · [Información de audio](docs/audio.png)

**Límites de la reproducción continua.** Se admite audio mono o estéreo de hasta 64 MiB por archivo y 96 MiB estimados de PCM por pista. Si se excede un límite, el navegador no puede decodificar la pista o la siguiente no llega a tiempo, se usa la reproducción nativa y puede haber una pausa. Los silencios grabados en el archivo se conservan. Las pruebas comparan las muestras de una unión FLAC en Chromium. El resultado depende del formato, navegador, memoria y red.

### Artistas y álbumes

Abre **Biblioteca → Artistas** o pulsa el nombre del artista en **Ahora suena**. Encontrarás su discografía, sus géneros principales y las cinco canciones que más has escuchado de ese artista. Si todavía no hay reproducciones registradas, verás **Para empezar**. Usa **Volver** para regresar a la selección anterior.

![Página de artista con una discografía de prueba](docs/artista.png)

- **Radio de artista** crea una cola nueva de hasta 30 pistas. Empieza por el artista elegido y alterna su música con otros intérpretes que compartan algún género. Da prioridad a canciones que llevan tiempo sin sonar. Si faltan géneros coincidentes, usa la música del propio artista.
- **Artistas relacionados** muestra hasta ocho nombres de tu biblioteca según los géneros compartidos y los intérpretes presentes en los álbumes del artista. Los cálculos se hacen en el servidor con las etiquetas del catálogo. Los nombres se respetan tal como están escritos, incluidos los créditos conjuntos.
- **Álbumes** se agrupan por título y artista del álbum. Si hay varios discos, Surko ordena por disco y número de pista. La ficha incluye los intérpretes por canción, año y géneros disponibles, duración y calidad de los archivos. En **Recién añadidos**, pulsar una portada abre la ficha. Cada página del álbum muestra hasta 300 canciones. Los botones de reproducción de la ficha utilizan la selección completa con el límite de la cola web.
- **Fotos locales** se pueden guardar como `artist.jpg`, `artist.jpeg`, `artist.png` o `artist.webp` de hasta 8 MiB en la carpeta del álbum o un nivel más arriba. Por ejemplo, usa `/music/Vera Norte/artist.jpg` junto a la carpeta `/music/Vera Norte/A contraluz/`. Si no hay foto, Surko muestra una portada. Los fondos toman sus colores de las carátulas.

[Artista en el teléfono](docs/artista-movil.png) · [Álbum en el teléfono](docs/album-movil.png)

### Continúa donde lo dejaste

1. Reproduce música en la web y haz una pausa. Abre Surko con la misma cuenta en otro navegador o recarga la página.
2. En **Inicio → Continúa donde lo dejaste**, pulsa **Retomar**. Revisa la canción, la posición y el número de pista en la [pantalla de confirmación](docs/continuar-movil.png).
3. Elige **Reproducir aquí** o **Cargar en pausa**. Ambas opciones abren la cola recuperada en esta pestaña. Cerrar la ventana conserva tu selección actual.

![Punto de escucha en Inicio con canciones de prueba](docs/retomar.png)

Surko guarda un punto de escucha por cuenta en la base de datos de `/data`. Incluye hasta 3000 pistas en orden, la canción seleccionada y su posición. Se actualiza aproximadamente cada 10 segundos durante la reproducción, al pausar, saltar a otro momento o editar la cola. Si se pierde la conexión o el navegador se cierra de golpe, puede faltar el último tramo.

Al retomar, el otro navegador puede seguir sonando. Sus guardados automáticos ya no sustituyen los de esta pestaña. Si vuelves a iniciar una reproducción o editar la cola allí, ese navegador volverá a guardar tu posición. Esta función cubre la web del servidor. ReChord y otros clientes Subsonic conservan su propia cola.

Si tras un escaneo faltan archivos, Surko los omite y te avisa al retomar. Si falta la canción activa, la siguiente disponible empieza desde cero. Si no queda ninguna después, se elige la última disponible. Si faltan todas, se oculta la tarjeta.

### Una sesión de escucha con tu propia biblioteca

1. En [**Inicio**](docs/diario.png) pulsa **Tu mix diario** para escuchar una selección de tu cuenta o ábrela desde **Biblioteca → Listas** para revisar las pistas.
2. En [**Biblioteca → ⋯**](docs/opciones.png) o **Ahora suena → ⋯**, elige **Iniciar radio**. La canción elegida encabeza una cola nueva de hasta 30 pistas. Si ya está sonando, conserva su posición. Se desactiva la repetición de una sola pista. Surko busca primero géneros compartidos, después el mismo artista y completa con otros temas. Dentro de cada grupo alterna artistas y favorece pistas sin escuchas o que llevan más tiempo sin sonar. Todo se calcula en tu servidor.
3. En el menú de una canción en Biblioteca, **Reproducir después** la coloca tras la actual. **Añadir a la cola** la agrega al final. Si ya está en la cola, se mueve sin duplicarse. Con la cola vacía, la primera canción queda en pausa.
4. En [**Cola → Editar**](docs/editar-cola.png) usa las flechas para cambiar el orden y la X para quitar pistas. La canción actual se puede mover y sigue reproduciéndose. Usa **Guardar cola como lista** para conservar hasta 300 pistas, incluidas las que ya sonaron. La lista se conserva aunque inicies otra selección.
5. Pulsa la etiqueta de formato bajo el título para abrir **Audio**. La marca **Hi-Res** aparece en archivos FLAC con al menos 24 bits y frecuencia superior a 48 kHz. Estos valores describen el archivo original. La salida depende del navegador y del dispositivo.

![Cola de una radio de Surko con canciones de prueba](docs/cola.png)

### Apariencia y navegación

En [**Temas → Cristal de los menús**](docs/cristal-temas.png) elige **Claro** para ver más del fondo, **Mate** para recuperar el desenfoque anterior o **Sólido** para ocultar el fondo. Surko usa Claro por defecto y recuerda tu elección en este navegador. Si el sistema pide reducir la transparencia o el navegador no admite el desenfoque, verás un aviso en lugar del selector y los menús serán sólidos.

[Perfil en Claro](docs/cristal.png) · [Ajustes en móvil](docs/ajustes-movil.png). El efecto cambia con la portada y con la zona de la pantalla que queda detrás del panel. En el reproductor, Claro ajusta el brillo del fondo para que puedas leer los controles sobre carátulas claras y oscuras.

| Mate | Claro |
| --- | --- |
| ![Perfil con el desenfoque anterior](docs/cristal-mate.png) | ![Perfil con menos desenfoque](docs/cristal-claro.png) |

La comparación muestra la misma vista de escritorio con una portada de prueba oscura y el tema rojo crimson. La navegación, las pestañas y los paneles respetan la preferencia del sistema para reducir el movimiento.

En [**Temas → Ondas del logo y la pestaña**](docs/ondas.png) puedes previsualizar las ondas y elegir **Sistema**, **Animadas** o **Fijas**. La opción predeterminada respeta la preferencia de reducir movimiento. El ajuste se guarda en este navegador y se aplica también a la pantalla de acceso. Las ondas siguen un ciclo independiente del audio. Algunos navegadores muestran un icono fijo o limitan la animación de las pestañas en segundo plano.

Inicio, biblioteca y reproductor aprovechan el ancho de la ventana, incluso en monitores ultrapanorámicos. En teléfonos, los controles de navegación pasan al pie y la letra ocupa el centro. Pulsa la carátula para ampliarla.

Escribe junto al logo de Surko para buscar canciones, álbumes o artistas. En [**Biblioteca**](docs/busqueda.png), la consulta pasa al buscador ancho bajo las categorías. En teléfonos pequeños, toca la lupa junto al logo para escribir.

**Inicio** muestra **Las más reproducidas**, **Reproducidas recientemente** y los álbumes **Recién añadidos**. Las dos primeras secciones incluyen hasta seis canciones distintas por cuenta. Pulsa una canción para reproducirla desde esa selección.

**Tu experiencia musical** muestra los minutos escuchados en la web y Surko Desktop 1.1 o posterior, el total de reproducciones y la canción, el artista y el álbum con más reproducciones. En pantallas pequeñas el botón se llama **Experiencia**. Se suman las reproducciones de cada artista y las de cada álbum según su título y artista del álbum. En caso de empate se prioriza la escucha más reciente. La portada de un grupo corresponde a la última pista escuchada de ese grupo.

[Inicio](docs/inicio.png) · [Tu experiencia musical](docs/experiencia.png) · [Experiencia en móvil](docs/experiencia-movil.png). Las capturas utilizan una biblioteca de prueba y cifras simuladas.

Desde **Biblioteca** puedes explorar artistas, álbumes y pistas, reproducir en orden o en aleatorio y filtrar los favoritos. Usa el menú de la canción para crear una lista o cambiar su contenido. Si quitas la última pista de una lista, la lista desaparece.

**Temas** se abre con la paleta de la barra superior. Elige negro, rojo crimson, azul eléctrico, verde teal, dorado o morado. La opción inicial **Según la portada** sigue los colores de cada álbum. Surko guarda la elección en tu cuenta. En la demo HTML se guarda en el navegador.

**Biblioteca → Listas → Crear lista** genera una selección de hasta 60 pistas de toda la biblioteca del servidor. Puedes filtrar por género, incluir solo tus favoritos o elegir **Sin género** para las pistas sin etiqueta. **Variar artistas** elige una canción de cada artista antes de repetir. Revisa la duración, quita pistas o pulsa **Volver a mezclar**. Al guardar, la lista conserva ese orden y se puede editar como cualquier otra. Si añades música al NAS, las listas guardadas se mantienen tal como las dejaste.

[Ver temas](docs/temas.png) · [Ver el creador de listas](docs/mezclas.png)

[**Transición entre portadas**](docs/transicion.gif). Al cambiar de pista, Surko conserva la imagen anterior hasta que la siguiente esté lista. Las portadas se funden con un reflejo de cristal y los controles responden a cada pulsación con un brillo breve. Si falta una portada se usa una ilustración local. La opción de reducir movimiento del sistema desactiva estas animaciones.

**Ahora suena** muestra la portada y la letra sincronizada. Pulsa un verso para saltar a esa parte de la canción. El botón de sincronización permite adelantar o retrasar la letra hasta cuatro segundos. Junto a la letra encontrarás la cola y los datos de audio. Los ajustes incluyen fundido de 0 a 12 segundos, velocidad de 0,5 a 2× y temporizador. Los controles multimedia del sistema dependen del navegador.

## Listas inteligentes

En **Biblioteca → Listas** aparecen cuatro selecciones por cuenta. Se calculan al abrirlas y se mantienen separadas de las listas guardadas manualmente.

| Lista | Selección |
| --- | --- |
| Tu mix diario | Hasta 30 pistas por cuenta. Alterna favoritas o canciones escuchadas antes de hoy con descubrimientos. Si falta uno de los grupos, utiliza el otro. Cambia cada día a las 00:00 UTC y puede variar si cambias los favoritos o la biblioteca. |
| Descubrimientos semanales | Hasta 30 pistas de la biblioteca sin escuchas registradas antes del lunes a las 00:00 UTC. Escuchar una pista durante la semana la mantiene en esa selección hasta el lunes siguiente. |
| Olvidadas hace meses | Pistas que escuchaste por última vez hace al menos 90 días, empezando por las más antiguas. |
| Tus favoritas de los 2000 | Favoritas con año entre 2000 y 2009, según las etiquetas. |

[Vista de escritorio](docs/inteligentes.png) · [Vista de móvil](docs/inteligentes-movil.png) · [Cómo corregir géneros en tus FLAC](docs/generos.md)

Desde la 0.8.0 Surko recuerda las fechas de primera y última escucha por pista y cuenta. La 0.9.0 conserva esas fechas para los temas recientes e inicia los contadores de tiempo y reproducciones en cero. Los totales se guardan en la base de datos local y se acumulan sin límite de periodo.

El tiempo mide la reproducción efectiva en la web y Surko Desktop 1.1 o posterior, incluidas las escuchas parciales. Excluye pausas, saltos y esperas por carga, y el fundido cuenta una sola vez. Se envía en intervalos de unos 15 segundos y al pausar o cambiar de pista. Si se pierde la conexión puede perderse el último intervalo. Los avisos Subsonic suman reproducciones, pero no indican minutos escuchados.

La web cuenta una escucha tras reproducir 30 segundos o la mitad del tema, lo que ocurra primero. Los saltos no suman tiempo. Los clientes Subsonic pueden enviar escuchas mediante `scrobble`. Las descargas y solicitudes de audio por sí solas no cuentan.

En **Biblioteca → Listas → Sin género** puedes revisar las pistas sin etiqueta. **Audio** muestra el género y el año. Al actualizar desde una versión anterior a la 0.8.0 se vuelven a leer los FLAC una vez para reconocer varios campos `GENRE`.

## Cuentas y segundo factor

[Ver la pantalla de acceso](docs/acceso.png) · [Ver el menú del perfil](docs/perfil.png)

Si ya usas la 0.6.0 o una versión posterior, conserva la plantilla y los volúmenes de Unraid. Tras actualizar, inicia sesión con tu cuenta habitual y salta al paso 3.

1. Al actualizar desde una versión anterior a la 0.6.0, respalda `/data` con Surko detenido. La migración asigna los favoritos, listas y dispositivos anteriores al primer administrador y retira el archivo de acceso compartido. Conserva el archivo hasta que la migración termine para mantener las credenciales de los dispositivos.
2. Con el contenedor en marcha, ejecuta `docker exec surko surko setup` en la terminal de Unraid. Pega el código en la web y crea tu administrador. El código dura 15 minutos y se usa una vez. Si ejecutas el binario directamente, usa `surko setup` con el mismo `SURKO_DATA`.
3. En **Perfil → Usuarios → Añadir usuario**, crea cuentas que comparten la biblioteca musical. Las listas, favoritos y accesos de dispositivos pertenecen a cada cuenta. Solo los administradores pueden gestionar usuarios y escanear la biblioteca. Suspender una cuenta cierra sus sesiones e impide nuevas solicitudes de sus dispositivos hasta reactivarla.
4. En **Perfil → Seguridad → Activar 2FA**, escanea el QR con una app TOTP o escribe la clave manual. Confirma con tu contraseña y el código de seis dígitos. Guarda los ocho códigos de recuperación fuera del servidor. Cada código se puede usar una sola vez. Cada usuario decide si activa el 2FA para la web. Los dispositivos Subsonic utilizan sus propias credenciales revocables.

Las contraseñas requieren al menos 12 caracteres y se almacenan como hashes Argon2id con sal individual. El QR se genera en Surko. Si pierdes el teléfono, usa un código de recuperación junto a tu contraseña. Si perdiste ambos, consulta la [recuperación desde Unraid](unraid/LEEME.md#crear-el-primer-administrador).

## Conectar ReChord y clientes Subsonic

### ReChord Navi con cabeceras personalizadas

1. Conserva los datos de tu servidor anterior. Al cambiar la URL en ReChord Navi se borran las claves del formulario. La app asocia las canciones a cada servidor y cuenta.
2. En la web de Surko abre **Perfil → Dispositivos → Añadir dispositivo** y elige **ReChord Navi · clave API**. Escribe un nombre y la URL HTTPS final de Surko, por ejemplo `https://musica.example.org`, sin `/rest`. Pulsa **Crear acceso**. La clave API se muestra una sola vez.
3. En ReChord abre **Fuentes → Navidrome**. Introduce primero la URL, deja **Usuario** vacío y pega la clave en **Contraseña o clave API**. Si usas Cloudflare Access, completa sus dos campos en ReChord con un token válido para el dominio de Surko. Añade ahí las demás cabeceras que necesite tu proxy.
4. Abre **Biblioteca → Navidrome** y selecciona una pista del nuevo servidor. Verifica que aparezca la portada y que puedas avanzar y descargar el original. La sección conserva el nombre Navidrome aunque esté conectada a Surko.

Esta variante requiere HTTPS y rechaza las redirecciones y las páginas HTML de acceso. El proxy debe aceptar `POST /rest/*.view` con cuerpo de formulario, incluidas las solicitudes de portadas y audio. Conserva `Range` y `Content-Range` para los saltos de reproducción. El proxy verifica sus propias cabeceras. Surko valida la clave API o la contraseña del dispositivo.

### Otros métodos de conexión

**Usuario y contraseña.** Elige **Subsonic / Navidrome**, usa la URL raíz de Surko y pulsa **Crear acceso**. Copia **Servidor**, **Usuario** y **Contraseña** al cliente antes de pulsar **Listo**. ReChord Navi también admite este método con HTTPS.

[Ver el formulario de conexión](docs/dispositivo.png)

**Alcance de la API.** Surko ofrece un subconjunto de Subsonic 1.16.1, con las extensiones OpenSubsonic `formPost`, `apiKeyAuthentication` y `songLyrics` v1. Admite GET y POST de formulario, JSON y XML, métodos con o sin `.view`, autenticación por clave API o por token y sal, y la opción heredada de contraseña. Permite buscar y recorrer el catálogo por páginas, consultar favoritos y listas, obtener portadas, reproducir y descargar originales. Las listas y los favoritos se modifican desde la web. El mix diario se ofrece como `smart-daily` en `getPlaylists` y `getPlaylist`. Con un ID de canción, `getSimilarSongs2` devuelve coincidencias de género o artista. `getLyricsBySongId` entrega las letras locales por línea sin consultar proveedores externos. Cada app decide qué funciones usa. La integración Navidrome de ReChord Navi 1.21.1 consulta el catálogo y el audio. En la integración revisada no se encontraron solicitudes de letras, listas ni registro de escuchas a Surko.

**Extensión para Desktop.** Con `c=SurkoDesktop`, el ping autenticado anuncia `surkoDesktop: 1`. El formulario POST a `/rest/surkoDesktop.view` admite las acciones `activity`, `elapsed`, `resume`, `save` y `lyrics`. Cada dispositivo Subsonic autorizado puede consultar la actividad de su cuenta, registrar minutos y guardar o recuperar su cola. Las consultas de letras usan el ID de una pista de la biblioteca y una fuente concreta. Solo se contacta con un proveedor externo cuando el cliente lo pide expresamente. El cliente de Windows requiere activar esa opción. Revoca los dispositivos que ya no uses.

**ReChord con fuentes de complemento.** Si tu versión solo ofrece añadir una URL de fuente, elige **ReChord · URL de complemento** y usa una dirección HTTPS válida. Copia la URL privada en **Fuentes**. El complemento permite buscar y reproducir. Sus enlaces de audio y portada duran seis horas. El manifiesto contiene una credencial permanente hasta que la revoques.

**Seguridad.** Cada dispositivo autorizado puede leer la biblioteca. Si pierdes el acceso o el teléfono, revócalo en **Dispositivos**. Se bloquearán nuevas peticiones, incluidas las que usen enlaces temporales. Los archivos ya descargados permanecen en el dispositivo. Reiniciar Surko conserva los accesos. Puedes revocarlos por separado. La recuperación de la cuenta desde la consola los invalida todos para ese usuario. Usa HTTPS o una red privada de confianza y evita registrar URL completas, parámetros o cabeceras privadas en el proxy.

## Letras sincronizadas

1. Reproduce una canción de **Biblioteca** y abre **Letra**. Surko busca el primer archivo de texto válido y no vacío con la misma ruta base, primero `.elrc` y después `.lrc`. Si no hay ninguno, lee las etiquetas del audio. La web muestra **ELRC local**, **LRC local** o **Incrustada**.
   - En un FLAC puedes usar `LYRICS`, `SYNCEDLYRICS` o `UNSYNCEDLYRICS`. Si hay varias letras incrustadas, se prefiere el texto con marcas de tiempo. También se leen campos de texto reconocidos por Lofty, como los de Ogg y M4A. El límite es de 256 KiB por letra. Las tramas binarias SYLT de ID3 quedan fuera de esta versión.
   - El texto LRC permite seguir líneas y el LRC mejorado admite marcas por palabra. Si solo hay texto, verás **Sin sincronizar** y podrás desplazarte libremente. Surko lee las etiquetas bajo demanda sin modificar los archivos. Pulsa **Biblioteca → Escanear** para refrescar una letra cambiada.
2. Si falta la letra local, pulsa **Activar letras en línea** una vez por usuario y navegador. También puedes activar o desactivar **Buscar letras en línea** en los ajustes de reproducción. No necesitas registrarte ni añadir claves en Unraid.
3. En modo automático, una letra local, incluso sin tiempos, tiene prioridad. Si falta y habilitaste la búsqueda en línea, Surko consulta LyricsPlus y luego LRCLIB. Puedes elegir una fuente en línea manualmente para buscar una versión sincronizada. El selector junto al control de sincronización permite cambiar la fuente de una canción. El navegador recuerda esa elección y el desfase de cada pista.
4. Si la voz comienza después de una introducción, verás una cuenta atrás. Puedes saltar al primer verso o esperar. El resaltado por palabra requiere marcas por palabra o sílaba. Cuando la fuente solo incluye tiempos de línea se ilumina el verso completo.

La consulta en línea es opcional. El NAS envía el título y el artista a [LyricsPlus](https://lyricsplus.binimum.org/) y, si se necesita, a [LRCLIB](https://lrclib.net/docs). LyricsPlus recibe también la duración. Las consultas pueden mostrar la dirección IP pública del servidor a estos servicios. No se envían el audio, las rutas ni la clave del servidor. Los resultados se conservan en memoria durante una hora como máximo, hasta 64 entradas. **Música local** abre archivos del dispositivo sin consultar proveedores.

Si la canción no aparece, revisa las etiquetas de artista y título, comprueba que el contenedor tenga salida HTTPS y prueba la otra fuente. La disponibilidad y la precisión dependen de cada proveedor y de la edición del tema.

## Archivos faltantes

Como administrador, abre **Perfil → Quitar archivos faltantes → Reescanear y quitar faltantes**. Hace el mismo recorrido que **Biblioteca → Escanear** y muestra cuántas pistas se retiraron en el último escaneo. No hace falta ejecutar ambos.

Al terminar un recorrido completo, las pistas ausentes dejan de aparecer en el catálogo de todas las cuentas. El escáner conserva las referencias necesarias para recuperar favoritos, listas e historial si los archivos vuelven a la misma ruta. Los originales del NAS permanecen intactos. Si el recorrido de carpetas falla, se cancela la limpieza de faltantes. Una carpeta montada pero vacía puede parecer una biblioteca vacía. Comprueba el montaje y vuelve a escanear cuando se recupere.

[Ver el menú de perfil](docs/perfil.png) · [Ver el resultado del escaneo](docs/faltantes.png)

## Biblioteca y privacidad

- Monta la biblioteca en `/music` en solo lectura y una carpeta privada de Surko en `/data` con escritura. Protege `surko.sqlite3` y sus copias de seguridad, que contienen datos de cuentas y secretos de autenticación. Las sesiones web caducan a los siete días o al reiniciar el servidor.
- El escáner recorre las carpetas al arrancar y al pulsar **Escanear**. Omite los nombres ocultos y los enlaces simbólicos. Compara tamaño y fecha de modificación antes de leer las etiquetas con Lofty. Las rutas conservan los favoritos al actualizar el archivo. Una pista movida o renombrada se considera nueva.
- La búsqueda ignora tildes y mayúsculas. Pulsa el título de un álbum para abrir su ficha. Se ordenan por artista del álbum, álbum, disco y número de pista. La cola de reproducción se crea independientemente de las páginas que hayas visto.
- Se sirve el original o el MP3 opcional por HTTP con rangos de bytes. El navegador decide qué formatos decodifica. El escáner reconoce formatos como FLAC, MP3, Opus, Ogg, WAV y M4A. **Audio** muestra los datos del archivo y la frecuencia del contexto Web Audio cuando está activo. La salida del DAC queda sin verificar. El navegador controla el fundido mediante dos reproductores y el resultado depende de la compatibilidad y la conexión.
- La portada se toma de un archivo de carpeta como `cover.jpg`, `folder.jpg`, `cover.png` o de las etiquetas de la pista. Límite de 8 MiB por imagen. El color se calcula en el navegador. Si no hay portada, se dibuja una ilustración.
- Junto a `tema.flac` puedes poner `tema.elrc` o `tema.lrc` en UTF-8 de hasta 256 KiB. Por ejemplo, `[00:04.00]<00:04.00>Agua <00:05.50>clara` activa el resaltado por palabra. Un LRC con marcas solo de línea conserva esa precisión.
- En Docker la navegación ofrece **Inicio**, **Biblioteca** y **Tu experiencia musical**. Solo la demo HTML abierta directamente desde el equipo incluye **Música local**.
- **Usa Surko en una red privada de confianza.** La conexión HTTP no cifra las contraseñas, códigos ni el audio. La transcodificación, la conexión con Spotify y YouTube Music y el cliente móvil nativo están pendientes. Esta versión tampoco garantiza reproducción sin pausas a nivel de muestra.

## Construir desde el código

```bash
docker build -t surko:1.7.0 .
```

El Dockerfile compila React y TypeScript e integra la interfaz en el binario Rust. La imagen final para Linux usa UID 99 y GID 100. Consulta la [guía de Unraid](unraid/LEEME.md) para configurar los volúmenes y el puerto 4690.

## Desarrollo y pruebas

Node 22 o posterior, Rust 1.91, Linux, Python 3, FFmpeg, Playwright y Chromium. FFmpeg con libmp3lame permite generar los archivos de prueba y convertir el audio bajo demanda. La aplicación lee las rutas de las variables SURKO_MUSIC y SURKO_DATA. Sin configurar, usa /music y /data. Escucha en todas las interfaces del puerto 4690.

```bash
npm ci
npm run build
cargo clippy --locked -- -D warnings
python3 tests/fixtures.py ./prueba
cp docs/icon.png "prueba/music/Vera Norte/A contraluz/cover.png"
SURKO_MUSIC="$PWD/prueba/music" SURKO_DATA="$PWD/prueba/data" cargo run --locked
```

En una segunda terminal, desde la misma carpeta, ejecuta las pruebas sobre ese entorno desechable. La prueba de cuentas usa el código de consola para crear un administrador de prueba. Conserva la variable de contraseña entre ejecuciones de la misma biblioteca. El archivo inválido y el enlace simbólico comprueban el tratamiento de entradas no válidas. El primer escaneo debe indexar siete pistas y registrar una omisión. La prueba de clientes crea temporalmente 500 enlaces físicos para verificar la paginación de ReChord Navi. Para probar persistencia, reinicia el servidor con las mismas rutas y repite la prueba de API con CHECK_PERSISTENCE=1.

```bash
npm install --no-save --package-lock=false playwright
export CHROMIUM=/usr/bin/chromium
export SURKO_FIXTURE="$PWD/prueba"
export SURKO_TEST_PASSWORD="$(python3 -c 'import secrets; print(secrets.token_urlsafe(24))')"
python3 tests/accounts.py
python3 tests/library.py
python3 tests/clients.py
node tests/browser.cjs
node tests/queue.cjs
node tests/resume.cjs
node tests/discovery.cjs
node tests/embedded.cjs
node tests/artwork.cjs
node tests/thumbnails.cjs
node tests/smoke.cjs
node tests/sound.cjs
node tests/continuous.cjs
node tests/features.cjs
```

Para comprobar el desplazamiento en una biblioteca de 12 007 canciones, crea enlaces adicionales en el entorno de pruebas. Vuelve a escanear en Biblioteca, espera a que termine y ejecuta la prueba. Usa una carpeta de prueba independiente de tu música.

```bash
for i in {1..12000}; do ln "$SURKO_FIXTURE/music/Vera Norte/A contraluz/01.flac" "$SURKO_FIXTURE/music/Vera Norte/A contraluz/test$i.flac"; done
# Tras el escaneo
node tests/catalog.cjs
```

Abre `dist/index.html` directamente desde disco para escuchar las cuatro pistas instrumentales de demostración. La letra de la primera pista ilustra el resaltado y no incluye voz. Los créditos y las licencias de las dependencias visuales se incluyen en el HTML. Las referencias de diseño y la hoja de ruta están en [PLAN.md](PLAN.md).
