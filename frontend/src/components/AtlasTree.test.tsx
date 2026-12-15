import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { AtlasesReply } from '@/lib/types';
import { BILLING, SHOP } from '@/test/fixtures';
import { AtlasTree } from './AtlasTree';

const atlases: AtlasesReply = {
  projects: [
    { name: 'shop', system: 'local', atlas: true, worktrees: ['feature-x'] },
    { name: 'billing', system: 'local', atlas: true, worktrees: [] },
    { name: 'solo', system: 'local', atlas: false, worktrees: ['x'] },
  ],
  cross: { available: true, atlas: true },
};
const reads = { 'p:shop': { status: 'ready' as const, data: SHOP }, 'p:billing': { status: 'ready' as const, data: BILLING } };

function renderTree(expanded: Record<string, boolean> = {}) {
  const onExpand = vi.fn();
  const onSelect = vi.fn();
  render(<TooltipProvider><AtlasTree atlases={atlases} reads={reads} expanded={expanded} selected={null} onSelect={onSelect} onExpand={onExpand} /></TooltipProvider>);
  return { onExpand, onSelect };
}

describe('AtlasTree', () => {
  it('nests worktrees under their project behind a disclosure', () => {
    const { onExpand } = renderTree({ shop: true });
    const shop = screen.getAllByRole('treeitem').find((li) => li.getAttribute('aria-expanded') === 'true')!;
    expect(within(shop).getByRole('group')).toBeTruthy();
    expect(within(shop).getByRole('button', { name: /feature-x/ })).toBeTruthy();
    fireEvent.click(within(shop).getByRole('button', { name: 'Collapse shop worktrees' }));
    expect(onExpand).toHaveBeenCalledWith('shop', false);
  });

  it('tags the main checkout of an out-of-tree project', () => {
    const shared = { ...reads, 'p:shop': { status: 'ready' as const, data: { ...SHOP, atlas: { ...SHOP.atlas, mode: 'out-of-tree' as const } } } };
    render(<TooltipProvider><AtlasTree atlases={atlases} reads={shared} expanded={{}} selected={null} onSelect={vi.fn()} onExpand={vi.fn()} /></TooltipProvider>);
    expect(within(screen.getByRole('button', { name: /^shop/ })).getByText('out-of-tree')).toBeTruthy();
  });

  // Invariant: the tree lists exactly the reply's projects and worktrees; a read answering absent never moves a row,
  // and a project whose main checkout has no atlas is still listed with its worktrees.
  it("lists only the reply's projects and worktrees; a project whose main has no atlas keeps its worktrees", () => {
    const { onSelect } = renderTree({ solo: true });
    expect(screen.getByRole('button', { name: /^billing/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /No atlas/ })).toBeNull();
    const solo = screen.getAllByRole('treeitem').find((li) => li.getAttribute('aria-expanded') === 'true')!;
    expect(within(solo).getByRole('button', { name: /^solo/ })).toBeTruthy();
    expect(within(within(solo).getByRole('group')).getAllByRole('treeitem').map((li) => li.textContent)).toEqual(['x']);
    fireEvent.click(within(solo).getByRole('button', { name: /^x/ }));
    expect(onSelect).toHaveBeenCalledWith({ scope: 'project', project: 'solo', worktree: 'x' });
  });
});
