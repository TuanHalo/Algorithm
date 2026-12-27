import { defineWalkthrough } from '../../../lib/walkthrough/helpers';
import {
  type BinNode,
  type DrawNode,
  type Placed,
  fromLevelOrder,
  parseLevelOrder,
  placeInorder,
  screenArray,
  screenMap,
  screenNote,
  screenVars,
  treeBox,
  treeEntities,
} from '../../../lib/walkthrough/tree-draw';
import type { Entity, Step, Tone } from '../../../lib/walkthrough/types';

type Mode = 'preorder' | 'inorder' | 'postorder';
const MODES: readonly Mode[] = ['preorder', 'inorder', 'postorder'];

/** One call on the call stack: a node (or None under `parent`), and the line it waits on. */
interface Frame {
  readonly key?: number;
  readonly label: string;
  readonly at?: number;
}

interface DfsState {
  readonly placed: readonly Placed[];
  readonly mode: Mode;
  readonly stack: readonly Frame[];
  /** Values recorded so far, with the node key each came from. */
  readonly order: readonly { readonly v: number; readonly key: number }[];
  /** The last value in `order` was appended in this step. */
  readonly added?: boolean;
  /** A running call on None: the parent's key and which side. */
  readonly ghost?: { readonly parent: number; readonly side: 'left' | 'right' };
  readonly note?: string;
  readonly noteTone?: Tone;
  /** Hide the call stack and variables (before the code has them). */
  readonly bare?: boolean;
  /** Override node tones (idea chapter). */
  readonly tones?: Readonly<Record<number, Tone>>;
}

/** Map rows need unique keys; equal values on one path get trailing spaces, which don't show. */
function uniqueLabels(labels: readonly string[]): string[] {
  const seen = new Map<string, number>();
  return labels.map((l) => {
    const k = seen.get(l) ?? 0;
    seen.set(l, k + 1);
    return l + ' '.repeat(k);
  });
}

/** Scene: the tree with the running call and its waiting callers, `order` under it, the call stack and variables on the right. */
function scene(s: DfsState): Entity[] {
  const frame = { sx: -((s.placed.length - 1) / 2) * 60, sy: 0 };
  const box = treeBox(s.placed, frame);
  const running = s.stack.at(-1);
  const waiting = new Set(s.stack.slice(0, -1).flatMap((f) => (f.key === undefined ? [] : [f.key])));
  const rank = new Map(s.order.map((o, i) => [o.key, i + 1] as const));
  const colOf = new Map(s.placed.map((p) => [p.node.key, p] as const));

  const nodes: DrawNode[] = s.placed.map((p) => {
    const k = p.node.key;
    const isRunning = !s.ghost && running?.key === k;
    const tone: Tone = s.tones?.[k] ?? (isRunning ? 'active' : waiting.has(k) ? 'compare' : rank.has(k) ? 'done' : 'default');
    const onPath = waiting.has(k) || isRunning;
    return {
      key: k,
      value: p.node.val,
      col: p.col,
      depth: p.depth,
      tone,
      ...(rank.has(k) ? { sub: `#${rank.get(k)}` } : {}),
      ...(p.parent !== undefined ? { parent: p.parent, edgeTone: isRunning ? 'active' : onPath ? 'compare' : 'default' } : {}),
      ...(isRunning ? { codeVar: 'node' } : {}),
    } satisfies DrawNode;
  });
  if (s.ghost) {
    const parent = colOf.get(s.ghost.parent);
    if (parent) {
      nodes.push({
        key: 'none',
        value: 'None',
        col: parent.col + (s.ghost.side === 'left' ? -0.5 : 0.5),
        depth: parent.depth + 1,
        tone: 'active',
        parent: s.ghost.parent,
        edgeTone: 'active',
        edgeDashed: true,
        codeVar: 'node',
      });
    }
  }
  const entities: Entity[] = treeEntities(nodes, frame);

  // `order` under the tree: one block per recorded value, keyed by its node so it never relabels.
  const orderTones: Record<number, Tone> = {};
  s.order.forEach((_, i) => {
    orderTones[i] = s.added && i === s.order.length - 1 ? 'active' : 'done';
  });
  entities.push(
    s.order.length > 0
      ? screenArray('order', box.left + 90, box.bottom + 130, s.order.map((o) => o.v), { label: 'order', codeVar: 'order', tones: orderTones, itemKeys: s.order.map((o) => o.key) })
      : screenArray('order', box.left + 90, box.bottom + 130, ['[ ]'], { label: 'order', codeVar: 'order', tones: { 0: 'muted' }, itemKeys: ['empty'], showIndex: false }),
  );

  const right = box.right + 70;
  if (!s.bare) {
    const labels = uniqueLabels(s.stack.map((f) => f.label));
    entities.push(
      screenMap(
        'stack',
        right,
        -30,
        'call stack',
        s.stack.map((f, i) => ({
          key: labels[i] ?? f.label,
          value: i === s.stack.length - 1 ? 'running' : `waits on line ${f.at ?? '?'}`,
          tone: i === s.stack.length - 1 ? 'note' : 'muted',
        })),
        290,
      ),
    );
    const node = s.ghost ? 'None' : running?.key !== undefined ? (colOf.get(running.key)?.node.val ?? '—') : '—';
    entities.push(
      screenVars(
        'vals',
        right,
        210,
        [
          { name: 'node', value: node, tone: running ? 'default' : 'muted' },
          { name: 'mode', value: `"${s.mode}"` },
        ],
        190,
      ),
    );
  }
  if (s.note) entities.push(screenNote('note', right, s.bare ? 0 : 310, s.note, s.noteTone ?? 'note'));
  return entities;
}

const show = (order: readonly { readonly v: number }[]): string => `[${order.map((o) => o.v).join(', ')}]`;

interface Emit {
  readonly short: string;
  readonly title: string;
  readonly body: string;
  readonly lines: readonly number[];
  readonly values: Readonly<Record<number, string>>;
  readonly added?: boolean;
  readonly ghost?: DfsState['ghost'];
  readonly result?: string;
}

/** Where a call came from: the root call, or line 6 / 9 of the parent's call. */
type From = { readonly line: 6 | 9; readonly parent: BinNode } | 'root';

/**
 * Runs traverse_dfs on any tree and records every call one decision per step:
 * the None check, then each of the three mode checks around the two recursive calls.
 */
function traceDfs(root: BinNode, mode: Mode): Step[] {
  const placed = placeInorder(root);
  const steps: Step[] = [];
  const stack: Frame[] = [];
  const order: { v: number; key: number }[] = [];
  let calls = 0;
  let depth = 0;
  const emit = (e: Emit): void => {
    steps.push({
      chapter: 'run',
      short: e.short,
      title: e.title,
      body: e.body,
      code: { view: 'final', lines: e.lines },
      values: e.values,
      metrics: { calls, depth, result: e.result ?? '—' },
      scene: {
        entities: scene({ placed, mode, stack: [...stack], order: [...order], ...(e.added ? { added: true } : {}), ...(e.ghost ? { ghost: e.ghost } : {}) }),
      },
    });
  };
  /** The mode check on `line`: append `node` when the mode matches. */
  const check = (node: BinNode, line: 4 | 7 | 10, wanted: Mode, lead: string, last: boolean): void => {
    const hit = mode === wanted;
    if (hit) order.push({ v: node.val, key: node.key });
    const ends = line === 10;
    const tail = !ends ? '' : last ? ` That was the first call, so the traversal is done: \`order = ${show(order)}\`.` : ` The call on ${node.val} ends and returns to its caller.`;
    emit({
      short: hit ? `Record ${node.val}` : ends ? `${node.val} returns` : line === 4 ? `${node.val}: not pre` : `${node.val}: not in`,
      title: hit ? `${wanted[0]?.toUpperCase()}${wanted.slice(1)}: record ${node.val}` : ends ? `The call on ${node.val} returns` : `${node.val}: mode isn't ${wanted}`,
      body: `${lead}Line ${line}: \`mode\` is \`"${mode}"\`, ${hit ? `so line ${line + 1} appends ${node.val}: \`order = ${show(order)}\`.` : `not \`"${wanted}"\`, so nothing is recorded here.`}${tail}`,
      lines: hit ? [line, line + 1] : [line],
      values: hit ? { [line]: `mode == "${wanted}" → True`, [line + 1]: `order = ${show(order)}` } : { [line]: `mode == "${wanted}" → False` },
      added: hit,
      ...(ends && last ? { result: show(order) } : {}),
    });
  };

  const visit = (node: BinNode | undefined, from: From): void => {
    calls += 1;
    const callLine = from === 'root' ? [] : [from.line];
    const side = from === 'root' ? 'left' : from.line === 6 ? 'left' : 'right';
    if (!node) {
      if (from === 'root') return;
      stack.push({ label: 'traverse_dfs(None)' });
      depth = stack.length;
      emit({
        short: 'None',
        title: `${from.parent.val} has no ${side} child`,
        body: `Line ${from.line} calls \`traverse_dfs(node.${side})\`, and ${from.parent.val}'s ${side} child is None. Line 2 sees \`node is None\`, so line 3 returns at once: there is nothing below.`,
        lines: [from.line, 2, 3],
        values: { [from.line]: `node.${side} → None`, 2: 'node is None → True', 3: 'return' },
        ghost: { parent: from.parent.key, side },
      });
      stack.pop();
      depth = stack.length;
      return;
    }
    stack.push({ key: node.key, label: `traverse_dfs(${node.val})` });
    depth = stack.length;
    const lead =
      from === 'root'
        ? `The first call gets the root, ${node.val}.`
        : `Line ${from.line} calls \`traverse_dfs(node.${side})\` on ${node.val}, the ${side} child of ${from.parent.val}; that call waits on line ${from.line}.`;
    emit({
      short: `Call ${node.val}`,
      title: `traverse_dfs(${node.val})`,
      body: `${lead} Line 2: ${node.val} is not None, so the call goes on.`,
      lines: [...callLine, 2],
      values: { ...(from === 'root' ? {} : { [from.line]: `node.${side} → ${node.val}` }), 2: `node is None → False` },
    });
    check(node, 4, 'preorder', '', false);
    const me = stack.length - 1;
    stack[me] = { key: node.key, label: `traverse_dfs(${node.val})`, at: 6 };
    visit(node.left, { line: 6, parent: node });
    stack[me] = { key: node.key, label: `traverse_dfs(${node.val})` };
    depth = stack.length;
    check(node, 7, 'inorder', `Back in \`traverse_dfs(${node.val})\`: the left call on line 6 has returned. `, false);
    stack[me] = { key: node.key, label: `traverse_dfs(${node.val})`, at: 9 };
    visit(node.right, { line: 9, parent: node });
    stack[me] = { key: node.key, label: `traverse_dfs(${node.val})` };
    depth = stack.length;
    check(node, 10, 'postorder', `Back in \`traverse_dfs(${node.val})\`: the right call on line 9 has returned. `, from === 'root');
    stack.pop();
    depth = stack.length;
  };
  visit(root, 'root');
  return steps;
}

// Story input: the BST [4, 2, 6, 1, 3] (level order), traversed inorder.
const TREE = fromLevelOrder([4, 2, 6, 1, 3]) as BinNode;
const PLACED = placeInorder(TREE);
const RUN = traceDfs(TREE, 'inorder');
const RUN_START = 8;
const FINAL_METRICS = RUN.at(-1)?.metrics ?? { calls: 0, depth: 0, result: '—' };
const ORDER = (...vals: readonly number[]): { v: number; key: number }[] =>
  vals.map((v) => ({ v, key: PLACED.find((p) => p.node.val === v)?.node.key ?? 0 }));
const base = { placed: PLACED, mode: 'inorder' as Mode, stack: [] as Frame[], order: [] };
/** First step of the run that calls on None (under 1), reused by the base-case build step. */
const NONE_STEP = RUN.find((s) => s.short === 'None');

export default defineWalkthrough({
  id: 'learn/tree/dfs-traversals',
  title: 'DFS Traversals, one walk and three orders',
  summary: 'From the idea to the code: visit a node, its left subtree and its right subtree by recursion, and record the node before, between or after the two calls.',
  minutes: 9,
  code: {
    lang: 'python',
    source: `def traverse_dfs(node: TreeNode | None, mode: str, order: list[int]) -> None:
    if node is None:
        return  # Fell off a leaf: nothing below
    if mode == "preorder":
        order.append(node.val)  # Record parent before descending
    traverse_dfs(node.left, mode, order)
    if mode == "inorder":
        order.append(node.val)  # Yields sorted output on a BST
    traverse_dfs(node.right, mode, order)
    if mode == "postorder":
        order.append(node.val)  # Children finish before parent runs`,
  },
  metrics: [
    { key: 'calls', label: 'Calls' },
    { key: 'depth', label: 'Stack depth' },
    { key: 'result', label: 'order' },
  ],
  legend: [
    { tone: 'active', label: 'running call / value just recorded' },
    { tone: 'compare', label: 'call waiting on the stack' },
    { tone: 'done', label: 'recorded in order' },
    { tone: 'muted', label: 'waiting frame / empty list' },
  ],
  goals: [
    { text: 'See a tree as a root plus two smaller trees', step: 2 },
    { text: 'Pick pre-, in- or postorder by when you record', step: 3 },
    { text: 'Stop at None: the base case', step: 4 },
    { text: 'Follow every call on the call stack', step: RUN_START + 1 },
    { text: 'See why only the append line moves', step: RUN_START + RUN.length + 2 },
  ],
  steps: [
    {
      chapter: 'problem',
      short: 'The brief',
      title: 'List every value of this tree, depth first',
      body: 'Like exploring a house wing by wing: walk all the way down one hallway before you come back for the next.\n\nLine 1 takes the root `node`, a `mode` and an empty list `order`, and appends every value to `order` exactly once. A tree has no indexes, only `left` and `right` links, so a plain loop can’t reach every node.',
      code: { view: 'signature', lines: [1] },
      metrics: { calls: 0, depth: 0, result: '—' },
      scene: { entities: scene({ ...base, bare: true, note: 'inorder → [1, 2, 3, 4, 6]' }) },
    },
    {
      chapter: 'idea',
      short: 'Subtrees',
      title: 'A tree is a root plus two smaller trees',
      body: 'Every child is the root of a smaller tree of the same shape: 2 roots the tree {2, 1, 3}, 6 roots the tree {6}. So “visit the tree at 4” means: handle 4, visit the tree at 2, visit the tree at 6.\n\nThe same function can call itself on each child, and the trees shrink until a child is missing (None).',
      code: { view: 'signature' },
      metrics: { calls: 0, depth: 0, result: '—' },
      scene: {
        entities: scene({
          ...base,
          bare: true,
          tones: { 0: 'active', 1: 'compare', 2: 'compare', 3: 'compare', 4: 'compare' },
          note: 'visit(4) = 4 + visit(2’s tree)\n              + visit(6’s tree)',
        }),
      },
    },
    {
      chapter: 'idea',
      short: 'Three orders',
      title: 'When you write the root down picks the order',
      body: 'The walk is always the same: root, then the whole left subtree, then the whole right subtree. Only the moment you **record** the root changes: before both calls (**preorder**), between them (**inorder**) or after both (**postorder**).\n\nOn a BST, inorder lists the values sorted.',
      code: { view: 'signature' },
      metrics: { calls: 0, depth: 0, result: '—' },
      scene: { entities: scene({ ...base, bare: true, note: 'preorder  N L R → 4 2 1 3 6\ninorder   L N R → 1 2 3 4 6\npostorder L R N → 1 3 2 6 4' }) },
    },
    {
      chapter: 'build',
      short: 'Base case',
      title: 'Lines 2–3: stop when there is no node',
      body: 'The trees shrink until a call gets None, a missing child (dashed under 1). Line 2 checks for it, and line 3 returns at once: there is nothing to record and nothing below.',
      code: { view: 'reveal', reveal: [1, 2, 3], lines: [2, 3] },
      metrics: NONE_STEP?.metrics ?? { calls: 0, depth: 0, result: '—' },
      changes: ['if node is None: return'],
      scene: NONE_STEP?.scene ?? { entities: scene(base) },
    },
    {
      chapter: 'build',
      short: 'Recurse',
      title: 'Lines 6 and 9: walk the left tree, then the right',
      body: 'Line 6 calls the same function on `node.left`, and line 9 on `node.right`. Each call finishes the **whole** subtree before it returns, so the walk goes deep first. The call stack on the right remembers where each caller waits.',
      code: { view: 'reveal', reveal: [1, 2, 3, 6, 9], lines: [6, 9] },
      metrics: RUN[2]?.metrics ?? { calls: 2, depth: 2, result: '—' },
      changes: ['traverse_dfs(node.left, mode, order)', 'traverse_dfs(node.right, mode, order)'],
      scene: RUN[2]?.scene ?? { entities: scene(base) },
    },
    {
      chapter: 'build',
      short: 'Preorder',
      title: 'Lines 4–5: record before both calls',
      body: 'Preorder appends `node.val` before line 6 goes left, so a parent is always written before its children: 4 2 1 3 6.',
      code: { view: 'reveal', reveal: [1, 2, 3, 4, 5, 6, 9], lines: [4, 5] },
      metrics: { calls: 1, depth: 1, result: '—' },
      changes: ['if mode == "preorder": order.append(node.val)'],
      scene: { entities: scene({ ...base, mode: 'preorder', stack: [{ key: 0, label: 'traverse_dfs(4)' }], order: ORDER(4), added: true }) },
    },
    {
      chapter: 'build',
      short: 'Inorder',
      title: 'Lines 7–8: record between the calls',
      body: 'Inorder appends after the left call has returned and before the right one starts. Everything smaller in a BST sits on the left, so the values come out sorted: 1 2 3 4 6.',
      code: { view: 'reveal', reveal: [1, 2, 3, 4, 5, 6, 7, 8, 9], lines: [7, 8] },
      metrics: { calls: 5, depth: 1, result: '—' },
      changes: ['if mode == "inorder": order.append(node.val)'],
      scene: { entities: scene({ ...base, stack: [{ key: 0, label: 'traverse_dfs(4)' }], order: ORDER(1, 2, 3, 4), added: true }) },
    },
    {
      chapter: 'build',
      short: 'Postorder',
      title: 'Lines 10–11: record after both calls',
      body: 'Postorder appends only when both subtrees are finished, so children always come before their parent: 1 3 2 6 4.\n\nNow let’s run it inorder, one call at a time. Watch the call stack on the right.',
      code: { view: 'final', lines: [10, 11] },
      metrics: { calls: 11, depth: 1, result: '—' },
      changes: ['if mode == "postorder": order.append(node.val)'],
      scene: { entities: scene({ ...base, mode: 'postorder', stack: [{ key: 0, label: 'traverse_dfs(4)' }], order: ORDER(1, 3, 2, 6, 4), added: true }) },
    },
    ...RUN,
    {
      chapter: 'why',
      short: 'Recap',
      title: 'Every node once: O(n) time, O(h) space',
      body: 'Each of the `n` nodes gets one call, plus one quick call for each of the `n + 1` missing children: **`O(n)` time**. The call stack holds one frame per level of the current path, so the extra space is **`O(h)`**, the tree’s height.\n\nA balanced tree has `h ≈ log₂ n`; a chain has `h = n`.',
      code: { view: 'final', lines: [2, 6, 9] },
      metrics: FINAL_METRICS,
      scene: { entities: scene({ ...base, order: ORDER(1, 2, 3, 4, 6), note: '5 nodes → 5 + 6 = 11 calls\nstack: at most 3 real calls + 1 None', noteTone: 'found' }) },
    },
    {
      chapter: 'why',
      short: 'Append spot',
      title: 'Why only the append line moves',
      body: 'Lines 6 and 9 always walk the tree in the same order. What changes is **when** `order.append` runs relative to them: before both, between, or after both.\n\nThat placement is the key decision: pick it for the job. Preorder copies a tree top-down, inorder reads a BST sorted, postorder finishes children before their parent.',
      code: { view: 'final', lines: [5, 8, 11] },
      values: { 5: 'preorder: before line 6', 8: 'inorder: between 6 and 9', 11: 'postorder: after line 9' },
      metrics: FINAL_METRICS,
      scene: { entities: scene({ ...base, order: ORDER(1, 2, 3, 4, 6), note: 'pre  4 2 1 3 6: copy a tree\nin   1 2 3 4 6: sorted BST\npost 1 3 2 6 4: free children first' }) },
    },
  ],
  trace: {
    title: 'Traverse your own tree',
    inputs: [
      { name: 'tree', label: 'Tree in level order (-1 = empty)', kind: 'numbers', default: '4, 2, 6, 1, 3' },
      { name: 'mode', label: 'Mode: 1 pre, 2 in, 3 post', kind: 'number', default: '2' },
    ],
    presets: [
      { label: 'Full BST, inorder', values: { tree: '8, 4, 12, 2, 6, 10, 14', mode: '2' } },
      { label: 'Sparse, preorder', values: { tree: '1, 2, 3, 4, -1, 5, 6', mode: '1' } },
      { label: 'Story, postorder', values: { tree: '4, 2, 6, 1, 3', mode: '3' } },
      { label: 'Left chain', values: { tree: '3, 2, -1, 1', mode: '2' } },
      { label: 'One node', values: { tree: '7', mode: '1' } },
    ],
    maxItems: 10,
    run: (values) => {
      const root = parseLevelOrder(values['tree']);
      const m = values['mode'];
      if (typeof m !== 'number' || m < 1 || m > 3) throw new Error('Mode must be 1 (preorder), 2 (inorder) or 3 (postorder).');
      return traceDfs(root, MODES[m - 1] ?? 'inorder');
    },
  },
});
