import type { SaveDetail, StateResponse, TreeNode, TreeSlice } from '@wuyu/shared';
import { ApiFailure, request } from '../net/index.ts';

const changed = () => new Error('存档刚有变化，请刷新后再试。');

export function activePath(tree: TreeSlice): TreeNode[] {
  const nodes = new Map(tree.nodes.map(node => [node.id, node]));
  const path: TreeNode[] = [];
  for (let id = tree.activeHead; id;) {
    const node = nodes.get(id);
    if (!node) break;
    path.push(node);
    nodes.delete(id);
    id = node.parentId;
  }
  return path.reverse();
}

export function getBranch(base: string, id: string, depth: number, signal: AbortSignal): Promise<TreeSlice> {
  return request<TreeSlice>(base + '/tree?from=' + encodeURIComponent(id) + '&depth=' + depth, { signal });
}

// The API caps a subtree at 100 levels / 500 nodes. Follow its frontier for long
// linear stories, but never crawl an entire branching save to show the last turn.
export async function extendTree(base: string, root: TreeSlice, signal: AbortSignal,
  focusId?: string, previous: readonly TreeNode[] = []): Promise<TreeSlice> {
  const head = root.activeHead;
  if (!head || !root.truncated) return root;
  const nodes = new Map(root.nodes.map(node => [node.id, node]));
  async function append(id: string, depth: number) {
    const page = await getBranch(base, id, depth, signal);
    if (page.activeHead !== head) throw changed();
    for (const row of page.nodes) nodes.set(row.id, row);
    return page;
  }

  let page = root;
  for (let i = 0; i < 3 && page.truncated && !nodes.has(head); i++) {
    const edge = page.nodes.at(-1);
    if (!edge) break;
    page = await append(edge.id, 100);
  }
  // Re-fetch ranges the player previously opened. Use old IDs only as anchors:
  // hidden flags, edits and sealed seasons must come from the current save.
  const firstGap = previous.findIndex(row => !nodes.has(row.id));
  for (let i = firstGap; i >= 0 && i < previous.length && !nodes.has(head); i += 100) {
    await append(previous[i]!.id, 100);
  }
  if (!nodes.has(head)) await append(head, 0);
  if (focusId && !nodes.has(focusId)) {
    try { await append(focusId, 0); }
    catch (error) {
      // A link from a retired branch must not prevent reopening the active one.
      if (!(error instanceof ApiFailure && error.status === 404)) throw error;
    }
  }
  let node = nodes.get(head);
  let missing = 0;
  const visited = new Set<string>();
  while (node?.parentId && missing < 12 && !visited.has(node.id)) {
    visited.add(node.id);
    const parentId = node.parentId;
    if (!nodes.has(parentId)) {
      if (node.id === previous[0]?.id) break;
      await append(parentId, 1);
      missing++;
    }
    node = nodes.get(parentId);
  }
  return { ...root, nodes: [...nodes.values()] };
}

export async function readSave(saveId: string, signal: AbortSignal, focusId?: string, previous?: readonly TreeNode[]) {
  const base = '/api/saves/' + encodeURIComponent(saveId);
  for (let attempt = 0; attempt < 2; attempt++) {
    const [detail, state, root] = await Promise.all([
      request<SaveDetail>(base, { signal }),
      request<StateResponse>(base + '/state', { signal }),
      request<TreeSlice>(base + '/tree', { signal }),
    ]);
    signal.throwIfAborted();
    if (detail.saveId !== saveId) throw changed();
    if (detail.activeHead !== root.activeHead || (detail.clock && detail.clock.seasonIndex !== state.clock.seasonIndex)) continue;
    const tree = await extendTree(base, root, signal, focusId, previous);
    const path = activePath(tree);
    if (tree.activeHead && path.at(-1)?.id !== tree.activeHead) throw changed();
    return { detail, state, tree, path };
  }
  throw changed();
}
