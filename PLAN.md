# Surko · Del reproductor al servidor musical

El primer objetivo es poder elegir un álbum FLAC del NAS y escucharlo de principio a fin con la pantalla apagada en un cliente compatible. La misma biblioteca debe estar disponible para el reproductor web y para una aplicación OpenSubsonic. La versión 0.6 ofrece cuentas individuales, segundo factor TOTP y una interfaz de ancho completo. Permite escuchar archivos del NAS desde el navegador, explorar artistas y álbumes, gestionar listas y consultar letras sincronizadas. También incorpora accesos revocables por dispositivo para el catálogo de lectura Subsonic, letras locales por línea y una fuente de complemento para ReChord. Consulta el README para conocer el alcance actual. Este plan describe el objetivo completo, incluidas funciones pendientes.

## Qué aporta cada referencia

| Referencia | Decisión para Surko |
| --- | --- |
| [Navidrome](https://github.com/navidrome/navidrome#features) y [Studio](https://github.com/diegoshock/navidrome-studio) | Biblioteca multiusuario, cambios incrementales, transcodificación y API compatible. Mantener los datos de Surko separados de los de Studio y permitir compartir la música en solo lectura. |
| [BitChord](https://github.com/kushagrasinghx/BitChord#features) | Llevar la letra y los controles de escucha a la pantalla principal. Su [controlador de fundido](https://github.com/kushagrasinghx/BitChord/blob/main/app/src/main/java/com/music/bitchord/playback/CrossfadeController.kt) ilustra por qué se necesitan dos pistas a la vez. El servidor entrega los originales y el navegador solapa dos elementos de audio. La demo utiliza Web Audio. |
| [ReChord](https://github.com/dabestakoh/ReChord#highlights), derivado de BitChord | Combinar la portada con el fondo de la pantalla, usar controles de cristal y explicar la señal. Su [análisis de fidelidad](https://github.com/dabestakoh/ReChord/blob/main/app/src/main/java/com/music/bitchord/playback/audio/AudioFidelity.kt) diferencia una alteración comprobada de una salida desconocida. |

Las referencias usan GPLv3. Si más adelante se incorpora código ajeno, habrá que revisar las licencias de los componentes, conservar la atribución y cumplir las obligaciones de distribución. Las interfaces y los conectores de Android requieren adaptación al navegador o un cliente nativo.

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

El primer administrador se crea con un código de un solo uso de la consola del NAS. Mantener el índice, las cuentas, las listas, las carátulas y la caché en /data. Conservar los originales en /music. La reproducción directa será la opción predeterminada si el formato y la conexión lo permiten. FFmpeg se utilizará bajo demanda para clientes incompatibles o límites de ancho de banda. Todo se ejecutará en una imagen, sin base de datos externa ni Compose.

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
