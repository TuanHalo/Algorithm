/**
 * Decision trees for backtracking stories (.migration-contract.md §5.1).
 *
 * Composes existing entities only: every call is a one-cell array (a block),
 * every parent → child edge is a `link`, and the running call gets a `note`
 * band. The tree is laid out in **screen space** (root on top, one level per
 * depth, leaves side by side) and converted to floor coordinates, the same
 * trick heap sort uses, so it reads as a tree in the isometric view.
 */
import { arr, link, range } from './helpers';
import { CELL, textWidth } from './layout';
import type { Entity, Tone } from './types';

const COS30 = Math.cos(Math.PI / 6);

/** The floor corner whose block centre projects to the screen point (sx, sy). */
export function floorAt(sx: number, sy: number): { x: number; y: number } {
  // iso(x + CELL/2, y + CELL/2) = ((x − y)·cos30°, (x + y + CELL)/2)
  const a = sx / COS30;
  const b = 2 * sy - CELL;
  return { x: Math.round((a + b) / 2), y: Math.round((b - a) / 2) };
}

/** One call of the search, listed in the order the calls happen (DFS pre-order). */
export interface TreeNode {
  readonly id: string;
  readonly parent?: string;
}

export interface PlacedNode {
  readonly id: string;
  readonly parent?: string;
  readonly depth: number;
  /** Screen position of the block's centre. */
  readonly sx: number;
  readonly sy: number;
  /** Floor corner of the block. */
  readonly x: number;
  readonly y: number;
}

export interface TreeLayout {
  /** Screen x of the leftmost leaf's centre. */
  readonly left: number;
  /** Screen y of the root's centre. */
  readonly top: number;
  /** Screen distance between neighbouring leaves. */
  readonly slot: number;
  /** Screen distance between levels. */
  readonly level: number;
}

/**
 * Tidy layout: leaves take consecutive slots from left to right, and every
 * parent sits centred over its first and last child.
 */
export function placeTree(nodes: readonly TreeNode[], o: TreeLayout): ReadonlyMap<string, PlacedNode> {
  const kids = new Map<string, string[]>();
  for (const n of nodes) {
    if (n.parent === undefined) continue;
    const list = kids.get(n.parent) ?? [];
    list.push(n.id);
    kids.set(n.parent, list);
  }
  const slotOf = new Map<string, number>();
  const depthOf = new Map<string, number>();
  let next = 0;
  const walk = (id: string, depth: number): number => {
    depthOf.set(id, depth);
    const children = kids.get(id) ?? [];
    let slot: number;
    if (children.length === 0) {
      slot = next;
      next += 1;
    } else {
      const slots = children.map((c) => walk(c, depth + 1));
      slot = ((slots[0] ?? 0) + (slots.at(-1) ?? 0)) / 2;
    }
    slotOf.set(id, slot);
    return slot;
  };
  for (const n of nodes) if (n.parent === undefined) walk(n.id, 0);

  const placed = new Map<string, PlacedNode>();
  for (const n of nodes) {
    const depth = depthOf.get(n.id) ?? 0;
    const sx = o.left + (slotOf.get(n.id) ?? 0) * o.slot;
    const sy = o.top + depth * o.level;
    placed.set(n.id, { id: n.id, ...(n.parent !== undefined ? { parent: n.parent } : {}), depth, sx, sy, ...floorAt(sx, sy) });
  }
  return placed;
}

/** How one visible call looks in a step. */
export interface NodeView {
  readonly id: string;
  /** Text on the block, e.g. the call's `path`. */
  readonly text: string;
  /** Small text in front of the block, e.g. the choice that led here. */
  readonly sub?: string;
  readonly tone: Tone;
  /** Tone of the edge from the parent (default: `default`). */
  readonly edge?: Tone;
  /** Dashed edge: a pruned branch. */
  readonly dashed?: boolean;
}

export const nodeId = (id: string): string => `node-${id}`;

/** Entities for the visible calls: blocks, parent → child edges, and a band on the running call. */
export function treeEntities(placed: ReadonlyMap<string, PlacedNode>, views: readonly NodeView[], running?: string): Entity[] {
  const out: Entity[] = [];
  const visible = new Set(views.map((v) => v.id));
  for (const v of views) {
    const p = placed.get(v.id);
    if (!p) continue;
    out.push(
      arr(nodeId(v.id), p.x, p.y, [v.text], {
        tones: { 0: v.tone },
        ...(v.sub !== undefined ? { indexLabels: [v.sub] } : { showIndex: false }),
      }),
    );
  }
  for (const v of views) {
    const p = placed.get(v.id);
    if (!p || p.parent === undefined || !visible.has(p.parent)) continue;
    out.push(link(`edge-${v.id}`, { entity: nodeId(p.parent) }, { entity: nodeId(v.id) }, { tone: v.edge ?? 'default', ...(v.dashed ? { dashed: true } : {}) }));
  }
  if (running !== undefined && visible.has(running)) out.push(range('call', nodeId(running), 0, 0, 'note'));
  return out;
}

/** Screen-space bounding box of placed nodes (block centres ± half a block), for placing notes and panels. */
export function treeBounds(placed: ReadonlyMap<string, PlacedNode>): { left: number; right: number; top: number; bottom: number } {
  const all = [...placed.values()];
  const half = CELL * COS30;
  return {
    left: Math.min(...all.map((p) => p.sx)) - half,
    right: Math.max(...all.map((p) => p.sx)) + half,
    top: Math.min(...all.map((p) => p.sy)) - CELL / 2,
    bottom: Math.max(...all.map((p) => p.sy)) + CELL / 2,
  };
}

/**
 * Floor corner for a `note` whose card should show its top-left corner at the
 * screen point (sx, sy). Notes stand centred on their floor footprint, lifted
 * 10px, so this inverts that placement.
 */
export function noteFloorAt(sx: number, sy: number, text: string): { x: number; y: number } {
  const lines = text.split('\n');
  const w = Math.max(...lines.map((l) => textWidth(l))) + 28;
  const h = lines.length * 18 + 16;
  const cx = sx + w / 2;
  const cy = sy + h / 2 + 10;
  // Inverse of iso(x, y) = ((x − y)·cos30°, (x + y)/2)
  const a = cx / COS30;
  const b = 2 * cy;
  return { x: Math.round((a + b) / 2 - w / 2), y: Math.round((b - a) / 2 - h / 2) };
}
