import { useState } from "react";
import { cn } from "@/lib/utils";
import type { PdvProduto } from "@/types/produto";

/**
 * Exibe a imagem do produto quando a API fornecer imagemUrl.
 * Sem imagem — ou se ela não carregar (arquivo indisponível, rede) —, mostra o bloco de marca (nada de foto
 * inventada, nada de ícone de imagem quebrada).
 */
export function ProdutoImagem({
  produto,
  className,
}: {
  produto: Pick<PdvProduto, "nome" | "imagemUrl">;
  className?: string;
}) {
  // Fase 7 — falha ao carregar guardada POR URL: trocar de cor (outra URL) tenta carregar de novo.
  const [urlComFalha, setUrlComFalha] = useState<string | null>(null);
  if (produto.imagemUrl && produto.imagemUrl !== urlComFalha) {
    return (
      <img
        src={produto.imagemUrl}
        alt={produto.nome}
        loading="lazy"
        onError={() => setUrlComFalha(produto.imagemUrl)}
        className={cn("h-full w-full object-cover", className)}
      />
    );
  }
  const inicial = produto.nome.trim().charAt(0).toUpperCase();
  return (
    <div
      aria-hidden
      data-testid="produto-imagem-reserva"
      className={cn(
        "flex h-full w-full items-center justify-center bg-secondary text-secondary-foreground",
        className,
      )}
    >
      <span className="brand-title text-2xl opacity-60">{inicial}</span>
    </div>
  );
}
