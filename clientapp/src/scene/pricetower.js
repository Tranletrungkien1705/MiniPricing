// Shop display tower. Each turning shelf is one price tier: more tags hang from it when the tier has more prices, and its board flips from the count to the average price.
// data: { items: [{ label, count, front, back, color }] }
import {
  BoxGeometry, CapsuleGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, InstancedMesh, LatheGeometry, Mesh, MeshPhysicalMaterial, MeshStandardMaterial, Object3D, Path, PointLight, Shape, SphereGeometry, TorusGeometry, Vector2,
} from 'three';
import { mergeGeometries as join } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { clamp, noise, normalsOf, paint, rnd } from './stage.js';
import { card, fit, paper, scratched, wood } from './props.js';

const merge = (list) => join(list.map((g) => (g.index ? g.toNonIndexed() : g)));
const FONT = 'Bricolage Grotesque Variable'; const LEVELS = 5; const STEP = 2.18; const TAGS = 16; const radius = (i) => 3.3 - i * 0.3;
const lathe = (pts, n = 72) => new LatheGeometry(pts.map((p) => new Vector2(...p)), n);
const ease = (k) => k * k * (3 - 2 * k);

export function build({ scene, key, redraw }) {
  key.color.set('#ffd694'); key.intensity = 3; key.position.set(-10, 15, 12); scene.environmentIntensity = 0.42; scene.traverse((o) => { if (o.isHemisphereLight) { o.color.set('#fff0cf'); o.groundColor.set('#d99a63'); o.intensity = 0.85; } });
  const add = (geo, mat, parent = scene) => { const m = new Mesh(geo, mat); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
  const oak = new MeshStandardMaterial({ ...wood('#dba569', '#8f5426', [2, 1]), roughness: 0.55 }); const rim = new MeshStandardMaterial({ ...wood('#b3672f', '#65300f', [6, 0.3]), roughness: 0.45 });
  const brass = new MeshStandardMaterial({ color: '#e0ad4d', map: scratched([2, 3]), metalness: 1, roughness: 0.24 }); const iron = new MeshStandardMaterial({ color: '#3b2a20', map: scratched([2, 2]), metalness: 0.75, roughness: 0.5 });
  const clayNoise = noise(256, 12, 4); const clay = new MeshStandardMaterial({ color: '#b4501c', roughness: 0.8, normalMap: normalsOf(clayNoise, 256, 2.2, { repeat: [5, 2] }) });

  // plinth on castors, pole and the percent sign that crowns the tower
  add(lathe([[0, 0.3], [3.5, 0.3], [3.72, 0.42], [3.72, 0.74], [3.5, 0.9], [3.3, 0.96], [0, 0.96]]), clay); add(new TorusGeometry(3.73, 0.05, 10, 90).rotateX(Math.PI / 2).translate(0, 0.58, 0), brass);
  const feet = []; for (let k = 0; k < 6; k++) { const a = (k / 6) * 6.283 + 0.3; feet.push(new SphereGeometry(0.2, 18, 12).translate(Math.cos(a) * 3.1, 0.18, Math.sin(a) * 3.1)); } add(merge(feet), iron);
  const top = 1.55 + LEVELS * STEP; const pole = []; pole.push(new CylinderGeometry(0.17, 0.17, 1, 28).translate(0, 0.5, 0)); const shaft = add(merge(pole), brass); shaft.position.y = 0.9; const crown = new Group(); scene.add(crown);
  add(lathe([[0, 0], [0.5, 0], [0.52, 0.1], [0.24, 0.22], [0.2, 0.4], [0.3, 0.5], [0, 0.56]], 40), brass, crown); const percent = new Group(); percent.position.y = 1.42; crown.add(percent);
  add(merge([new TorusGeometry(0.3, 0.115, 20, 48).translate(-0.46, 0.42, 0), new TorusGeometry(0.3, 0.115, 20, 48).translate(0.46, -0.42, 0), new CapsuleGeometry(0.105, 1.5, 10, 24).rotateZ(-0.62)]), new MeshPhysicalMaterial({ color: '#c24a12', roughness: 0.2, clearcoat: 1 }), percent);

  // hanging price tag: kraft card with a punched corner, brass eyelet and string
  const outline = new Shape(); outline.moveTo(-0.27, -0.94); outline.lineTo(0.27, -0.94); outline.lineTo(0.27, -0.2); outline.lineTo(0.13, 0); outline.lineTo(-0.13, 0); outline.lineTo(-0.27, -0.2); outline.closePath(); const hole = new Path(); hole.absarc(0, -0.13, 0.05, 0, 6.3); outline.holes.push(hole);
  const tagGeo = new ExtrudeGeometry(outline, { depth: 0.022, bevelEnabled: false, curveSegments: 10 }); tagGeo.translate(0, -0.34, -0.011); { const p = tagGeo.attributes.position; const uv = tagGeo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + 0.27) / 0.54, (p.getY(i) + 1.28) / 0.94); }
  const kraft = paint(256, 440, (g, w, h) => {
    g.fillStyle = '#f3d7a6'; g.fillRect(0, 0, w, h); for (let i = 0; i < 1500; i++) { g.fillStyle = `rgba(${rnd() > 0.5 ? '120,70,24' : '255,246,220'},${rnd() * 0.2})`; g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 16, 1); }
    g.strokeStyle = '#a3420f'; g.lineWidth = 5; g.strokeRect(18, 116, w - 36, h - 136); g.fillStyle = '#a3420f'; g.font = `800 104px "${FONT}", Arial`; g.textAlign = 'center'; g.fillText('đ', w / 2, 236);
    for (let x = 46; x < w - 46;) { const b = 2 + rnd() * 8; g.fillStyle = '#3a2517'; g.fillRect(x, 268, b, 86); x += b + 3 + rnd() * 7; } g.fillRect(70, 372, w - 140, 7);
  });
  const tagMat = new MeshStandardMaterial({ map: kraft, roughness: 0.88, side: DoubleSide }); const stringGeo = new CylinderGeometry(0.012, 0.012, 0.46, 5).translate(0, -0.24, 0); const stringMat = new MeshStandardMaterial({ color: '#7a2f12', roughness: 1 }); const eye = new TorusGeometry(0.062, 0.02, 8, 20).translate(0, -0.47, 0);

  // goods on the shelves: gift boxes, jars and tins
  const papers = ['#d8642b', '#f0b54a', '#fff3da', '#7f8f4e', '#a83b22'].map((c) => new MeshStandardMaterial({ map: paper(c, [1, 1], 22), roughness: 0.78 })); const glass = new MeshPhysicalMaterial({ color: '#fff4dc', transparent: true, opacity: 0.32, roughness: 0.05, clearcoat: 1 }); const jam = new MeshPhysicalMaterial({ color: '#b7350f', roughness: 0.2, clearcoat: 0.7 });
  const box = (g, a, r, s, mat) => { const b = new Group(); b.position.set(Math.cos(a) * r, 0, Math.sin(a) * r); b.rotation.y = -a + rnd() * 0.7; g.add(b); const h = s * (0.7 + rnd() * 0.5); add(new RoundedBoxGeometry(s, h, s, 2, 0.02).translate(0, h / 2, 0), mat, b); add(merge([new BoxGeometry(s + 0.02, h + 0.02, s * 0.16).translate(0, h / 2, 0), new BoxGeometry(s * 0.16, h + 0.02, s + 0.02).translate(0, h / 2, 0), new TorusGeometry(s * 0.15, s * 0.045, 8, 20).scale(1, 0.8, 1).translate(-s * 0.14, h + s * 0.13, 0), new TorusGeometry(s * 0.15, s * 0.045, 8, 20).scale(1, 0.8, 1).translate(s * 0.14, h + s * 0.13, 0)]), brass, b); };
  const jar = (g, a, r) => { const j = new Group(); j.position.set(Math.cos(a) * r, 0, Math.sin(a) * r); g.add(j); add(new CylinderGeometry(0.21, 0.21, 0.4, 24).translate(0, 0.23, 0), jam, j); const o = add(lathe([[0, 0], [0.25, 0], [0.27, 0.05], [0.27, 0.48], [0.2, 0.56], [0.2, 0.62]], 28), glass, j); o.castShadow = false; add(new CylinderGeometry(0.23, 0.23, 0.13, 28).translate(0, 0.66, 0), brass, j); };
  const tin = (g, a, r, mat) => { const x = Math.cos(a) * r; const z = Math.sin(a) * r; add(new CylinderGeometry(0.24, 0.24, 0.62, 28).translate(x, 0.32, z), mat, g); add(merge([0.02, 0.33, 0.63].map((y) => new TorusGeometry(0.245, 0.016, 6, 28).rotateX(Math.PI / 2).translate(x, y, z))), brass, g); };

  // the shop behind: boarded wall, plank floor, striped awning, shelves of goods, a row of tags on hooks
  const boards = new MeshStandardMaterial({ map: paint(512, 512, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = ['#f6c987', '#f2c07a', '#f9d093', '#efba72'][(i * 3) % 4]; g.fillRect(i * 64, 0, 64, h); g.fillStyle = 'rgba(110,55,12,.5)'; g.fillRect(i * 64, 0, 3, h); g.fillStyle = 'rgba(255,246,214,.6)'; g.fillRect(i * 64 + 4, 0, 2, h); for (let k = 0; k < 26; k++) { g.fillStyle = `rgba(130,70,22,${rnd() * 0.12})`; g.fillRect(i * 64 + 6 + rnd() * 54, rnd() * h, 1.5, 40 + rnd() * 180); } } }, { repeat: [6, 2] }), roughness: 0.85 });
  add(new BoxGeometry(34, 24, 0.3).translate(0, 12, -4.6), boards); add(new BoxGeometry(34, 1.1, 0.5).translate(0, 0.55, -4.4), rim); add(new BoxGeometry(34, 0.16, 0.62).translate(0, 1.16, -4.4), oak);
  const planks = add(new BoxGeometry(34, 0.2, 14).translate(0, -0.09, 2.5), new MeshStandardMaterial({ ...wood('#c98a4e', '#7d4218', [7, 5]), roughness: 0.6 })); planks.castShadow = false;
  for (const s of [-1, 1]) for (let row = 0; row < 3; row++) {
    const g = new Group(); g.position.set(s * 5.85, 4.1 + row * 3.1, -3.7); scene.add(g); add(new RoundedBoxGeometry(3.7, 0.16, 1.4, 2, 0.05).translate(0, -0.08, 0), oak, g); add(merge([-1.3, 1.3].flatMap((x) => [new BoxGeometry(0.08, 0.8, 0.08).translate(x, -0.55, -0.62), new CylinderGeometry(0.03, 0.03, 1.15, 8).rotateX(1).translate(x, -0.5, -0.12)])), iron, g);
    for (let k = 0; k < 5; k++) { const x = -1.35 + k * 0.68; const kind = (k + row + (s > 0 ? 1 : 0)) % 3; if (kind === 0) jar(g, 0, x); else if (kind === 1) tin(g, 0, x, papers[(k + row * 2) % 5]); else box(g, 0, x, 0.55, papers[(k * 2 + row) % 5]); }
    const hung = []; for (let k = 0; k < 4; k++) hung.push(tagGeo.clone().rotateZ((rnd() - 0.5) * 0.16).translate(-1.2 + k * 0.8, -0.3, 0.72)); add(merge(hung), tagMat, g);
  }
  const canvas = new MeshStandardMaterial({ map: paint(256, 64, (g, w, h) => { g.fillStyle = '#fff4dc'; g.fillRect(0, 0, w, h); g.fillStyle = '#c24a12'; g.fillRect(0, 0, w / 2, h); }, { repeat: [15, 1] }), roughness: 0.9, side: DoubleSide }); add(new BoxGeometry(34, 0.08, 3.4).rotateX(0.62).translate(0, 16.4, -3), canvas); const frill = []; for (let k = 0; k < 30; k++) frill.push(new CylinderGeometry(0.567, 0.567, 0.06, 24, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2).translate(-16.44 + k * 1.134, 15.42, -1.62)); [0, 1].forEach((odd) => add(merge(frill.filter((_, k) => k % 2 === odd)), new MeshStandardMaterial({ color: odd ? '#fff4dc' : '#c24a12', roughness: 0.9, side: DoubleSide })));

  const dummy = new Object3D(); const hot = [];
  const levels = Array.from({ length: LEVELS }, (_, i) => {
    const r = radius(i); const g = new Group(); g.userData.i = i; g.position.y = 1.15 + i * STEP; scene.add(g); const spin = new Group(); g.add(spin);
    const shelf = lathe([[0, 1.3], [r - 0.06, 1.3], [r, 1.34], [r, 1.5], [r - 0.06, 1.55], [0, 1.55]]); const uv = shelf.attributes.uv; const p = shelf.attributes.position; for (let k = 0; k < uv.count; k++) uv.setXY(k, p.getX(k) / 5 + 0.5, p.getZ(k) / 5 + 0.5); add(shelf, oak, spin); add(new TorusGeometry(r, 0.075, 12, 96).rotateX(Math.PI / 2).translate(0, 1.42, 0), rim, spin); add(new TorusGeometry(r + 0.05, 0.022, 8, 96).rotateX(Math.PI / 2).translate(0, 1.3, 0), brass, spin);
    const spokes = []; for (let k = 0; k < 6; k++) { const a = (k / 6) * 6.283; spokes.push(new CylinderGeometry(0.035, 0.05, r * 0.95, 8).rotateZ(Math.PI / 2 - 0.16).translate(r * 0.45, 1.16, 0).rotateY(a)); } add(merge(spokes), iron, spin); add(new CylinderGeometry(0.34, 0.4, 0.5, 28).translate(0, 1.1, 0), brass, spin);
    const goods = new Group(); goods.position.y = 1.55; spin.add(goods); const n = 9 - i; for (let k = 0; k < n; k++) { const a = (k / n) * 6.283 + rnd() * 0.2; const at = r * 0.72; const kind = (k + i) % 4; if (i === LEVELS - 1 && k % 2) continue; if (kind === 0) jar(goods, a, at); else if (kind === 2) tin(goods, a, at, papers[(k + i) % 5]); else box(goods, a, at, 0.5 + rnd() * 0.22, papers[(k * 2 + i) % 5]); }
    const cards = new InstancedMesh(tagGeo, tagMat, TAGS); const strings = new InstancedMesh(stringGeo, stringMat, TAGS); const eyes = new InstancedMesh(eye, brass, TAGS); [cards, strings, eyes].forEach((m) => { m.castShadow = true; m.frustumCulled = false; spin.add(m); });
    // the board in front does not turn with the shelf
    const arm = new Group(); arm.position.set(0, 0.78, r + 0.42); g.add(arm); const W = 3.35; const H = 1.02; const frame = []; for (const s of [-1, 1]) frame.push(new CylinderGeometry(0.035, 0.035, 0.62, 10).rotateX(Math.PI / 2).translate(s * (W / 2 + 0.1), 0, -0.3), new SphereGeometry(0.085, 14, 10).translate(s * (W / 2 + 0.1), 0, 0)); add(merge(frame), brass, arm);
    const flap = new Group(); arm.add(flap); const back = new MeshStandardMaterial({ color: '#fff', roughness: 0.5 }); add(new RoundedBoxGeometry(W + 0.12, H + 0.12, 0.09, 3, 0.04), back, flap); const faces = [0, 1].map((k) => { const c = card(W, H, null, { px: 190, roughness: 0.62 }); c.position.z = k ? -0.05 : 0.05; if (k) c.rotation.x = Math.PI; flap.add(c); return c; });
    return { g, spin, cards, strings, eyes, arm, flap, faces, back, r, n: 0, lift: 0, shown: 0 };
  });

  // on the floor: label roll, coins and a parcel
  const roll = new Group(); roll.position.set(-4.5, 0, 2.6); roll.rotation.y = 0.5; scene.add(roll); add(new CylinderGeometry(0.82, 0.82, 0.62, 48).rotateX(Math.PI / 2).translate(0, 0.82, 0), new MeshStandardMaterial({ map: paint(256, 64, (g, w, h) => { g.fillStyle = '#fff6e2'; g.fillRect(0, 0, w, h); g.fillStyle = '#d2571d'; for (let i = 0; i < 8; i++) g.fillRect(i * 32 + 4, 8, 24, h - 16); }), roughness: 0.7 }), roll); add(new CylinderGeometry(0.32, 0.32, 0.64, 32).rotateX(Math.PI / 2).translate(0, 0.82, 0), rim, roll); add(new BoxGeometry(1.7, 0.02, 0.6).translate(0.85, 0.015, 0), papers[2], roll);
  const coin = merge([new CylinderGeometry(0.36, 0.36, 0.075, 40), new TorusGeometry(0.33, 0.026, 8, 40).rotateX(Math.PI / 2).translate(0, 0.04, 0)]); [[4.35, 2.5, 9], [4.95, 1.75, 6], [5.1, 2.75, 4]].forEach(([x, z, n]) => { for (let k = 0; k < n; k++) { const c = add(coin, brass); c.position.set(x + (rnd() - 0.5) * 0.07, 0.04 + k * 0.083, z + (rnd() - 0.5) * 0.07); } }); { const c = add(coin, brass); c.position.set(3.85, 0.35, 3.35); c.rotation.set(1.2, 0.4, 0); }
  const parcels = new Group(); parcels.position.set(-5, 0, -0.4); scene.add(parcels); box(parcels, 0, 0, 1.5, papers[0]);
  const warm = new PointLight('#ffb457', 22, 14, 1.6); warm.position.set(0, 6, 7); scene.add(warm);

  let items = []; const face = (c, color, text, big, small) => c.redraw((g, w, h) => { g.fillStyle = color; g.fillRect(0, 0, w, h); g.fillStyle = text; g.textAlign = 'center'; fit(g, big, w / 2, 0.45, w - 0.24, 0.43, FONT, 800); fit(g, small, w / 2, 0.9, w - 0.24, 0.35, FONT, 800); });
  const relabel = () => { items.forEach((it, i) => { face(levels[i].faces[0], '#fff7e6', '#3a1403', it.label, it.front); face(levels[i].faces[1], it.color, '#ffffff', it.back, 'giá bình quân'); levels[i].back.color.set(it.color); }); redraw(); }; document.fonts?.load(`800 20px "${FONT}"`).then(relabel);
  const spare = new Color();
  return {
    eye: [0, 9.2, 36.5], look: [0, 7.6, 0], fov: 27.5, aspect: 0.78, sway: 3, hot,
    setData(d) {
      items = (d?.items || []).slice(0, LEVELS); hot.length = 0; const most = Math.max(1, ...items.map((x) => x.count));
      levels.forEach((l, i) => { const it = items[i]; l.g.visible = !!it; if (!it) return; hot.push(l.g); l.n = clamp(Math.round((it.count / most) * TAGS), 2, TAGS); l.cards.count = l.strings.count = l.eyes.count = l.n; spare.set(it.color).lerp(new Color('#fff'), 0.55); for (let k = 0; k < l.n; k++) l.cards.setColorAt(k, k % 3 ? new Color('#fff') : spare); if (l.cards.instanceColor) l.cards.instanceColor.needsUpdate = true; });
      const n = items.length || LEVELS; shaft.scale.y = 1.75 + n * STEP - 0.2; crown.position.y = 1.15 + n * STEP + 0.7; relabel();
    },
    update(t, dt, { open, mouse, live, ground }) {
      percent.rotation.y = t * 0.7 + mouse.x; percent.position.y = 1.42 + Math.sin(t * 1.4) * 0.05;
      levels.forEach((l, i) => {
        if (!l.g.visible) return; const e = 1 - Math.pow(0.87, dt); l.lift += ((open === i ? 1 : 0) - l.lift) * e; const dir = i % 2 ? -1 : 1; l.spin.rotation.y += dir * dt * 0.0024 * (1 + l.lift * 3) + (live ? mouse.x * 0.0006 * dt : 0);
        // the board turns over every few seconds, one level after another
        const beat = (t * 0.17 + i * 0.13) % 2; const side = beat < 1 ? ease(clamp(beat * 14, 0, 1)) : 1 + ease(clamp((beat - 1) * 14, 0, 1)); l.flap.rotation.x = side * Math.PI + Math.sin(t * 1.7 + i) * 0.035; l.arm.position.z = l.r + 0.42 + l.lift * 0.4; l.arm.scale.setScalar(1 + l.lift * 0.07);
        for (let k = 0; k < l.n; k++) { const a = (k / l.n) * 6.283; const sw = Math.sin(t * 1.9 + k * 1.7 + i) * (0.07 + l.lift * 0.22); dummy.position.set(Math.cos(a) * (l.r + 0.03), 1.32, Math.sin(a) * (l.r + 0.03)); dummy.rotation.set(sw * 0.6 - 0.04, Math.PI / 2 - a, sw, 'YXZ'); dummy.updateMatrix(); l.cards.setMatrixAt(k, dummy.matrix); l.strings.setMatrixAt(k, dummy.matrix); l.eyes.setMatrixAt(k, dummy.matrix); }
        l.cards.instanceMatrix.needsUpdate = l.strings.instanceMatrix.needsUpdate = l.eyes.instanceMatrix.needsUpdate = true;
      });
      warm.position.x += ((live ? clamp(ground.x, -6, 6) : Math.sin(t * 0.5) * 4) - warm.position.x) * 0.06 * dt; warm.position.y = 6 + mouse.y * 4; redraw();
    },
  };
}
