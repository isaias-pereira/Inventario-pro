/**
 * @vitest-environment jsdom
 *
 * Tela "Consultar Produto":
 * - após cair no catálogo, a busca volta à base local por TODOS os
 *   identificadores (código mestre, EAN, aliases) para recuperar estoque/preço;
 * - o card mostra EAN, tipo (UN/KG) e a embalagem fechada lida (CX ×N);
 * - a ficha FLV é procurada por código mestre → código lido → EAN, a ficha
 *   anterior é limpa a cada busca e respostas atrasadas são ignoradas.
 */
import { beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConsultaView from '../components/ConsultaView';

const { invokeFunction } = vi.hoisted(() => ({ invokeFunction: vi.fn() }));

vi.mock('@/lib/api', () => ({ invokeFunction }));

// Base de consulta: item chaveado pelo EAN ('123'), como na loja 103 —
// o código mestre '678317' NÃO está na base.
const BASE = [
  { codigo: '123', descricao: 'TESTE VIA EAN', estoque: 5, preco: 5.99, secao: 'Bebidas' },
];

vi.mock('@/contexts/DataContext', () => ({
  useData: () => ({
    hasData: true,
    findByCode: (code: string) => BASE.find((p) => p.codigo === code),
    findByCodes: (codes: readonly string[]) => BASE.find((p) => codes.includes(p.codigo)),
  }),
}));

vi.mock('@/components/BarcodeScanner', () => ({ default: () => null }));
vi.mock('@/components/FichaFlvDialog', () => ({ default: () => null }));

const EMBALAGEM = {
  ean_fechado: '7899999000012',
  tipo_embalagem: 'CX',
  quantidade_fechada: 15,
  descricao: 'CAIXA 15UN',
};

const PRODUTO = {
  ean: '123',
  codigo: '678317',
  descricao: 'PRODUTO TESTE',
  tipo: 'KG',
  secao: 'Hortifruti',
  codigos: ['678317'],
  eans: ['123'],
};

const FICHA = {
  codigo: 'FLV-01',
  titulo: 'Ficha teste',
  grupo: 'GRUPO',
  pagina_pdf: 1,
  revisao: null,
  data_revisao: null,
  fonte: 'teste',
  pontos_atencao: [],
  codigos: [],
  defeitos: [],
};

interface InvokeOptions {
  body?: Record<string, unknown>;
}

function setupInvoke(opts: { fichaPorCodigo?: Record<string, unknown> } = {}) {
  invokeFunction.mockImplementation(async (fn: string, options?: InvokeOptions) => {
    const body = options?.body ?? {};
    if (fn === 'query-product') {
      if (body.action === 'categorias') return { data: { categorias: [] }, error: null };
      if (body.codigo === '7899999000012') {
        return { data: { found: true, product: { ...PRODUTO, embalagem: EMBALAGEM } }, error: null };
      }
      if (body.codigo === '000') return { data: { found: false, product: null }, error: null };
      return { data: { found: true, product: { ...PRODUTO, embalagem: null } }, error: null };
    }
    if (fn === 'manage-validade' && body.action === 'flv_ficha') {
      const ficha = (opts.fichaPorCodigo ?? {})[String(body.codigo)] ?? null;
      return { data: { ficha, produto: null }, error: null };
    }
    return { data: {}, error: null };
  });
}

async function consultar(user: ReturnType<typeof userEvent.setup>, codigo: string) {
  const input = screen.getByPlaceholderText('Código do produto');
  await user.clear(input);
  await user.type(input, codigo);
  await user.keyboard('{Enter}');
}

beforeEach(() => {
  cleanup();
  invokeFunction.mockReset();
});

it('recupera estoque e preço da base quando o código consultado é o mestre e a base tem o EAN', async () => {
  setupInvoke();
  const user = userEvent.setup();
  render(<ConsultaView />);

  // '678317' não está na base (findByCode falha) → cai no catálogo →
  // a volta à base pelos identificadores acha a chave '123' (o EAN).
  await consultar(user, '678317');

  await screen.findByText('PRODUTO TESTE');
  expect(screen.getByText('5')).toBeInTheDocument(); // estoque
  expect(screen.getByText(/5,99/)).toBeInTheDocument(); // preço
});

it('enriquece o card com EAN, tipo (KG) e a embalagem fechada lida', async () => {
  setupInvoke();
  const user = userEvent.setup();
  render(<ConsultaView />);

  await consultar(user, '7899999000012'); // EAN fechado da caixa

  await screen.findByText('PRODUTO TESTE');
  expect(screen.getByText('CX ×15')).toBeInTheDocument(); // badge no header
  expect(screen.getByText('EAN lido (embalagem fechada)')).toBeInTheDocument();
  expect(screen.getByText('7899999000012')).toBeInTheDocument();
  expect(screen.getByText('KG')).toBeInTheDocument(); // selo do tipo
});

it('mostra o EAN do produto quando ele difere do código', async () => {
  setupInvoke();
  const user = userEvent.setup();
  render(<ConsultaView />);

  await consultar(user, '678317');

  await screen.findByText('PRODUTO TESTE');
  expect(screen.getByText('EAN')).toBeInTheDocument();
  expect(screen.getByText('123')).toBeInTheDocument();
});

it('procura a ficha FLV pelo EAN quando o código mestre não tem ficha, e limpa a ficha na busca seguinte', async () => {
  setupInvoke({ fichaPorCodigo: { '123': FICHA } });
  const user = userEvent.setup();
  render(<ConsultaView />);

  await consultar(user, '678317');
  // A ficha está na chave '123' (EAN): a busca tenta '678317' antes e acha em '123'.
  await screen.findByRole('button', { name: /Ficha técnica FLV: FLV-01/ });

  // Busca seguinte sem ficha: o botão some (estado limpo no início da busca).
  await consultar(user, '000');
  await screen.findByText('Produto não encontrado');
  await waitFor(() => {
    expect(screen.queryByRole('button', { name: /Ficha técnica FLV/ })).not.toBeInTheDocument();
  });
});

it('ignora a resposta atrasada de uma busca anterior (race)', async () => {
  const liberadas: Array<() => void> = [];
  invokeFunction.mockImplementation(async (fn: string, options?: InvokeOptions) => {
    const body = options?.body ?? {};
    if (fn === 'query-product') {
      if (body.codigo === '111') {
        // Busca lenta: só resolve quando o teste liberar.
        await new Promise<void>((resolve) => liberadas.push(resolve));
        return { data: { found: true, product: { ...PRODUTO, codigo: '111', ean: '123', descricao: 'ATRASADO' } }, error: null };
      }
      return { data: { found: true, product: { ...PRODUTO, codigo: String(body.codigo), ean: '999', descricao: 'RAPIDO' } }, error: null };
    }
    if (fn === 'manage-validade') return { data: { ficha: null, produto: null }, error: null };
    return { data: {}, error: null };
  });
  const user = userEvent.setup();
  render(<ConsultaView />);

  await consultar(user, '111'); // busca A fica pendurada
  await consultar(user, '222'); // busca B responde na hora
  await screen.findByText('RAPIDO');

  // A busca A resolve depois: não pode sobrescrever o resultado da B.
  liberadas.forEach((libera) => libera());
  await waitFor(() => {
    expect(screen.getByText('RAPIDO')).toBeInTheDocument();
    expect(screen.queryByText('ATRASADO')).not.toBeInTheDocument();
  });
});
