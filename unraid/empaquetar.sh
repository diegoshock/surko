#!/bin/bash
# Genera un paquete independiente a partir de la web y la imagen ya compiladas.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
version=$(node -p "require('./package.json').version")
[[ $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]
image="surko:$version"
[[ $(docker image inspect "$image" --format '{{.Os}}/{{.Architecture}}') == linux/amd64 ]]
grep -Fxq "image=$image" unraid/instalar.sh
name="Surko-$version"
work=$(mktemp -d)
mkdir -p dist/release
dest="$PWD/dist/release"
mkdir "$work/$name"
cp unraid/instalar.sh unraid/LEEME.md "$work/$name/"
cp unraid/surko.xml "$dest/"
cp dist/index.html "$dest/$name.html"
sed -e "s@ghcr.io/diegoshock/surko:latest@$image@" -e '/<Registry>/d' \
    -e 's@Biblioteca musical personal.@Biblioteca musical personal. Importa primero la imagen local del paquete.@' \
    unraid/surko.xml > "$work/$name/surko-local.xml"
(
  cd "$work/$name"
  docker image inspect "$image" --format '{{.Id}}' > imagen.id
  docker save "$image" | gzip -3 > "surko-$version-amd64.tar.gz"
  # Docker with containerd identifies the manifest, classic Docker the config.
  # Include both exact IDs from this build in the checksummed installer.
  tar -xOzf "surko-$version-amd64.tar.gz" manifest.json | node -e '
    const [image] = JSON.parse(require("fs").readFileSync(0, "utf8"))
    const digest = image.Config.split("/").pop().replace(/\.json$/, "")
    if (!/^[0-9a-f]{64}$/.test(digest)) throw Error("ID de configuración inválido")
    console.log("sha256:" + digest)
  ' >> imagen.id
  sha256sum "surko-$version-amd64.tar.gz" imagen.id > SHA256SUMS.txt
)
(
  cd "$work"
  zip -q -r -0 "$name-Unraid.zip" "$name"
  mv "$name-Unraid.zip" "$dest/"
)
(
  cd "$dest"
  sha256sum "$name-Unraid.zip" "$name.html" surko.xml > "$name-SHA256.txt"
)
