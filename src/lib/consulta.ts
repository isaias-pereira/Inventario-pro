/**
 * Lookup na base de consulta por qualquer identificador do produto.
 *
 * A base de consulta é chaveada por `consulta_products.codigo` (texto), que
 * pode ser o código de entrada, o EAN ou um código alternativo — não
 * necessariamente o código mestre do catálogo. Por isso a busca precisa
 * tentar todos os identificadores que o `query-product` devolve.
 */

export interface ConsultaProductLike {
  codigo: string | number;
}

/** Normaliza um identificador para comparação (texto, sem espaços). */
export function normalizeConsultaCode(code: unknown): string {
  return String(code ?? '').trim();
}

/**
 * Devolve o primeiro produto da base cuja chave casa com algum dos códigos
 * informados (código lido, código mestre, EAN, aliases). Sem match, `undefined`.
 */
export function findConsultaProduct<T extends ConsultaProductLike>(
  products: readonly T[],
  codes: readonly unknown[],
): T | undefined {
  const wanted = new Set(codes.map(normalizeConsultaCode).filter((c) => c !== ''));
  if (wanted.size === 0) return undefined;
  return products.find((p) => wanted.has(normalizeConsultaCode(p.codigo)));
}

/** Lista única de identificadores de um produto do catálogo (para buscar na base e na ficha FLV). */
export function identificadoresDoProduto(input: {
  lido: unknown;
  codigo?: unknown;
  ean?: unknown;
  codigos?: readonly unknown[];
  eans?: readonly unknown[];
}): string[] {
  const todos = [
    input.lido,
    input.codigo,
    input.ean,
    ...(input.codigos ?? []),
    ...(input.eans ?? []),
  ];
  return [...new Set(todos.map(normalizeConsultaCode).filter((c) => c !== ''))];
}
