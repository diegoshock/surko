# Cómo revisar géneros en una biblioteca FLAC

En **Biblioteca → Listas → Sin género** verás las canciones a las que les falta el dato. En el reproductor, abre **Audio → Género y año** para comprobar una pista. Surko monta la música en solo lectura y conserva la ruta relativa de cada archivo para identificarlo.

## Etiquetar por álbum con MusicBrainz Picard

1. Haz una copia de seguridad de tu música. Prueba primero con una copia de un álbum fuera de la carpeta que escanea Surko. La copia de los datos de Surko en `/data` no incluye los FLAC.
2. Instala [MusicBrainz Picard](https://picard.musicbrainz.org/downloads/) en tu ordenador. Para trabajar con Unraid puedes acceder al recurso compartido de música por SMB desde una cuenta con permiso de escritura. Mantén el montaje de Surko en solo lectura.
3. Desactiva mover y renombrar archivos. Desactiva también la opción de conservar las fechas de modificación para que el escaneo incremental detecte las ediciones. Evita borrar las etiquetas existentes.
4. En [Opciones → Metadatos → Géneros](https://picard-docs.musicbrainz.org/en/latest/config/options_genres.html) activa **Use genres from MusicBrainz**. Como punto de partida, usa un máximo de dos géneros y conserva el umbral de popularidad del 90 %. Deja desactivados **Only use my genres** y **Use folksonomy tags as genre**. Si faltan datos, puedes activar **Fall back to album’s artists genres**. Revisa ese resultado especialmente en recopilatorios y artistas que cambian de estilo.
5. Añade la carpeta, agrupa las pistas con **Cluster** y busca la edición con **Lookup**. Si los datos actuales son insuficientes, **Scan** intenta identificar las grabaciones mediante huellas de audio. Estas consultas usan servicios externos.
6. Comprueba edición, orden de pistas, artista y portada. Compara los valores actuales con los propuestos antes de guardar. Picard también puede cambiar otros campos. Para aceptar únicamente el género, puedes copiar el valor aprobado al campo `GENRE` en un editor como [Mp3tag](https://www.mp3tag.de/en/) y guardar desde ese editor.
7. Tras validar el álbum, aplica los cambios a los originales por lotes pequeños, manteniendo exactamente las mismas rutas. En Surko entra con un administrador y pulsa **Biblioteca → Escanear**. Verifica el resultado al terminar.

## Cómo interpreta Surko las etiquetas

- Los campos FLAC repetidos `GENRE=Rock` y `GENRE=Alternative Rock` hacen aparecer la canción en ambos géneros. También puedes usar un único campo con `Rock; Alternative Rock` o `Rock|Alternative Rock`.
- La barra en `Pop/Rock` se conserva como parte del nombre. El creador agrupa mayúsculas, minúsculas y acentos. Unifica a mano las variantes que quieras tratar como un solo género, por ejemplo `Alt Rock` y `Alternative Rock`.
- Para las favoritas por década, revisa también `DATE`. Una reedición de 2020 puede quedar fuera de la selección de los 2000 aunque la grabación original sea de 2004.
- Al actualizar a la 0.8.0, Surko vuelve a leer los FLAC una vez para detectar géneros adicionales. En colecciones grandes el primer escaneo puede tardar más.
