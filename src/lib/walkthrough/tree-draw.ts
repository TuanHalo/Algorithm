/**
 * Drawing trees by composing existing entities (`.migration-contract.md` §5.1).
 * Nothing here is new to the engine: every node is a one-cell array keyed by
 * the node's identity, every edge a parent → child `link`. Positions are
 * chosen in screen space (root on top, children below) and converted back to
 * floor coordinates, so the tree reads as a tree in the isometric view, as
 * heap sort's tree does. Cards (`map`, `vars`) and notes are placed by their
 * on-screen top-left corner the same way, so they sit beside the tree.
 *
 * Walkthrough files import this module; it lives outside `src/walkthroughs/`
 * because every file there is loaded as a walkthrough.
 */
import { arr, link, map, note, vars } from './helpers';
import { CELL } from './layout';
import type { ArrayEntity, Entity, LinkEntity, MapEntity, MapEntry, NoteEntity, ScalarValue, Tone, VarRow, VarsEntity } from './types';

const COS30 = Math.cos(Math.PI / 6);
/** Table rows are 32px tall with 6px gaps (layout.ts). */
const ROW_PITCH = 38;
/** Notes stand 10px above their footprint in the 3D view (iso-stage.ts). */
const NOTE_LIFT = 10;
/** Horizontal screen distance between neighbouring columns, and vertical distance between levels. */
export const COL_W = 60;
export const LEVEL_H = 95;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Floor point whose projection is the screen point (sx, sy): screen = ((x − y)·cos30°, (x + y) / 2). */
function unproject(sx: number, sy: number): Point {
  const a = sx / COS30;
  const b = 2 * sy;
  return { x: (a + b) / 2, y: (b - a) / 2 };
}

/** Floor corner of a cell whose block centre lands on the screen point (sx, sy). */
export function cellAt(sx: number, sy: number): Point {
  const c = unproject(sx, sy);
  return { x: Math.round(c.x - CELL / 2), y: Math.round(c.y - CELL / 2) };
}

/** Floor corner of a row of cells whose first block centre lands on (sx, sy). */
export const rowAt = cellAt;

/**
 * Floor origin of a table whose upright card has its top-left corner at the
 * screen point (left, top). Cards are centred on their floor footprint, so the
 * footprint moves when the row count changes while the card stays put.
 */
export function cardAt(left: number, top: number, width: number, rows: number): Point {
  const w = width + 4;
  const h = Math.max(1, rows) * ROW_PITCH - 4;
  const c = unproject(left + w / 2, top + h / 2);
  return { x: Math.round(c.x - w / 2 + 2), y: Math.round(c.y - h / 2) };
}

/** Width a note gets for its text (layout.ts: 7.2px per character plus padding). */
export function noteWidth(text: string): number {
  return Math.max(...text.split('\n').map((l) => l.length * 7.2)) + 28;
}

/** Floor origin of a note whose card has its top-left corner at the screen point (left, top). */
export function noteAt(left: number, top: number, text: string): Point {
  const w = noteWidth(text);
  const h = text.split('\n').length * 18 + 16;
  const c = unproject(left + w / 2, top + h / 2 + NOTE_LIFT);
  return { x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2) };
}

/** A note placed by its screen top-left corner. */
export function screenNote(id: string, left: number, top: number, text: string, tone: Tone = 'note'): NoteEntity {
  const p = noteAt(left, top, text);
  return note(id, p.x, p.y, text, { tone });
}

/** A `map` card placed by its screen top-left corner. */
export function screenMap(
  id: string,
  left: number,
  top: number,
  label: string,
  entries: readonly MapEntry[],
  width: number,
  codeVar?: string,
): MapEntity {
  const p = cardAt(left, top, width, entries.length);
  return map(id, p.x, p.y, label, entries, { width, ...(codeVar ? { codeVar } : {}) });
}

/** A `vars` card placed by its screen top-left corner. */
export function screenVars(id: string, left: number, top: number, rows: readonly VarRow[], width: number, label = 'variables'): VarsEntity {
  const p = cardAt(left, top, width, rows.length);
  return vars(id, p.x, p.y, rows, { label, width });
}

/** A row of cells placed so its first block is centred on the screen point (sx, sy). */
export function screenArray(
  id: string,
  sx: number,
  sy: number,
  values: readonly ScalarValue[],
  options: Partial<Omit<ArrayEntity, 'type' | 'id' | 'x' | 'y' | 'values'>> = {},
): ArrayEntity {
  const p = rowAt(sx, sy);
  return arr(id, p.x, p.y, values, options);
}

/** One node to draw. `col` and `depth` are grid positions; the caller decides them (e.g. inorder rank). */
export interface DrawNode {
  /** Stable identity: the node's entity id is `node-<key>`, so it slides when it moves. */
  readonly key: string | number;
  readonly value: ScalarValue;
  readonly col: number;
  readonly depth: number;
  /** Key of the parent node; draws the edge parent → this node. */
  readonly parent?: string | number;
  readonly tone?: Tone;
  /** Text under the block (a return value, a height, a range); none by default. */
  readonly sub?: ScalarValue;
  readonly codeVar?: string;
  readonly edgeTone?: Tone;
  readonly edgeDashed?: boolean;
  readonly edgeLabel?: string;
}

/** Where a tree is drawn: the screen point of column 0, depth 0, and the grid spacing. */
export interface TreeFrame {
  readonly sx: number;
  readonly sy: number;
  readonly colW?: number;
  readonly levelH?: number;
}

export const nodeId = (key: string | number): string => `node-${key}`;

/** Screen centre of a grid position. */
export function nodeScreen(col: number, depth: number, frame: TreeFrame): Point {
  return { x: frame.sx + col * (frame.colW ?? COL_W), y: frame.sy + depth * (frame.levelH ?? LEVEL_H) };
}

/**
 * Entities for a tree: one one-cell array per node (id `node-<key>`) and one
 * link per edge (id `edge-<child key>`, so an edge that changes parent
 * re-routes instead of being redrawn). Nodes come before edges so links can
 * find their ends.
 */
export function treeEntities(nodes: readonly DrawNode[], frame: TreeFrame): Entity[] {
  const out: Entity[] = [];
  const edges: LinkEntity[] = [];
  for (const n of nodes) {
    const s = nodeScreen(n.col, n.depth, frame);
    const p = cellAt(s.x, s.y);
    out.push(
      arr(nodeId(n.key), p.x, p.y, [n.value], {
        tones: { 0: n.tone ?? 'default' },
        ...(n.sub === undefined ? { showIndex: false } : { indexLabels: [n.sub] }),
        ...(n.codeVar ? { codeVar: n.codeVar } : {}),
      }),
    );
    if (n.parent !== undefined) {
      edges.push(
        link(`edge-${n.key}`, { entity: nodeId(n.parent) }, { entity: nodeId(n.key) }, {
          tone: n.edgeTone ?? 'default',
          ...(n.edgeDashed ? { dashed: true } : {}),
          ...(n.edgeLabel ? { label: n.edgeLabel } : {}),
        }),
      );
    }
  }
  return [...out, ...edges];
}

/** Screen box a tree occupies (block centres ± half a block). */
export function treeBox(nodes: readonly Pick<DrawNode, 'col' | 'depth'>[], frame: TreeFrame): { left: number; right: number; bottom: number } {
  const pts = nodes.map((n) => nodeScreen(n.col, n.depth, frame));
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return {
    left: Math.min(frame.sx, ...xs) - 42,
    right: Math.max(frame.sx, ...xs) + 42,
    bottom: Math.max(frame.sy, ...ys) + 40,
  };
}

/** A binary tree node built from a trace input. `key` is its level-order slot, so it never changes. */
export interface BinNode {
  readonly key: number;
  val: number;
  left?: BinNode;
  right?: BinNode;
}

/**
 * Builds a binary tree from level-order values, LeetCode style: each real node
 * takes the next two values as its children, and `empty` marks a missing child.
 */
export function fromLevelOrder(values: readonly number[], empty = -1): BinNode | undefined {
  if (values.length === 0 || values[0] === empty) return undefined;
  const root: BinNode = { key: 0, val: values[0] ?? 0 };
  const queue: BinNode[] = [root];
  let i = 1;
  while (queue.length > 0 && i < values.length) {
    const parent = queue.shift();
    if (!parent) break;
    for (const side of ['left', 'right'] as const) {
      if (i >= values.length) break;
      const v = values[i];
      if (v !== undefined && v !== empty) {
        const child: BinNode = { key: i, val: v };
        parent[side] = child;
        queue.push(child);
      }
      i += 1;
    }
  }
  return root;
}

/** Every node of a tree with its inorder rank (column), depth and parent key. */
export interface Placed {
  readonly node: BinNode;
  readonly col: number;
  readonly depth: number;
  readonly parent?: number;
}

/** Places a binary tree: column = inorder rank, so no two nodes share a column and the tree never crosses itself. */
export function placeInorder(root: BinNode | undefined): Placed[] {
  const out: Placed[] = [];
  const walk = (n: BinNode | undefined, depth: number, parent?: number): void => {
    if (!n) return;
    walk(n.left, depth + 1, n.key);
    out.push({ node: n, col: out.length, depth, ...(parent !== undefined ? { parent } : {}) });
    walk(n.right, depth + 1, n.key);
  };
  walk(root, 0);
  return out;
}

/** Number of nodes and height (levels − 1, −1 when empty). */
export function treeSize(root: BinNode | undefined): { n: number; height: number } {
  if (!root) return { n: 0, height: -1 };
  const l = treeSize(root.left);
  const r = treeSize(root.right);
  return { n: 1 + l.n + r.n, height: 1 + Math.max(l.height, r.height) };
}

/** Parses a level-order trace input, with friendly errors. */
export function parseLevelOrder(input: unknown, maxNodes = 7, empty = -1): BinNode {
  if (!Array.isArray(input) || input.length === 0) throw new Error('Enter the tree in level order, for example 4, 2, 6, 1, 3.');
  const values = input.filter((v): v is number => typeof v === 'number');
  if (values[0] === empty) throw new Error(`The root can't be empty (${empty}).`);
  if (values.some((v) => v < empty)) throw new Error(`Use whole numbers from 0 up; ${empty} marks an empty spot.`);
  const root = fromLevelOrder(values, empty);
  if (!root) throw new Error('Enter at least one value.');
  const { n, height } = treeSize(root);
  if (n > maxNodes) throw new Error(`Keep the tree to ${maxNodes} nodes so it fits on the stage.`);
  if (height > 3) throw new Error('Keep the tree to 4 levels so it fits on the stage.');
  return root;
}
