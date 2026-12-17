/**
 * Fase 8.5 (E-09) — SOMENTE testes: transporte falso que imita os comandos nativos de `src-tauri/src/sessao.rs`
 * (mesmas regras de `seq` e os mesmos códigos de erro). A "credencial" vive num objeto compartilhável entre
 * transportes, para simular REABRIR o app (processo novo = `seq` do processo volta a 0, credencial persiste).
 * Nenhum comando real é invocado.
 */
import type { TransporteCofre } from "./cofre-sessao";

export interface CredencialFalsa {
  conteudo: string | null;
}

export interface TransporteFalso extends TransporteCofre {
  chamadas: { comando: string; argumentos?: Record<string, unknown> }[];
  /** Próximas invocações falham com este erro (string = código do contrato; Error = falha de IPC). */
  falharCom: unknown;
}

export function criarTransporteFalso(
  credencial: CredencialFalsa = { conteudo: null },
): TransporteFalso {
  let ultimoSeq = 0;
  const transporte: TransporteFalso = {
    chamadas: [],
    falharCom: undefined,
    disponivel: () => true,
    async invocar(comando, argumentos) {
      transporte.chamadas.push(argumentos === undefined ? { comando } : { comando, argumentos });
      if (transporte.falharCom !== undefined) {
        // Como no Rust: a escrita tentada consome o seq mesmo quando o Windows falha.
        const seq = argumentos?.["seq"];
        if (typeof seq === "number" && seq > ultimoSeq) ultimoSeq = seq;
        throw transporte.falharCom;
      }
      if (comando === "sessao_carregar") return { conteudo: credencial.conteudo, seq: ultimoSeq };
      const seq = argumentos?.["seq"];
      if (typeof seq !== "number" || seq <= ultimoSeq) throw "GRAVACAO_OBSOLETA";
      ultimoSeq = seq;
      if (comando === "sessao_gravar") credencial.conteudo = String(argumentos?.["conteudo"]);
      else if (comando === "sessao_apagar") credencial.conteudo = null;
      else throw new Error(`comando desconhecido: ${comando}`);
      return null;
    },
  };
  return transporte;
}
