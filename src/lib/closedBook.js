import * as THREE from 'three';
import { edgeTexture, spineTexture } from './textures.js';

/**
 * A shut book with all its sides: both covers, the spine and the page edges.
 * Centred on its own middle so it can be spun. Front cover faces +z, spine faces -x.
 */
export function closedBook({ book, width: W, height: H, thickness: T, frontUrl, backUrl }) {
  const group = new THREE.Group();
  const LIP = 0.025; // how far the boards stick out past the pages
  const BOARD = 0.022;
  const color = new THREE.Color(book.color);
  const lit = (options) => new THREE.MeshLambertMaterial(options);
  const cloth = lit({ color });
  const add = (geometry, material, x = 0, z = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, 0, z);
    group.add(mesh);
    return mesh;
  };

  // both boards
  for (const z of [T / 2 - BOARD / 2, -T / 2 + BOARD / 2]) {
    add(new THREE.BoxGeometry(W + LIP, H + LIP * 2, BOARD), cloth, LIP / 2, z);
  }

  // the block of pages between them
  const lines = (turned) => {
    const t = edgeTexture();
    t.colorSpace = THREE.SRGBColorSpace;
    if (turned) {
      t.center.set(0.5, 0.5);
      t.rotation = Math.PI / 2;
    }
    return lit({ map: t });
  };
  const fore = lines(true);
  const topBottom = lines(false);
  add(new THREE.BoxGeometry(W - 0.006, H, T - BOARD * 2), [fore, cloth, topBottom, topBottom, cloth, cloth], -0.003);

  // spine with the title written down it
  const spine = spineTexture(book);
  spine.colorSpace = THREE.SRGBColorSpace;
  add(new THREE.BoxGeometry(0.024, H + LIP * 2, T + 0.002), [cloth, lit({ map: spine }), cloth, cloth, cloth, cloth], -W / 2 - 0.01);

  // printed covers
  const loader = new THREE.TextureLoader();
  const art = (url) => {
    const material = lit({ color });
    loader.load(url, (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.anisotropy = 8;
      material.map = texture;
      material.color.set(0xffffff);
      material.needsUpdate = true;
    });
    return material;
  };
  add(new THREE.PlaneGeometry(W, H), art(frontUrl), 0, T / 2 + 0.0015);
  add(new THREE.PlaneGeometry(W, H), art(backUrl), 0, -T / 2 - 0.0015).rotation.y = Math.PI;

  return group;
}

/** Lights for the shut book. A side facing the reader comes out at its true colour. */
export function bookLights() {
  const direction = new THREE.Vector3(-0.35, 0.45, 0.82).normalize();
  const sun = new THREE.DirectionalLight(0xffffff, (0.5 * Math.PI) / direction.z);
  sun.position.copy(direction);
  return [new THREE.AmbientLight(0xffffff, 0.5 * Math.PI), sun];
}
