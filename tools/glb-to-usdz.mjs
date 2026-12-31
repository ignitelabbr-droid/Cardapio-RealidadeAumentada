// Converte um arquivo .glb (glTF 2.0 com texturas PNG/JPEG) em .usdz compatível com Apple AR Quick Look.
// Uso: node tools/glb-to-usdz.mjs public/models/x-burger.glb
import { readFileSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { USDZExporter } from 'three/examples/jsm/exporters/USDZExporter.js';

class NodeImage {
  constructor(bytes, width = 1024, height = 1024) {
    this._bytes = bytes;
    this.width = width;
    this.height = height;
  }
}
globalThis.HTMLImageElement = NodeImage;
globalThis.document = {
  createElement() {
    let drawn = null;
    return {
      width: 0,
      height: 0,
      getContext() {
        return {
          translate() {},
          scale() {},
          drawImage(img) { drawn = img; },
        };
      },
      toBlob(cb) {
        const bytes = drawn._bytes;
        cb({ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
      },
    };
  },
};

const COMP_TYPE = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const TYPE_SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

function readAccessor(gltf, bin, idx) {
  const acc = gltf.accessors[idx];
  const bv = gltf.bufferViews[acc.bufferView];
  const Typed = COMP_TYPE[acc.componentType];
  const numComp = TYPE_SIZE[acc.type];
  const byteOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const count = acc.count * numComp;
  const arr = new Typed(bin.buffer, bin.byteOffset + byteOffset, count);
  return { arr: new Typed(arr), itemSize: numComp };
}

function pngDimensions(bytes) {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { w: dv.getUint32(16), h: dv.getUint32(20) };
  }
  return { w: 1024, h: 1024 };
}

const inputPath = process.argv[2];
if (!inputPath) {
  console.error('Uso: node tools/glb-to-usdz.mjs <arquivo.glb> [saida.usdz]');
  process.exit(1);
}
const outputPath = process.argv[3] || inputPath.replace(/\.glb$/i, '.usdz');

const buf = readFileSync(inputPath);
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));
const binHeaderOffset = 20 + jsonLen;
const binLen = buf.readUInt32LE(binHeaderOffset);
const bin = buf.subarray(binHeaderOffset + 8, binHeaderOffset + 8 + binLen);

// Carrega texturas
const textures = (gltf.textures || []).map((t) => {
  const imgDef = gltf.images[t.source];
  const bv = gltf.bufferViews[imgDef.bufferView];
  const bytes = bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength);
  const { w, h } = pngDimensions(bytes);
  const tex = new THREE.Texture(new NodeImage(bytes, w, h));
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
});

// Carrega materiais
const materials = (gltf.materials || []).map((m) => {
  const pbr = m.pbrMetallicRoughness || {};
  const mat = new THREE.MeshStandardMaterial({
    name: m.name || 'material',
    roughness: pbr.roughnessFactor ?? 0.5,
    metalness: pbr.metallicFactor ?? 0.0,
  });
  if (pbr.baseColorFactor) {
    mat.color.setRGB(pbr.baseColorFactor[0], pbr.baseColorFactor[1], pbr.baseColorFactor[2]);
    if (pbr.baseColorFactor[3] < 1) {
      mat.transparent = true;
      mat.opacity = pbr.baseColorFactor[3];
    }
  }
  if (pbr.baseColorTexture != null) {
    mat.map = textures[pbr.baseColorTexture.index];
  }
  if (m.doubleSided) mat.side = THREE.DoubleSide;
  return mat;
});

function buildMesh(meshIdx) {
  const mDef = gltf.meshes[meshIdx];
  const group = new THREE.Group();
  group.name = mDef.name || `mesh_${meshIdx}`;
  for (const prim of mDef.primitives) {
    const geo = new THREE.BufferGeometry();
    if (prim.attributes.POSITION != null) {
      const { arr, itemSize } = readAccessor(gltf, bin, prim.attributes.POSITION);
      geo.setAttribute('position', new THREE.BufferAttribute(arr, itemSize));
    }
    if (prim.attributes.NORMAL != null) {
      const { arr, itemSize } = readAccessor(gltf, bin, prim.attributes.NORMAL);
      geo.setAttribute('normal', new THREE.BufferAttribute(arr, itemSize));
    }
    if (prim.attributes.TEXCOORD_0 != null) {
      const { arr, itemSize } = readAccessor(gltf, bin, prim.attributes.TEXCOORD_0);
      geo.setAttribute('uv', new THREE.BufferAttribute(arr, itemSize));
    }
    if (prim.indices != null) {
      const { arr } = readAccessor(gltf, bin, prim.indices);
      geo.setIndex(new THREE.BufferAttribute(arr, 1));
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const mat = prim.material != null ? materials[prim.material] : new THREE.MeshStandardMaterial();
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = mDef.name || 'mesh';
    group.add(mesh);
  }
  return group.children.length === 1 ? group.children[0] : group;
}

function buildNode(nodeIdx) {
  const nDef = gltf.nodes[nodeIdx];
  const obj = nDef.mesh != null ? buildMesh(nDef.mesh) : new THREE.Group();
  if (nDef.name) obj.name = nDef.name;
  if (nDef.translation) obj.position.fromArray(nDef.translation);
  if (nDef.rotation) obj.quaternion.fromArray(nDef.rotation);
  if (nDef.scale) obj.scale.fromArray(nDef.scale);
  for (const c of nDef.children || []) obj.add(buildNode(c));
  return obj;
}

const scene = new THREE.Group();
scene.name = 'SceneRoot';
const sceneDef = gltf.scenes[gltf.scene ?? 0];
for (const nIdx of sceneDef.nodes || []) scene.add(buildNode(nIdx));
scene.updateMatrixWorld(true);

const exporter = new USDZExporter();
const usdz = await exporter.parseAsync(scene, {
  quickLookCompatible: true,
  includeAnchoringProperties: true,
  ar: {
    anchoring: { type: 'plane' },
    planeAnchoring: { alignment: 'horizontal' },
  },
  maxTextureSize: 2048,
});

writeFileSync(outputPath, Buffer.from(usdz));
console.log(`Gerado ${outputPath} (${(usdz.byteLength / 1024 / 1024).toFixed(2)} MB)`);
