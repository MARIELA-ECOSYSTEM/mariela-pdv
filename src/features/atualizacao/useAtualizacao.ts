import { useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  PREFIXO_DOWNLOAD_PDV,
  verificarAtualizacao,
  type DependenciasAtualizacao,
} from "@/lib/atualizacao";
import { usandoMock } from "@/services/pdv-data-source";

/**
 * Estado da verificação de atualização mostrado no login (mesmo contrato do
 * `useUpdaterStatus` do Backoffice). `desativado`: fonte mock (ambiente de
 * desenvolvimento isolado) — nenhuma consulta ao GitHub, como no Backoffice.
 */
export type EstadoAtualizacao = "verificando" | "atualizado" | "disponivel" | "erro" | "desativado";

export interface StatusAtualizacao {
  estado: EstadoAtualizacao;
  versaoAtual: string | null;
  versaoDisponivel: string | null;
  notas: string | null;
  erro: string | null;
  /** Há instalador para abrir no navegador (`*-setup.exe` da release). */
  podeBaixar: boolean;
  /** Abre o instalador no navegador padrão. Nunca baixa nem instala nada dentro do app. */
  baixarAgora: () => void;
  tentarNovamente: () => void;
}

const DEPENDENCIAS_PADRAO: DependenciasAtualizacao = {
  obterVersaoInstalada: getVersion,
  buscar: (url, init) => fetch(url, init),
};

export function useAtualizacao(
  opcoes: {
    desativado?: boolean;
    dependencias?: DependenciasAtualizacao;
    abrirLink?: (url: string) => Promise<void>;
  } = {},
): StatusAtualizacao {
  const desativado = opcoes.desativado ?? usandoMock;
  const dependencias = opcoes.dependencias ?? DEPENDENCIAS_PADRAO;
  const abrirLink = opcoes.abrirLink ?? openUrl;

  const [estado, setEstado] = useState<EstadoAtualizacao>(
    desativado ? "desativado" : "verificando",
  );
  const [versaoAtual, setVersaoAtual] = useState<string | null>(null);
  const [versaoDisponivel, setVersaoDisponivel] = useState<string | null>(null);
  const [notas, setNotas] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [urlInstalador, setUrlInstalador] = useState<string | null>(null);
  const emAndamento = useRef(false);
  const montado = useRef(true);

  const verificar = useCallback(() => {
    if (desativado || emAndamento.current) return;
    emAndamento.current = true;
    setEstado("verificando");
    setErro(null);
    void verificarAtualizacao(dependencias).then((r) => {
      emAndamento.current = false;
      if (!montado.current) return;
      setVersaoAtual(r.versaoAtual);
      if (r.estado === "disponivel") {
        setVersaoDisponivel(r.versaoDisponivel);
        setNotas(r.notas);
        setUrlInstalador(r.urlInstalador);
      } else {
        setVersaoDisponivel(null);
        setNotas(null);
        setUrlInstalador(null);
      }
      setErro(r.estado === "erro" ? r.mensagem : null);
      setEstado(r.estado);
    });
    // `dependencias` e `desativado` são fixos durante a vida da tela de login.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    montado.current = true;
    verificar(); // uma vez, ao abrir a tela de login
    return () => {
      montado.current = false;
    };
  }, [verificar]);

  const baixarAgora = useCallback(() => {
    if (!urlInstalador || !urlInstalador.startsWith(PREFIXO_DOWNLOAD_PDV)) return;
    void abrirLink(urlInstalador).catch(() => {
      // Falha ao abrir o navegador: nada a fazer aqui; o login continua normal.
    });
  }, [urlInstalador, abrirLink]);

  return {
    estado,
    versaoAtual,
    versaoDisponivel,
    notas,
    erro,
    podeBaixar: !!urlInstalador,
    baixarAgora,
    tentarNovamente: verificar,
  };
}
