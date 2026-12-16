// Ship and station shapes for the deck's 3D holograms, read at runtime from the player's own game files.
// Nothing here is shipped with Vantage: the meshes are built on the player's PC from their install.
//
// A ship or station module is a macro (assets/.../macros/<macro>.xml) pointing at a component
// (<component ref="ship_tel_s_fighter_01"/>). The component file lists parts in <connection> elements, each with
// an offset (position and quaternion) and optionally a parent part. A part's mesh is
// <geometry folder>/<part>-lodN.xmf; Vantage takes the lowest detail available (lod3 before lod0), which
// suits a hologram and keeps the deck light.
//
// .xmf (header "XUMF"), as far as Vantage needs it:
//   byte 6: header size; 8: chunk count; 9: chunk-descriptor size; 10: material count; 11: material size.
//   Chunk descriptors follow the header, then materials, then the data block.
//   Descriptor (u32s): 0 kind (0 vertices, 30 indices), 8 offset in the data block, 12 zlib-compressed (0/1),
//   20 format, 24 stored size, 28 item count, 32 item size.
//   Vertices start with the position as three floats. Indices are 16-bit (item size 2) or 32-bit (4).
// Coordinates are the game's: metres, x right, y up, z forward (left-handed).

import { inflateSync } from 'node:zlib';
import type { Catalog } from './catalog.ts';

export interface Mesh {
  /** x, y, z per vertex, metres. */
  positions: Float32Array;
  /** Triangles. */
  indices: Uint32Array;
}

export interface Transform {
  x: number; y: number; z: number;
  /** Quaternion; identity when absent. */
  qx: number; qy: number; qz: number; qw: number;
}

const IDENTITY: Transform = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 };

/** Decode one .xmf: positions and triangle indices only. */
export function readXmf(b: Buffer): Mesh | null {
  if (b.length < 64 || b.toString('latin1', 0, 4) !== 'XUMF') return null;
  const headerSize = b[6], chunks = b[8], chunkSize = b[9], mats = b[10], matSize = b[11];
  const dataStart = headerSize + chunks * chunkSize + mats * matSize;
  let positions: Float32Array | null = null;
  let indices: Uint32Array | null = null;
  for (let c = 0; c < chunks; c++) {
    const d = headerSize + c * chunkSize;
    const kind = b.readUInt32LE(d), off = b.readUInt32LE(d + 8), compressed = b.readUInt32LE(d + 12);
    const stored = b.readUInt32LE(d + 24), count = b.readUInt32LE(d + 28), item = b.readUInt32LE(d + 32);
    if (kind !== 0 && kind !== 30) continue;
    if (kind === 0 && positions) continue; // first vertex chunk only
    if (kind === 30 && indices) continue;
    const raw = b.subarray(dataStart + off, dataStart + off + stored);
    let data: Buffer;
    try { data = compressed ? inflateSync(raw) : raw; } catch { return null; }
    if (data.length < count * item) return null;
    if (kind === 0) {
      if (item < 12) return null;
      positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        positions[i * 3] = data.readFloatLE(i * item);
        positions[i * 3 + 1] = data.readFloatLE(i * item + 4);
        positions[i * 3 + 2] = data.readFloatLE(i * item + 8);
      }
    } else {
      indices = new Uint32Array(count);
      if (item === 2) for (let i = 0; i < count; i++) indices[i] = data.readUInt16LE(i * 2);
      else if (item === 4) for (let i = 0; i < count; i++) indices[i] = data.readUInt32LE(i * 4);
      else return null;
    }
  }
  if (!positions || !indices) return null;
  const n = positions.length / 3;
  for (const i of indices) if (i >= n) return null; // not a plain triangle list we understand
  return { positions, indices };
}

/** Quaternion rotate v (in place) then translate: t ∘ v. */
function apply(t: Transform, v: [number, number, number]): void {
  const [x, y, z] = v;
  const { qx, qy, qz, qw } = t;
  // v' = q v q*
  const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
  v[0] = ix * qw + iw * -qx + iy * -qz - iz * -qy + t.x;
  v[1] = iy * qw + iw * -qy + iz * -qx - ix * -qz + t.y;
  v[2] = iz * qw + iw * -qz + ix * -qy - iy * -qx + t.z;
}

/** parent ∘ child. */
export function compose(p: Transform, c: Transform): Transform {
  const v: [number, number, number] = [c.x, c.y, c.z];
  apply(p, v);
  return {
    x: v[0], y: v[1], z: v[2],
    qw: p.qw * c.qw - p.qx * c.qx - p.qy * c.qy - p.qz * c.qz,
    qx: p.qw * c.qx + p.qx * c.qw + p.qy * c.qz - p.qz * c.qy,
    qy: p.qw * c.qy - p.qx * c.qz + p.qy * c.qw + p.qz * c.qx,
    qz: p.qw * c.qz + p.qx * c.qy - p.qy * c.qx + p.qz * c.qw
  };
}

/** X4 rotation in degrees (yaw about y, pitch about x, roll about z) as a quaternion, applied yaw, then pitch, then roll. */
export function fromYawPitchRoll(t: { x: number; y: number; z: number }, yaw = 0, pitch = 0, roll = 0): Transform {
  const r = Math.PI / 180;
  const qy = { x: 0, y: Math.sin((yaw * r) / 2), z: 0, w: Math.cos((yaw * r) / 2) };
  const qp = { x: Math.sin((pitch * r) / 2), y: 0, z: 0, w: Math.cos((pitch * r) / 2) };
  const qr = { x: 0, y: 0, z: Math.sin((roll * r) / 2), w: Math.cos((roll * r) / 2) };
  const yp = compose({ ...IDENTITY, qx: qy.x, qy: qy.y, qz: qy.z, qw: qy.w }, { ...IDENTITY, qx: qp.x, qy: qp.y, qz: qp.z, qw: qp.w });
  const ypr = compose(yp, { ...IDENTITY, qx: qr.x, qy: qr.y, qz: qr.z, qw: qr.w });
  return { ...ypr, x: t.x, y: t.y, z: t.z };
}

/** Joins meshes under transforms into one. */
export class MeshBuilder {
  private pos: number[] = [];
  private idx: number[] = [];

  add(m: Mesh, t: Transform): void {
    const base = this.pos.length / 3;
    const v: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < m.positions.length; i += 3) {
      v[0] = m.positions[i]; v[1] = m.positions[i + 1]; v[2] = m.positions[i + 2];
      apply(t, v);
      this.pos.push(v[0], v[1], v[2]);
    }
    for (const i of m.indices) this.idx.push(i + base);
  }

  get empty(): boolean { return this.idx.length === 0; }

  build(): Mesh {
    return { positions: Float32Array.from(this.pos), indices: Uint32Array.from(this.idx) };
  }
}

/** Parts that add detail or effects but not shape. */
const SKIP_PART = /wreck|bounding_box|collision_box|^fx_|_fx_|glass|decal|poslights|lights|^dummy|^detail_|^xs_dock|hatch|landinggear|_collision|^door|^anim_door|^shield/i;

interface PartDef {
  name: string;
  parent: string | null;
  offset: Transform;
}

const num = (s: string | undefined, d = 0) => (s === undefined ? d : Number(s));

export class ModelLibrary {
  private cat: Catalog;
  /** basename (no .xml) -> path, for macros and components. */
  private xmlByName = new Map<string, string>();
  private meshCache = new Map<string, Mesh | null>();
  private componentCache = new Map<string, Mesh | null>();

  constructor(cat: Catalog) {
    this.cat = cat;
    for (const p of cat.list(/^assets\/.*\.xml$/i)) {
      const name = p.slice(p.lastIndexOf('/') + 1, -4);
      if (!this.xmlByName.has(name)) this.xmlByName.set(name, p);
    }
  }

  /** The component a macro uses, e.g. ship_tel_s_fighter_01_a_macro -> ship_tel_s_fighter_01. */
  async componentOf(macro: string): Promise<string | null> {
    const path = this.xmlByName.get(macro.toLowerCase());
    if (!path) return null;
    const xml = (await this.cat.readAny(path))?.toString('utf8') ?? '';
    return /<component\s+ref="([^"]+)"/i.exec(xml)?.[1]?.toLowerCase() ?? null;
  }

  /** One component's shape, all parts joined, in component space. */
  async component(name: string): Promise<Mesh | null> {
    const key = name.toLowerCase();
    if (this.componentCache.has(key)) return this.componentCache.get(key)!;
    const result = await this.buildComponent(key).catch(() => null);
    this.componentCache.set(key, result);
    return result;
  }

  /** A macro's shape (ship or station module). */
  async macro(macro: string): Promise<Mesh | null> {
    const comp = await this.componentOf(macro);
    return comp ? this.component(comp) : null;
  }

  private async buildComponent(name: string): Promise<Mesh | null> {
    const path = this.xmlByName.get(name);
    if (!path) return null;
    const xml = (await this.cat.readAny(path))?.toString('utf8');
    if (!xml) return null;
    // Paths can use doubled backslashes, and DLC ones start "extensions\<dlc>\", which the extension's archive leaves out.
    const geo = /<source\s+geometry="([^"]+)"/i.exec(xml)?.[1]?.replace(/[\\/]+/g, '/').replace(/^extensions\/[^/]+\//i, '').toLowerCase();
    if (!geo) return null;

    const parts = new Map<string, PartDef>();
    for (const m of xml.matchAll(/<connection\s([^>]*)>([\s\S]*?)<\/connection>/g)) {
      const attrs = m[1], body = m[2];
      const partName = /<part\s+name="([^"]+)"/.exec(body)?.[1];
      if (!partName || /<part\s+name="[^"]+"\s+ref=/.test(body)) continue;
      const parent = /\bparent="([^"]+)"/.exec(attrs)?.[1] ?? null;
      // The connection's own offset (before <parts>) places the part.
      const head = body.slice(0, body.indexOf('<parts'));
      const p = /<position\s+x="([^"]+)"\s+y="([^"]+)"\s+z="([^"]+)"/.exec(head);
      const q = /<quaternion\s+qx="([^"]+)"\s+qy="([^"]+)"\s+qz="([^"]+)"\s+qw="([^"]+)"/.exec(head);
      parts.set(partName, {
        name: partName,
        parent,
        offset: { x: num(p?.[1]), y: num(p?.[2]), z: num(p?.[3]), qx: num(q?.[1]), qy: num(q?.[2]), qz: num(q?.[3]), qw: num(q?.[4], 1) }
      });
    }

    const world = new Map<string, Transform>();
    const resolve = (n: string, depth = 0): Transform => {
      const done = world.get(n);
      if (done) return done;
      const part = parts.get(n);
      if (!part || depth > 20) return IDENTITY;
      const t = part.parent && parts.has(part.parent) ? compose(resolve(part.parent, depth + 1), part.offset) : part.offset;
      world.set(n, t);
      return t;
    };

    const out = new MeshBuilder();
    for (const part of parts.values()) {
      if (SKIP_PART.test(part.name)) continue;
      const mesh = await this.partMesh(geo, part.name);
      if (mesh) out.add(mesh, resolve(part.name));
    }
    return out.empty ? null : out.build();
  }

  private async partMesh(geo: string, part: string): Promise<Mesh | null> {
    for (const lod of ['lod3', 'lod2', 'lod1', 'lod0']) {
      const file = `${geo}/${part}-${lod}.xmf`.toLowerCase();
      if (!this.cat.hasAny(file)) continue;
      if (this.meshCache.has(file)) return this.meshCache.get(file)!;
      const buf = await this.cat.readAny(file);
      const mesh = buf ? readXmf(buf) : null;
      this.meshCache.set(file, mesh);
      return mesh;
    }
    return null;
  }
}

/** Mesh to bytes for the deck: u32 vertex count, u32 index count, f32 radius, positions (f32), indices (u32). */
export function packMesh(m: Mesh): Buffer {
  let r = 0;
  for (let i = 0; i < m.positions.length; i += 3) r = Math.max(r, Math.hypot(m.positions[i], m.positions[i + 1], m.positions[i + 2]));
  const head = Buffer.alloc(12);
  head.writeUInt32LE(m.positions.length / 3, 0);
  head.writeUInt32LE(m.indices.length, 4);
  head.writeFloatLE(r, 8);
  return Buffer.concat([head, Buffer.from(m.positions.buffer, m.positions.byteOffset, m.positions.byteLength), Buffer.from(m.indices.buffer, m.indices.byteOffset, m.indices.byteLength)]);
}
