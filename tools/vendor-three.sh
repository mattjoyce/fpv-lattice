#!/bin/sh
# Rebuild web/vendor/three.js: the parts of Three.js this site uses, with OrbitControls, minified. Needs bun, curl and tar.
set -eu
version=0.187.0
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
mkdir -p "$work/node_modules/three"
curl -sSfL "https://registry.npmjs.org/three/-/three-$version.tgz" | tar xz -C "$work/node_modules/three" --strip-components 1
cat >"$work/entry.js" <<'JS'
export {
  AmbientLight, BoxGeometry, BufferGeometry, CanvasTexture, Color, DirectionalLight, DoubleSide, Float32BufferAttribute, Fog,
  GridHelper, Group, HemisphereLight, InstancedMesh, LineBasicMaterial, LineLoop, Matrix4, Mesh, MeshBasicMaterial,
  MeshLambertMaterial, PerspectiveCamera, PlaneGeometry, Raycaster, RepeatWrapping, Scene, Sprite, SpriteMaterial,
  SRGBColorSpace, TorusGeometry, Vector2, Vector3, WebGLRenderer,
} from 'three';
export {OrbitControls} from 'three/addons/controls/OrbitControls.js';
JS
mkdir -p "$root/web/vendor"
(cd "$work" && bun build entry.js --minify --format=esm --target=browser --outfile="$root/web/vendor/three.js")
cp "$work/node_modules/three/LICENSE" "$root/web/vendor/three-LICENSE"
echo "three $version -> web/vendor/three.js"
