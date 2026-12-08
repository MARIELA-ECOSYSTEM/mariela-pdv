/**
 * G.5 — compartilhamento MANUAL do comprovante pelo WhatsApp (`wa.me`).
 *
 * Funções puras: montam o telefone, a mensagem e o link; nunca abrem nada
 * (quem abre é `services/whatsapp/abrir-conversa.ts`, só no clique). O link só
 * abre a conversa com o texto pré-preenchido: a vendedora anexa o PDF e decide
 * se envia. Nada é enviado pelo PDV.
 *
 * Fonte ÚNICA do telefone: `modelo.cliente.telefone`, que `montarModeloComprovante`
 * só preenche quando a cópia do cliente é da MESMA cliente da venda (`clienteId`).
 */
import type { ModeloComprovante } from "@/lib/comprovante";
import { formatMoeda } from "@/lib/format";

/**
 * Regras do telefone (só Brasil, sem heurísticas) — cópia local da regra do
 * Backoffice (`utils/whatsapp-link.ts`):
 *   - aceita apenas dígitos e formatação comum: espaços, parênteses, hífen,
 *     ponto, barra e um "+" no início; qualquer outro caractere (letras, ramal,
 *     "#"…) → recusado;
 *   - 10 ou 11 dígitos = DDD + número; 12 ou 13 dígitos começando com 55 = DDI
 *     55 + DDD + número. O 55 é acrescentado só quando falta — nunca duplicado.
 *     Um número de 11 dígitos que começa com 55 é DDD 55 (RS), não DDI;
 *   - com "+" o DDI é explícito: só +55 é aceito (o país nunca é adivinhado);
 *   - o DDD precisa existir (lista oficial da Anatel);
 *   - 11 dígitos: celular — o número começa com 9;
 *   - 10 dígitos: fixo — o número começa com 2, 3, 4 ou 5. Um celular SEM o
 *     nono dígito (começando com 6–9) é recusado: o dígito nunca é inventado;
 *   - qualquer outro tamanho → recusado.
 */
const DDDS_VALIDOS = new Set([
  11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43,
  44, 45, 46, 47, 48, 49, 51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77,
  79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99,
]);

const FORMATACAO_PERMITIDA = /^\+?[\d\s().\-/]*$/;

export const PREFIXO_WA_ME = "https://wa.me/";

export type TelefoneWhatsapp =
  | { valido: true; /** Só dígitos, com DDI 55 (ex.: 5511988124410). */ numero: string }
  | { valido: false; motivo: string };

export function normalizarTelefoneWhatsapp(telefone: string | null | undefined): TelefoneWhatsapp {
  const bruto = (telefone ?? "").trim();
  if (!bruto) return { valido: false, motivo: "Cliente sem telefone cadastrado." };
  if (!FORMATACAO_PERMITIDA.test(bruto)) {
    return {
      valido: false,
      motivo: "O telefone do cadastro tem caracteres que não são de um número.",
    };
  }

  const digitos = bruto.replace(/\D/g, "");
  if (bruto.startsWith("+") && !digitos.startsWith("55")) {
    return { valido: false, motivo: "Só é possível abrir conversa com telefone do Brasil." };
  }

  let nacional: string;
  if (!bruto.startsWith("+") && (digitos.length === 10 || digitos.length === 11)) {
    nacional = digitos;
  } else if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) {
    nacional = digitos.slice(2);
  } else {
    return { valido: false, motivo: "O telefone do cadastro precisa ter DDD + número." };
  }

  if (!DDDS_VALIDOS.has(Number(nacional.slice(0, 2)))) {
    return { valido: false, motivo: "O DDD do telefone do cadastro não existe." };
  }
  const assinante = nacional.slice(2);
  if (assinante.length === 9 && assinante[0] !== "9") {
    return { valido: false, motivo: "O celular do cadastro precisa começar com 9." };
  }
  if (assinante.length === 8 && !/^[2-5]/.test(assinante)) {
    return {
      valido: false,
      motivo: "O telefone do cadastro parece um celular sem o nono dígito. Confira o cadastro.",
    };
  }
  return { valido: true, numero: `55${nacional}` };
}

/**
 * Mensagem padrão (aprovada na G.5). Só loja, número da venda e total — nada
 * do cliente, itens, parcelas ou saldo. `null` sem número E sem código.
 */
export function montarMensagemComprovante(modelo: ModeloComprovante): string | null {
  const identificacao = modelo.venda.numero?.trim() || modelo.venda.codigo?.trim();
  if (!identificacao || !Number.isFinite(modelo.totais.valorFinal)) return null;
  return [
    `Olá! Aqui é da ${modelo.loja.marca} — ${modelo.loja.subtitulo}.`,
    `Segue o comprovante da sua compra nº ${identificacao}, no valor de ${formatMoeda(modelo.totais.valorFinal)}.`,
    "Vou anexar o PDF do comprovante nesta conversa.",
    "Obrigada pela preferência!",
  ].join("\n\n");
}

export type LinkWhatsappComprovante =
  | { valido: true; url: string; numero: string; mensagem: string }
  | { valido: false; motivo: string };

/** `https://wa.me/55DDDNUMERO?text=MENSAGEM` — ou o motivo de não haver link. */
export function montarLinkWhatsappComprovante(
  modelo: ModeloComprovante | null | undefined,
): LinkWhatsappComprovante {
  if (!modelo) return { valido: false, motivo: "Comprovante indisponível." };
  if (!modelo.cliente.identificado) {
    return { valido: false, motivo: "Venda sem cliente identificado." };
  }
  const telefone = normalizarTelefoneWhatsapp(modelo.cliente.telefone);
  if (!telefone.valido) return telefone;

  const mensagem = montarMensagemComprovante(modelo);
  if (!mensagem) return { valido: false, motivo: "A venda não tem número para a mensagem." };

  const url = `${PREFIXO_WA_ME}${telefone.numero}?text=${encodeURIComponent(mensagem)}`;
  if (!url.startsWith(PREFIXO_WA_ME))
    return { valido: false, motivo: "Link de WhatsApp inválido." };
  return { valido: true, url, numero: telefone.numero, mensagem };
}
