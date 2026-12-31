# Surko · Del reproductor al servidor musical

Surko reúne el catálogo del NAS, la reproducción web y un subconjunto de Subsonic en un contenedor para Unraid. Desde la 1.1 puedes [retomar la cola web en otro navegador](README.md#continúa-donde-lo-dejaste) con la misma cuenta. La 1.2 incorpora [artistas, discografías, álbumes y radio](README.md#artistas-y-álbumes). La 1.3 añade [ReplayGain, ecualizador, reproducción continua y perfiles opcionales](README.md#audio-y-perfiles-en-la-13). La 1.4 añade [desplazamiento automático, reproducción de todo el catálogo y calidad por conexión](README.md#biblioteca-y-calidad-por-conexión). La 1.5 incorpora [filtros, gestión de listas, cola con búsqueda, preparación de MP3 y métricas del servidor](README.md#biblioteca-cola-y-rendimiento). La 1.6 añade [miniaturas y medición de la transferencia de carátulas](README.md#carátulas-y-rendimiento). La 1.7 incorpora [letras incrustadas y lectura sin tiempos](README.md#letras-sincronizadas). El [README](README.md) describe las funciones disponibles y sus límites. Las siguientes versiones son propuestas, sujetas a las prioridades de quienes usan Surko.

## Próximas versiones recomendadas

| Prioridad | Propuesta | Criterio para publicarla |
| --- | --- | --- |
| 1.8 | Revisión de la biblioteca | Mostrar álbumes sin portada y pistas con etiquetas incompletas. Permitir filtrar y exportar el informe sin modificar los archivos. |
| 1.9 | Estadísticas de escucha | Filtrar por mes y año y ver los artistas, álbumes y canciones más escuchados de cada cuenta. |

## Mediciones de la 1.6

En Chromium, la prueba de desplazamiento recorrió 12 007 entradas con un máximo de 120 filas montadas. La biblioteca de prueba incluía 12 000 enlaces adicionales al mismo FLAC.

Con 60 solicitudes de portada en seis conexiones locales, 12 JPEG sintéticos distintos de 1400 × 1400 y cinco pistas por imagen, la 1.5.1 entregó 20 561 070 bytes y la 1.6.0 entregó 133 560 bytes en miniaturas de 96 px. La reducción del 99,35 % corresponde solo a los cuerpos de esas respuestas. La primera pasada generó 12 miniaturas y reutilizó 48. La segunda reutilizó las 60.

En ese ensayo en Linux, el proceso de la 1.6.0 consumió 0,26 s de CPU en la primera pasada y 0,08 s en la segunda, con unos 50 MiB de memoria residente al terminar. La 1.5.1 consumió 0,08 s y 0,10 s respectivamente y terminó con unos 34 MiB. Queda pendiente medir CPU y memoria en un Unraid real con archivos y discos distintos mediante **Perfil → Rendimiento**.

## Qué aporta cada referencia

| Referencia | Decisión para Surko |
| --- | --- |
| TIDAL | En 1.0 el distintivo de calidad abre la ficha de audio. Separar la calidad del archivo de lo que se puede verificar en el DAC. |
| YouTube Music | La radio de una canción utiliza etiquetas de la biblioteca, sin enviar el historial a terceros. |
| Spotify | El mix diario y la cola editable permiten pasar del descubrimiento a una lista personal. |
| [Navidrome](https://github.com/navidrome/navidrome#features) y [Studio](https://github.com/diegoshock/navidrome-studio) | Biblioteca multiusuario, cambios incrementales, transcodificación y API compatible. Mantener los datos de Surko separados de los de Studio y permitir compartir la música en solo lectura. |
| [BitChord](https://github.com/kushagrasinghx/BitChord#features) | Llevar la letra y los controles de escucha a la pantalla principal. Su [controlador de fundido](https://github.com/kushagrasinghx/BitChord/blob/main/app/src/main/java/com/music/bitchord/playback/CrossfadeController.kt) ilustra por qué se necesitan dos pistas a la vez. El servidor entrega originales o MP3 y el navegador solapa dos elementos de audio. La demo utiliza Web Audio. |
| [ReChord](https://github.com/dabestakoh/ReChord#highlights), derivado de BitChord | Combinar la portada con el fondo de la pantalla, usar controles de cristal y explicar la señal. Su [análisis de fidelidad](https://github.com/dabestakoh/ReChord/blob/main/app/src/main/java/com/music/bitchord/playback/audio/AudioFidelity.kt) diferencia una alteración comprobada de una salida desconocida. |

Las referencias de diseño son independientes de la implementación. Si más adelante se incorpora código ajeno, habrá que revisar las licencias de los componentes, conservar la atribución y cumplir las obligaciones de distribución. Las interfaces y los conectores de Android requieren adaptación al navegador o un cliente nativo.

## Arquitectura objetivo

```text
 Web React / TypeScript          Clientes OpenSubsonic
            │                             │
            └───────── HTTP 4690 ─────────┘
                          │
 ┌──────────── Contenedor Surko en Unraid ────────────┐
 │ Rust · Axum · Tokio     Sesiones y permisos        │
 │ Catálogo y búsqueda     SQLite + FTS5              │
 │ Escáner y etiquetas     Lofty + avisos del sistema │
 │ Audio                   HTTP Range / FFmpeg        │
 └──────────┬───────────────────────────┬─────────────┘
         /music                       /data
       solo lectura             escritura y lectura
   /mnt/user/music           /mnt/user/appdata/surko
```

El primer administrador se crea con un código de un solo uso de la consola del NAS. Mantener el índice, las cuentas, las listas, las carátulas y la caché en /data. Conservar los originales en /music. La reproducción directa es la opción predeterminada. FFmpeg convierte bajo demanda para la web al elegir una tasa de bits de salida. Todo se ejecutará en una imagen, sin base de datos externa ni Compose.

## Prioridades y pruebas de aceptación

| Entrega propuesta | Funciones y comprobación |
| --- | --- |
| 1 · Biblioteca del NAS | Escaneo incremental con reescaneo manual, artistas, discos, álbumes, búsqueda, colas, favoritos por cuenta, listas por género, descubrimientos semanales, temas olvidados y favoritas de los 2000 y audio FLAC/ALAC. Reproducir, saltar a un punto y reanudar con HTTP Range. Verificar que dos usuarios no comparten historial ni credenciales y que ningún archivo musical cambia. Probar al menos un cliente OpenSubsonic con acceso, catálogo, carátula y streaming. |
| 2 · Escucha y letras | Separar reproducción continua sin pausas de fundido de 0 a 12 s. Comprobar continuidad con un álbum en directo y medir la transición a nivel de muestra. Precargar sin decodificar álbumes enteros. Añadir ReplayGain, EQ del reproductor, velocidad con tono preservado, omisión de silencios, temporizador y perfiles de calidad wifi y datos con selector manual. Validar controles en segundo plano con Media Session por navegador. |
| 2 · Apariencia | Ya se admiten LRC y eLRC locales, LyricsPlus y LRCLIB opcionales, desfase por canción, colores de la carátula, seis temas fijos por cuenta y navegación adaptable. Pendientes TTML, letras incrustadas, portadas animadas y vistas de póster y cinta. |
| 3 · Fuentes y cuentas | Conectores con alta, edición, prueba, diagnóstico y proxy HTTP o SOCKS5 por fuente. Validar destinos y aislar secretos. Elegir primero el archivo local, después una fuente autorizada que proporcione el formato solicitado. Mostrar el origen real y pedir conformidad si cambia la calidad. Scrobbling opcional a Last.fm y ListenBrainz. |
| 3 · Servicios externos | Evaluar Google OAuth, búsqueda y escucha en YouTube Music, Spotify para listas y favoritos, y Discord Rich Presence. Empezar por enlaces, importación de metadatos con permisos y coincidencias locales. Comprobar la disponibilidad de APIs, permisos y reproductores oficiales antes de ofrecer reproducción externa. La autenticación de Google no garantiza acceso al catálogo de YouTube Music. Spotify no proporciona archivos de audio por importar una lista. |
| 4 · Escucha avanzada | AutoMix experimental con BPM, compases, ajuste de tempo y vuelta a fundido normal cuando el análisis sea incierto. Descargas con etiquetas y carátula para música propia o autorizada. Modo sin conexión sujeto a almacenamiento del cliente, HTTPS y permisos. |
| Cliente nativo | Segundo plano fiable con servicio multimedia, ecualizador del sistema, TV, coche, Discord cuando requiera puente local y salida USB exclusiva hacia un DAC. Comprobar tasa y profundidad reales. El modo bit a bit debe evitar mezclas, EQ, cambios de velocidad y remuestreo. El contenedor del NAS no controla el USB del teléfono. |

**Antes de Community Apps.** Probar instalación limpia, actualización, copia de seguridad y recuperación en Unraid real. Publicar solo con autorización una imagen versionada, documentación y una plantilla con icono, registro y soporte válidos. Validar las rutas de datos y permisos de la biblioteca con el usuario de Unraid.
