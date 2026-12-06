/**
 * Diálogo "Consultar lotes": clicar na linha SEMPRE abre a consulta somente
 * leitura (viewLote) — inclusive no suspenso; o botão "Retomar" é quem chama
 * resumeLote (e troca o lote aberto). Evita que ver os itens de um lote
 * suspenso suspenda o lote que está aberto na hora.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import InventarioView from '../components/InventarioView';

const { listLotes, viewLote, resumeLote, invoke } = vi.hoisted(() => ({
  listLotes: vi.fn(),
  viewLote: vi.fn(),
  resumeLote: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock('@/lib/api', () => ({ invokeFunction: invoke }));
vi.mock('sonner', () => {
  const toast = Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() });
  return { toast };
});
vi.mock('@/contexts/DataContext', () => ({
  useData: () => ({
    inventoryItems: [{ id: '1', ean: '1', codigo: '1', descricao: 'ITEM', quantidade: 1 }],
    addOrUpdateInventoryItem: vi.fn(),
    clearAllInventory: vi.fn(),
    updateInventoryItemQuantidade: vi.fn(),
    removeInventoryItem: vi.fn(),
    hasInventory: true,
    fetchInventory: vi.fn(),
    currentLote: 34,
    currentLoteNome: 'REBAIXA',
    renameLote: vi.fn(),
    viewingLote: null,
    listLotes,
    viewLote,
    exitViewLote: vi.fn(),
    finalizeLote: vi.fn(),
    suspendLote: vi.fn(),
    resumeLote,
  }),
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ isAdmin: false, user: { username: 'teste' }, getToken: () => 'token' }),
}));

const lotes = [
  { numero: 35, nome: 'FOLHAGEM 92', status: 'suspenso', created_by: 'Isaias', created_at: '2026-12-04T19:34:25.896Z', finalized_at: null },
  { numero: 33, nome: 'TESTE', status: 'finalizado', created_by: 'Isaias', created_at: '2026-11-04T06:00:44.409Z', finalized_at: '2026-11-17T20:11:16.346Z' },
];

async function abrirDialogo() {
  fireEvent.click(screen.getByRole('button', { name: 'Consultar lotes' }));
  await screen.findByText(/Lote #035/);
}

function linhaDe(texto: RegExp): HTMLElement {
  const el = screen.getByText(texto).closest('button');
  if (!el) throw new Error(`linha não encontrada: ${texto}`);
  return el;
}

beforeEach(() => {
  cleanup();
  invoke.mockReset();
  listLotes.mockReset();
  listLotes.mockResolvedValue(lotes);
  viewLote.mockReset();
  viewLote.mockResolvedValue(undefined);
  resumeLote.mockReset();
  resumeLote.mockResolvedValue({ ok: true });
});

describe('InventarioView — diálogo Consultar lotes', () => {
  it('clicar no lote suspenso abre SOMENTE LEITURA (viewLote), não retoma', async () => {
    render(<InventarioView />);
    await abrirDialogo();

    fireEvent.click(linhaDe(/Lote #035/));

    expect(viewLote).toHaveBeenCalledWith(35);
    expect(resumeLote).not.toHaveBeenCalled();
  });

  it('o botão Retomar do lote suspenso chama resumeLote (e não viewLote)', async () => {
    render(<InventarioView />);
    await abrirDialogo();

    fireEvent.click(screen.getByRole('button', { name: /Retomar/ }));

    expect(resumeLote).toHaveBeenCalledWith(35);
    expect(viewLote).not.toHaveBeenCalled();
  });

  it('clicar no lote finalizado continua abrindo a consulta somente leitura', async () => {
    render(<InventarioView />);
    await abrirDialogo();

    fireEvent.click(linhaDe(/Lote #033/));

    expect(viewLote).toHaveBeenCalledWith(33);
    expect(resumeLote).not.toHaveBeenCalled();
  });

  it('lote finalizado não mostra o botão Retomar', async () => {
    render(<InventarioView />);
    await abrirDialogo();

    expect(screen.getAllByRole('button', { name: /Retomar/ })).toHaveLength(1);
  });
});
