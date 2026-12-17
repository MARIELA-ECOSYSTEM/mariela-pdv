//! Fase 8.5 (E-09) — acesso ao **Windows Credential Manager** para a sessão do PDV, isolado atrás do trait [`Cofre`].
//!
//! Porte do `cofre.rs` do MARIELA Backoffice (Fase 22.8.8.2, M2), com a identidade PRÓPRIA do PDV. Os dois apps vivem
//! em repositórios e pipelines de release independentes, sem crate compartilhado; por isso o código foi trazido, não
//! referenciado. O comportamento é o mesmo: uma única credencial GENÉRICA (`CRED_TYPE_GENERIC`), persistência
//! `CRED_PERSIST_LOCAL_MACHINE` (fica neste computador, para este usuário do Windows), protegida pelo próprio Windows
//! (DPAPI) — nenhuma criptografia própria aqui. O alvo e o campo de usuário são FIXOS no código: o frontend nunca
//! escolhe qual credencial é lida, gravada ou apagada, e o PDV nunca alcança a credencial do Backoffice.
//!
//! O conteúdo é gravado como os BYTES UTF-8 recebidos, sem conversão. Só o alvo e o usuário são UTF-16 (exigência
//! das APIs `*W`).
//!
//! Todo código `unsafe` do PDV vive no submódulo `windows_nativo` abaixo, com as condições de segurança documentadas
//! em cada bloco. Nenhuma função daqui registra log, e nenhum erro carrega detalhe do sistema operacional ou do
//! conteúdo: há uma única falha genérica, [`FalhaCofre::Indisponivel`].

/// Alvo (`TargetName`) da credencial da sessão do PDV. Versionado: um formato futuro usa outro alvo.
pub const ALVO_SESSAO: &str = "com.mariela.pdv:sessao:v1";

/// Campo `UserName` da credencial: fixo e sem dado pessoal (nunca o código ou o nome da vendedora).
pub const USUARIO_CREDENCIAL: &str = "mariela-pdv";

/// Prefixo dos alvos do MARIELA Backoffice (oficial, isolado e homologação). O cofre do PDV nunca pode apontar para
/// nenhum deles — nem por diferença de maiúsculas, que o Credential Manager ignora.
const PREFIXO_BACKOFFICE: &str = "com.mariela.backoffice";

/// Regra pura do alvo permitido ao cofre do PDV.
pub fn alvo_permitido(alvo: &str) -> bool {
    !alvo.to_ascii_lowercase().starts_with(PREFIXO_BACKOFFICE)
}

/// Limite do Credential Manager para o conteúdo de uma credencial (`CRED_MAX_CREDENTIAL_BLOB_SIZE` = 5 × 512).
pub const TAMANHO_MAXIMO_CONTEUDO: usize = 2560;

/// Falha genérica do cofre. Deliberadamente sem detalhes (nem código do Windows): quem chama só precisa saber que
/// o cofre não pôde ser usado agora.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FalhaCofre {
    Indisponivel,
}

/// Operações sobre a ÚNICA credencial do cofre. Implementações: [`CofreWindows`] (real) e, nos testes, cofres falsos
/// em memória. `ler`/`gravar`/`apagar` não validam o conteúdo — isso é da camada de sessão (`sessao.rs`), que também
/// serializa as chamadas.
pub trait Cofre: Send + Sync {
    /// `Ok(None)` quando a credencial não existe; `Err` para qualquer outra falha.
    fn ler(&self) -> Result<Option<Vec<u8>>, FalhaCofre>;
    /// Substitui o conteúdo inteiro numa única gravação nativa.
    fn gravar(&self, conteudo: &[u8]) -> Result<(), FalhaCofre>;
    /// Apaga a credencial. Ausência não é erro (idempotente).
    fn apagar(&self) -> Result<(), FalhaCofre>;
}

#[cfg(windows)]
pub use windows_nativo::CofreWindows;

#[cfg(windows)]
mod windows_nativo {
    use super::{Cofre, FalhaCofre, ALVO_SESSAO, TAMANHO_MAXIMO_CONTEUDO, USUARIO_CREDENCIAL};
    use std::ptr;
    use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND, FILETIME};
    use windows_sys::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_MAX_CREDENTIAL_BLOB_SIZE,
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };

    // O limite público precisa ser exatamente o do Windows.
    const _: () = assert!(TAMANHO_MAXIMO_CONTEUDO == CRED_MAX_CREDENTIAL_BLOB_SIZE as usize);

    /// Converte para UTF-16 terminado em NUL (formato `PCWSTR` exigido pelas APIs `*W`).
    fn utf16_com_nul(texto: &str) -> Vec<u16> {
        texto.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Credential Manager real. Guarda o alvo e o usuário já convertidos; os buffers vivem enquanto a struct viver,
    /// então os ponteiros passados às APIs são válidos durante cada chamada.
    pub struct CofreWindows {
        alvo: Vec<u16>,
        usuario: Vec<u16>,
    }

    impl CofreWindows {
        /// O cofre da sessão do PDV (alvo fixo [`ALVO_SESSAO`]). Único construtor fora dos testes.
        pub fn sessao() -> Self {
            Self::com_alvo(ALVO_SESSAO)
        }

        /// Alvo arbitrário — usado APENAS pelo teste real `#[ignore]`, com um alvo sintético próprio, para nunca
        /// tocar a credencial de sessão de quem roda o teste. Alvos do Backoffice são recusados ANTES de qualquer FFI.
        pub(crate) fn com_alvo(alvo: &str) -> Self {
            assert!(
                super::alvo_permitido(alvo),
                "o cofre do PDV não pode usar um alvo do Backoffice"
            );
            Self {
                alvo: utf16_com_nul(alvo),
                usuario: utf16_com_nul(USUARIO_CREDENCIAL),
            }
        }
    }

    /// Dono de um `CREDENTIALW` alocado pelo `CredReadW`: libera com `CredFree` ao sair de escopo — inclusive em
    /// todos os caminhos de erro e de `return` antecipado.
    struct CredencialLida(*mut CREDENTIALW);

    impl Drop for CredencialLida {
        fn drop(&mut self) {
            if !self.0.is_null() {
                // SAFETY: o ponteiro veio de um `CredReadW` bem-sucedido e é liberado exatamente uma vez aqui.
                unsafe { CredFree(self.0 as *const core::ffi::c_void) };
            }
        }
    }

    impl Cofre for CofreWindows {
        fn ler(&self) -> Result<Option<Vec<u8>>, FalhaCofre> {
            let mut saida: *mut CREDENTIALW = ptr::null_mut();
            // SAFETY: `self.alvo` é UTF-16 terminado em NUL e vive durante a chamada; `saida` é um ponteiro de saída
            // válido. Flags = 0 (nenhuma opção). A API não retém nossos buffers.
            let ok = unsafe { CredReadW(self.alvo.as_ptr(), CRED_TYPE_GENERIC, 0, &mut saida) };
            if ok == 0 {
                // SAFETY: leitura do último erro da thread, logo após a chamada que falhou.
                let erro = unsafe { GetLastError() };
                return if erro == ERROR_NOT_FOUND {
                    Ok(None)
                } else {
                    Err(FalhaCofre::Indisponivel)
                };
            }
            let lida = CredencialLida(saida);
            if lida.0.is_null() {
                return Err(FalhaCofre::Indisponivel);
            }
            // SAFETY: após sucesso, `lida.0` aponta para um `CREDENTIALW` válido, alocado pelo sistema, que só é
            // liberado no `Drop` de `lida` — depois da cópia abaixo.
            let credencial = unsafe { &*lida.0 };
            let tamanho = credencial.CredentialBlobSize as usize;
            if tamanho > TAMANHO_MAXIMO_CONTEUDO {
                return Err(FalhaCofre::Indisponivel);
            }
            if tamanho == 0 || credencial.CredentialBlob.is_null() {
                return Ok(Some(Vec::new()));
            }
            // SAFETY: o Windows garante `CredentialBlobSize` bytes válidos em `CredentialBlob` enquanto a estrutura
            // não for liberada; o tamanho foi limitado acima. Copiamos para memória nossa antes do `CredFree`.
            let bytes =
                unsafe { std::slice::from_raw_parts(credencial.CredentialBlob, tamanho) }.to_vec();
            Ok(Some(bytes))
        }

        fn gravar(&self, conteudo: &[u8]) -> Result<(), FalhaCofre> {
            if conteudo.len() > TAMANHO_MAXIMO_CONTEUDO {
                return Err(FalhaCofre::Indisponivel); // a camada de sessão já recusa antes; defesa extra
            }
            let credencial = CREDENTIALW {
                Flags: 0,
                Type: CRED_TYPE_GENERIC,
                TargetName: self.alvo.as_ptr() as *mut u16,
                Comment: ptr::null_mut(),
                LastWritten: FILETIME {
                    dwLowDateTime: 0,
                    dwHighDateTime: 0,
                },
                CredentialBlobSize: conteudo.len() as u32,
                CredentialBlob: conteudo.as_ptr() as *mut u8,
                Persist: CRED_PERSIST_LOCAL_MACHINE,
                AttributeCount: 0,
                Attributes: ptr::null_mut(),
                TargetAlias: ptr::null_mut(),
                UserName: self.usuario.as_ptr() as *mut u16,
            };
            // SAFETY: `CredWriteW` só LÊ a estrutura e os buffers apontados (os `*mut` são exigência da assinatura;
            // nada é escrito neles). Todos os ponteiros (alvo, usuário, conteúdo) são válidos durante a chamada e o
            // tamanho do conteúdo é o real. A gravação substitui a credencial inteira de uma vez.
            let ok = unsafe { CredWriteW(&credencial, 0) };
            if ok == 0 {
                Err(FalhaCofre::Indisponivel)
            } else {
                Ok(())
            }
        }

        fn apagar(&self) -> Result<(), FalhaCofre> {
            // SAFETY: `self.alvo` é UTF-16 terminado em NUL e vive durante a chamada. Apaga só este alvo genérico.
            let ok = unsafe { CredDeleteW(self.alvo.as_ptr(), CRED_TYPE_GENERIC, 0) };
            if ok != 0 {
                return Ok(());
            }
            // SAFETY: leitura do último erro da thread, logo após a chamada que falhou.
            let erro = unsafe { GetLastError() };
            if erro == ERROR_NOT_FOUND {
                Ok(())
            } else {
                Err(FalhaCofre::Indisponivel)
            }
        }
    }

    /// Identidade do cofre real. Nenhum destes testes chama a API do Windows: só constroem o cofre (conversão de
    /// strings) e inspecionam o alvo; a recusa dos alvos do Backoffice acontece ANTES de qualquer FFI.
    #[cfg(test)]
    mod testes_identidade {
        use super::{utf16_com_nul, CofreWindows};

        #[test]
        fn cofre_da_sessao_usa_o_alvo_e_o_usuario_do_pdv() {
            let cofre = CofreWindows::sessao();
            assert_eq!(cofre.alvo, utf16_com_nul("com.mariela.pdv:sessao:v1"));
            assert_eq!(cofre.usuario, utf16_com_nul("mariela-pdv"));
        }

        #[test]
        #[should_panic(expected = "não pode usar um alvo do Backoffice")]
        fn cofre_do_pdv_recusa_o_alvo_do_backoffice() {
            let _ = CofreWindows::com_alvo("com.mariela.backoffice:sessao:v1");
        }

        #[test]
        #[should_panic(expected = "não pode usar um alvo do Backoffice")]
        fn cofre_do_pdv_recusa_o_alvo_do_backoffice_com_outras_maiusculas() {
            let _ = CofreWindows::com_alvo("COM.MARIELA.BACKOFFICE.HOMOLOGACAO:SESSAO:V1");
        }
    }
}

/// Regra pura do alvo permitido.
#[cfg(test)]
mod testes_alvo {
    use super::{alvo_permitido, ALVO_SESSAO, USUARIO_CREDENCIAL};

    #[test]
    fn constantes_do_cofre_sao_as_do_pdv() {
        assert_eq!(ALVO_SESSAO, "com.mariela.pdv:sessao:v1");
        assert_eq!(USUARIO_CREDENCIAL, "mariela-pdv");
        assert!(alvo_permitido(ALVO_SESSAO));
    }

    #[test]
    fn alvos_do_backoffice_sao_recusados_em_qualquer_grafia() {
        for alvo in [
            "com.mariela.backoffice:sessao:v1",
            "com.mariela.backoffice.isolado:sessao:v1",
            "com.mariela.backoffice.homologacao:sessao:v1",
            "COM.MARIELA.BACKOFFICE:SESSAO:V1",
        ] {
            assert!(!alvo_permitido(alvo), "{alvo}");
        }
        assert!(alvo_permitido("com.mariela.pdv:sessao:teste-85-1-2"));
    }
}

/// Plataformas sem Credential Manager (o PDV é distribuído só para Windows): o cofre está sempre indisponível —
/// nunca há armazenamento alternativo silencioso.
#[cfg(not(windows))]
pub struct CofreIndisponivel;

#[cfg(not(windows))]
impl Cofre for CofreIndisponivel {
    fn ler(&self) -> Result<Option<Vec<u8>>, FalhaCofre> {
        Err(FalhaCofre::Indisponivel)
    }
    fn gravar(&self, _conteudo: &[u8]) -> Result<(), FalhaCofre> {
        Err(FalhaCofre::Indisponivel)
    }
    fn apagar(&self) -> Result<(), FalhaCofre> {
        Err(FalhaCofre::Indisponivel)
    }
}

/// Teste REAL do Credential Manager — `#[ignore]`: rodar só manualmente, numa máquina Windows, com:
///
/// ```text
/// cargo test --manifest-path src-tauri/Cargo.toml credential_manager_real -- --ignored --nocapture
/// ```
///
/// Usa um alvo sintético exclusivo (`com.mariela.pdv:sessao:teste-85-<pid>-<nanos>`), nunca o alvo da sessão, e
/// tokens sintéticos; a credencial é apagada ao final mesmo se uma asserção falhar (guarda com `Drop`).
#[cfg(all(test, windows))]
mod teste_real {
    use super::{Cofre, CofreWindows};
    use crate::sessao::ServicoSessao;

    struct ApagarAoSair(String);
    impl Drop for ApagarAoSair {
        fn drop(&mut self) {
            let _ = CofreWindows::com_alvo(&self.0).apagar();
        }
    }

    #[test]
    #[ignore = "usa o Credential Manager real: só manualmente, com alvo sintético"]
    fn credential_manager_real() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let alvo = format!(
            "com.mariela.pdv:sessao:teste-85-{}-{}",
            std::process::id(),
            nanos
        );
        let _limpeza = ApagarAoSair(alvo.clone());
        let cofre = CofreWindows::com_alvo(&alvo);

        // Cofre direto: ausência, gravação, leitura, comparação, exclusão, ausência.
        assert_eq!(cofre.ler(), Ok(None));
        let conteudo = crate::sessao::testes_comuns::conteudo_valido();
        cofre.gravar(conteudo.as_bytes()).expect("gravação real");
        assert_eq!(cofre.ler(), Ok(Some(conteudo.as_bytes().to_vec())));
        cofre.apagar().expect("exclusão real");
        assert_eq!(cofre.ler(), Ok(None));
        cofre.apagar().expect("exclusão repetida é idempotente");

        // Ciclo de vida pelo serviço: login (gravar), renovação (gravar outro par), "reabrir o app" (um serviço NOVO,
        // como um processo novo, lê o que o anterior gravou), logout (apagar) e reabrir de novo (sem sessão).
        let servico = ServicoSessao::com_cofre(Box::new(CofreWindows::com_alvo(&alvo)));
        servico.gravar(conteudo.clone(), 1).expect("login");
        let renovado = crate::sessao::testes_comuns::conteudo_renovado();
        servico.gravar(renovado.clone(), 2).expect("renovação");
        drop(servico);
        let reaberto = ServicoSessao::com_cofre(Box::new(CofreWindows::com_alvo(&alvo)));
        let lida = reaberto.carregar().expect("leitura após reabrir");
        assert_eq!(lida.conteudo.as_deref(), Some(renovado.as_str()));
        assert_eq!(lida.seq, 0, "o seq é do processo, nunca persistido");
        reaberto.apagar(1).expect("logout");
        drop(reaberto);
        let depois_do_logout = ServicoSessao::com_cofre(Box::new(CofreWindows::com_alvo(&alvo)));
        assert!(depois_do_logout
            .carregar()
            .expect("leitura após logout")
            .conteudo
            .is_none());
    }
}
