import type { PdvProduto, PdvProdutoVariante } from "@/types/produto";

/**
 * Fase 7 — imagem a exibir para um produto no PDV: a foto da COR escolhida (principal da galeria daquela variante,
 * calculada pelo backend), senão a capa do produto (principal da primeira cor com fotos). `null` = sem imagem:
 * `ProdutoImagem` mostra o bloco de marca. O PDV só lê o que o backend já decidiu: nenhuma regra de galeria aqui.
 */
export function imagemParaExibir(
  produto: Pick<PdvProduto, "imagemUrl">,
  variante?: Pick<PdvProdutoVariante, "foto"> | null,
): string | null {
  return variante?.foto ?? produto.imagemUrl ?? null;
}
