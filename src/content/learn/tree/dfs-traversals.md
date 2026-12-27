---
title: "DFS Traversals (Preorder, Inorder, Postorder)"
topic: "tree"
order: 2
difficulty: "beginner"
timeComplexity: "O(n)"
spaceComplexity: "O(h)"
tags: ["tree", "dfs", "preorder", "inorder", "postorder"]
---

## Complexity

`n` nodes, height `h`.

| Case | Time | Space | Why? |
|------|------|-------|------|
| Best (balanced) | `O(n)` | `O(log n)` | Every node gets one call; the call stack is only as deep as the tree, about `log₂ n` |
| Average | `O(n)` | `O(h)` | One call per node plus one per missing child (`2n + 1` calls); the stack holds the current root-to-node path |
| Worst (chain) | `O(n)` | `O(n)` | A skewed tree is one long path, so `n` calls wait on the stack at once |

## When to use

| Great for | Avoid for |
|---|---|
| **Preorder**: copying, serializing or rebuilding a tree from the root down | Finding the shallowest node or grouping by level (use BFS, level-order traversal) |
| **Inorder**: reading a Binary Search Tree's keys in sorted order | Very deep skewed trees (`1,000+` levels) with recursion, unless you switch to an explicit stack |
| **Postorder**: subtree heights and diameters, freeing children before their parent | Stopping early at a given distance from the root, since DFS dives down one branch first |
