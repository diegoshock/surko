#!/bin/bash
# Primera instalación local. No modifica contenedores ni directorios existentes.
set -euo pipefail

fail_surko() { printf '%s\n' "$*" >&2; exit 1; }
[[ $# == 1 && "$1" == /* && -d "$1" ]] || fail_surko 'Uso: bash instalar.sh "/ruta/absoluta/a/tu/música"'
music=$(realpath -e -- "$1")
data=/mnt/user/appdata/surko
port=${PUERTO:-4690}
[[ $port =~ ^[1-9][0-9]{0,4}$ ]] && ((port<=65535)) || fail_surko 'Puerto no válido.'
[[ $(uname -m) == x86_64 ]] || fail_surko 'La imagen es para x86-64.'
[[ -d /mnt/user/appdata ]] || fail_surko 'Comprueba que el recurso appdata está disponible en /mnt/user.'
[[ $music != / && "$data/" != "$music/"* && "$music/" != "$data/"* && $music != *,* ]] || fail_surko 'Selecciona una carpeta de música independiente, sin comas en la ruta.'
[[ ! -e "$data" && ! -L "$data" ]] || fail_surko "Ya existe $data. Se conserva. Consulta la guía para reutilizarlo."
docker info >/dev/null
if docker container inspect surko >/dev/null 2>&1; then
  fail_surko 'Ya existe el contenedor surko. Se conserva sin cambios.'
fi
cd -- "$(dirname -- "$0")"
sha256sum --check SHA256SUMS.txt
image=surko:1.4.0
surko_image_matches() {
  local id
  id=$(docker image inspect --format '{{.Id}}' "$image") || return 1
  [[ $id =~ ^sha256:[0-9a-f]{64}$ ]] && grep -Fxq -- "$id" imagen.id
}
if docker image inspect "$image" >/dev/null 2>&1; then
  surko_image_matches || fail_surko "Ya existe otra imagen con la etiqueta $image."
else
  docker load -i surko-1.4.0-amd64.tar.gz
fi
surko_image_matches || fail_surko 'La imagen cargada no coincide con la versión esperada.'
if command -v ss >/dev/null && ss -H -lnt "sport = :$port" | grep -q .; then
  fail_surko "Puerto $port en uso. Prueba con PUERTO=4691 bash instalar.sh y la ruta de tu música."
fi
mkdir -m 700 -- "$data"
chown 99:100 -- "$data"
docker run -d --name surko --read-only --cap-drop=ALL --security-opt=no-new-privileges \
  --label 'net.unraid.docker.webui=http://[IP]:[PORT:4690]/' \
  -p "$port:4690" \
  --mount "type=bind,src=$music,dst=/music,readonly" \
  --mount "type=bind,src=$data,dst=/data" "$image"
for attempt in {1..15}; do
  if curl -fsS --max-time 2 "http://127.0.0.1:$port/healthz" >/dev/null 2>&1; then
    printf 'Abre http://IP-DE-UNRAID:%s/ en tu red local.\n' "$port"
    printf '%s\n' 'Genera un código temporal desde la terminal de Unraid para crear el administrador.' 'docker exec surko surko setup'
    exit 0
  fi
  sleep 1
done
fail_surko 'No se pudo verificar el inicio. Consulta docker logs surko y los permisos del directorio de datos.'
