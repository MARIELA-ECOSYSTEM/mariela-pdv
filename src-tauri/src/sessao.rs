//! Fase 8.5 (E-09) — armazenamento nativo da SESSÃO do PDV: validação estrita do formato v1, controle de sequência e
//! serialização das operações sobre o [`Cofre`], expostos ao frontend por três comandos Tauri.
//!
//! Mesmo contrato e mesmas regras do `sessao.rs` do MARIELA Backoffice (Fase 22.8.8.2, M2); muda só o formato do
//! conteúdo (o PDV não guarda expiração nem pendência de renovação).
//!
//! ## Contrato
//! - `sessao_carregar() -> { conteudo: string | null, seq: number }`
//! - `sessao_gravar({ conteudo, seq })`
//! - `sessao_apagar({ seq })`
//! - Erros: SOMENTE os códigos `COFRE_INDISPONIVEL`, `FORMATO_INVALIDO`, `GRAVACAO_OBSOLETA`, `TAMANHO_EXCEDIDO`.
//!   Nunca mensagens do Windows, nunca trechos do conteúdo.
//!
//! ## Sequência (`seq`)
//! - Escopo: o PROCESSO do aplicativo. Começa em 0 a cada abertura e não é persistido.
//! - `sessao_carregar` devolve o `seq` vigente; o frontend continua a partir dele (inclusive após recarregar a página
//!   dentro do mesmo processo, quando o contador do JavaScript recomeça).
//! - `gravar`/`apagar` exigem `seq` ESTRITAMENTE maior que o último aceito; senão `GRAVACAO_OBSOLETA` e nada muda.
//! - O `seq` é consumido quando a operação é tentada no cofre — mesmo que o Windows falhe. Assim, uma operação mais
//!   antiga que chegue depois nunca prevalece sobre uma mais nova. Conteúdo inválido ou grande demais é recusado ANTES
//!   e não consome `seq`.
//! - Um único `Mutex` guarda o `seq` E serializa o acesso ao cofre: duas operações nunca se intercalam.
//!
//! ## Formato v1 (JSON UTF-8, no máximo 2.560 bytes)
//! ```json
//! { "v": 1, "accessToken": "…", "refreshToken": "…" }
//! ```
//! Os três campos são obrigatórios; campos desconhecidos são recusados.

use crate::cofre::{Cofre, FalhaCofre, TAMANHO_MAXIMO_CONTEUDO};
use serde::{Serialize, Serializer};
use serde_json::{Map, Value};
use std::fmt;
use std::sync::Mutex;

/// Erros expostos ao frontend — só códigos estáveis, sem nenhum dado.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ErroSessao {
    CofreIndisponivel,
    FormatoInvalido,
    GravacaoObsoleta,
    TamanhoExcedido,
}

impl ErroSessao {
    pub fn codigo(self) -> &'static str {
        match self {
            ErroSessao::CofreIndisponivel => "COFRE_INDISPONIVEL",
            ErroSessao::FormatoInvalido => "FORMATO_INVALIDO",
            ErroSessao::GravacaoObsoleta => "GRAVACAO_OBSOLETA",
            ErroSessao::TamanhoExcedido => "TAMANHO_EXCEDIDO",
        }
    }
}

impl fmt::Display for ErroSessao {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.codigo())
    }
}

/// Serializado para o frontend como a string do código (ex.: `"FORMATO_INVALIDO"`).
impl Serialize for ErroSessao {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.codigo())
    }
}

impl From<FalhaCofre> for ErroSessao {
    fn from(_: FalhaCofre) -> Self {
        ErroSessao::CofreIndisponivel
    }
}

/// Resposta de `sessao_carregar`. Sem `Debug` de propósito: contém tokens.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessaoCarregada {
    pub conteudo: Option<String>,
    pub seq: u64,
}

// ─── Validação do formato v1 ─────────────────────────────────────────────────────────────────────────────────────

const VERSAO_FORMATO: u64 = 1;
const CAMPOS_SESSAO: [&str; 3] = ["v", "accessToken", "refreshToken"];

/// O objeto tem exatamente estes campos — nem a menos, nem a mais.
fn campos_exatos(objeto: &Map<String, Value>, esperados: &[&str]) -> bool {
    objeto.len() == esperados.len() && esperados.iter().all(|c| objeto.contains_key(*c))
}

/// Access token: o JWT do backend (base64url em três partes). O alfabeto aceito é um pouco mais amplo (inclui `.`,
/// `~`, `+`, `/`, `=`), mas sem espaços, controles ou aspas. Mesma regra do Backoffice.
fn access_token_valido(valor: &Value) -> bool {
    match valor.as_str() {
        Some(t) => {
            (1..=2048).contains(&t.len())
                && t.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.~+/=".contains(&b))
        }
        None => false,
    }
}

/// Refresh token: opaco, base64url (32 bytes → 43 caracteres no backend atual); aceita de 16 a 512.
fn refresh_token_valido(valor: &Value) -> bool {
    match valor.as_str() {
        Some(t) => {
            (16..=512).contains(&t.len())
                && t.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        }
        None => false,
    }
}

/// Valida o conteúdo completo. Tamanho primeiro (antes de qualquer parse). Nenhum erro carrega o conteúdo.
pub fn validar_conteudo(conteudo: &str) -> Result<(), ErroSessao> {
    if conteudo.len() > TAMANHO_MAXIMO_CONTEUDO {
        return Err(ErroSessao::TamanhoExcedido);
    }
    let valor: Value = serde_json::from_str(conteudo).map_err(|_| ErroSessao::FormatoInvalido)?;
    let objeto = valor.as_object().ok_or(ErroSessao::FormatoInvalido)?;
    let valido = campos_exatos(objeto, &CAMPOS_SESSAO)
        && objeto["v"].as_u64() == Some(VERSAO_FORMATO)
        && access_token_valido(&objeto["accessToken"])
        && refresh_token_valido(&objeto["refreshToken"]);
    if valido {
        Ok(())
    } else {
        Err(ErroSessao::FormatoInvalido)
    }
}

// ─── Serviço ─────────────────────────────────────────────────────────────────────────────────────────────────────

/// Estado gerenciado pelo Tauri. O `Mutex` protege o último `seq` aceito e é mantido durante toda a operação no
/// cofre, serializando leitura/gravação/exclusão.
pub struct ServicoSessao {
    cofre: Box<dyn Cofre>,
    ultimo_seq: Mutex<u64>,
}

impl ServicoSessao {
    pub fn com_cofre(cofre: Box<dyn Cofre>) -> Self {
        Self {
            cofre,
            ultimo_seq: Mutex::new(0),
        }
    }

    /// Cofre nativo da plataforma: Credential Manager no Windows; indisponível nas demais (sem alternativa silenciosa).
    pub fn nativo() -> Self {
        #[cfg(windows)]
        let cofre: Box<dyn Cofre> = Box::new(crate::cofre::CofreWindows::sessao());
        #[cfg(not(windows))]
        let cofre: Box<dyn Cofre> = Box::new(crate::cofre::CofreIndisponivel);
        Self::com_cofre(cofre)
    }

    /// Um `Mutex` envenenado (pânico em outra thread) não pode travar a sessão: o `u64` interno continua consistente,
    /// então o guard é recuperado.
    fn travar(&self) -> std::sync::MutexGuard<'_, u64> {
        self.ultimo_seq
            .lock()
            .unwrap_or_else(|envenenado| envenenado.into_inner())
    }

    pub fn carregar(&self) -> Result<SessaoCarregada, ErroSessao> {
        let ultimo = self.travar();
        let conteudo = match self.cofre.ler()? {
            None => None,
            Some(bytes) => {
                if bytes.len() > TAMANHO_MAXIMO_CONTEUDO {
                    return Err(ErroSessao::FormatoInvalido);
                }
                let texto = String::from_utf8(bytes).map_err(|_| ErroSessao::FormatoInvalido)?;
                validar_conteudo(&texto)?;
                Some(texto)
            }
        };
        Ok(SessaoCarregada {
            conteudo,
            seq: *ultimo,
        })
    }

    pub fn gravar(&self, conteudo: String, seq: u64) -> Result<(), ErroSessao> {
        validar_conteudo(&conteudo)?;
        let mut ultimo = self.travar();
        if seq <= *ultimo {
            return Err(ErroSessao::GravacaoObsoleta);
        }
        *ultimo = seq;
        self.cofre.gravar(conteudo.as_bytes())?;
        Ok(())
    }

    pub fn apagar(&self, seq: u64) -> Result<(), ErroSessao> {
        let mut ultimo = self.travar();
        if seq <= *ultimo {
            return Err(ErroSessao::GravacaoObsoleta);
        }
        *ultimo = seq;
        self.cofre.apagar()?;
        Ok(())
    }
}

// ─── Comandos Tauri (permitidos só para a janela `main` — ver `capabilities/sessao.json`) ─────────────────────────

#[tauri::command]
pub fn sessao_carregar(
    servico: tauri::State<'_, ServicoSessao>,
) -> Result<SessaoCarregada, ErroSessao> {
    servico.carregar()
}

#[tauri::command]
pub fn sessao_gravar(
    servico: tauri::State<'_, ServicoSessao>,
    conteudo: String,
    seq: u64,
) -> Result<(), ErroSessao> {
    servico.gravar(conteudo, seq)
}

#[tauri::command]
pub fn sessao_apagar(servico: tauri::State<'_, ServicoSessao>, seq: u64) -> Result<(), ErroSessao> {
    servico.apagar(seq)
}

// ─── Testes (cofre falso, sem Credential Manager) ────────────────────────────────────────────────────────────────

/// Dados SINTÉTICOS compartilhados com o teste real (`cofre.rs`) e o harness de ACL (`tests/acl.rs`).
#[cfg(test)]
pub(crate) mod testes_comuns {
    pub const ACCESS: &str =
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzaW50ZXRpY28tcGR2In0.c2ludGV0aWNvLXBkdg";
    pub const REFRESH: &str = "refresh_sintetico_pdv_0123456789abcdefghijk";
    pub const ACCESS_RENOVADO: &str =
        "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZW5vdmFkby1wZHYifQ.cmVub3ZhZG8tcGR2";
    pub const REFRESH_RENOVADO: &str = "refresh_renovado_pdv_9876543210zyxwvutsrqp";

    pub fn conteudo_valido() -> String {
        format!(r#"{{"v":1,"accessToken":"{ACCESS}","refreshToken":"{REFRESH}"}}"#)
    }

    pub fn conteudo_renovado() -> String {
        format!(
            r#"{{"v":1,"accessToken":"{ACCESS_RENOVADO}","refreshToken":"{REFRESH_RENOVADO}"}}"#
        )
    }
}

#[cfg(test)]
mod testes {
    use super::testes_comuns::*;
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::Arc;

    /// Cofre em memória, com falha injetável e contagem de chamadas.
    #[derive(Default)]
    struct CofreFalso {
        conteudo: Mutex<Option<Vec<u8>>>,
        falhar: AtomicBool,
        gravacoes: AtomicUsize,
    }

    impl Cofre for Arc<CofreFalso> {
        fn ler(&self) -> Result<Option<Vec<u8>>, FalhaCofre> {
            if self.falhar.load(Ordering::SeqCst) {
                return Err(FalhaCofre::Indisponivel);
            }
            Ok(self.conteudo.lock().unwrap().clone())
        }
        fn gravar(&self, conteudo: &[u8]) -> Result<(), FalhaCofre> {
            if self.falhar.load(Ordering::SeqCst) {
                return Err(FalhaCofre::Indisponivel);
            }
            self.gravacoes.fetch_add(1, Ordering::SeqCst);
            *self.conteudo.lock().unwrap() = Some(conteudo.to_vec());
            Ok(())
        }
        fn apagar(&self) -> Result<(), FalhaCofre> {
            if self.falhar.load(Ordering::SeqCst) {
                return Err(FalhaCofre::Indisponivel);
            }
            *self.conteudo.lock().unwrap() = None;
            Ok(())
        }
    }

    fn servico() -> (ServicoSessao, Arc<CofreFalso>) {
        let cofre = Arc::new(CofreFalso::default());
        (ServicoSessao::com_cofre(Box::new(cofre.clone())), cofre)
    }

    /// Conteúdo v1 com um campo substituído por JSON bruto.
    fn com_campo(campo: &str, json: &str) -> String {
        let mut v: Value = serde_json::from_str(&conteudo_valido()).unwrap();
        v[campo] = serde_json::from_str(json).unwrap();
        v.to_string()
    }

    // ── ciclo de vida ──

    #[test]
    fn carregar_sem_credencial_devolve_ausencia_e_seq_zero() {
        let (s, _) = servico();
        let r = s.carregar().unwrap();
        assert!(r.conteudo.is_none());
        assert_eq!(r.seq, 0);
    }

    #[test]
    fn login_renovacao_reabertura_e_logout() {
        let cofre = Arc::new(CofreFalso::default());
        let s = ServicoSessao::com_cofre(Box::new(cofre.clone()));
        s.gravar(conteudo_valido(), 1).unwrap(); // login
        s.gravar(conteudo_renovado(), 2).unwrap(); // renovação (refresh rotativo)
        assert_eq!(cofre.gravacoes.load(Ordering::SeqCst), 2);
        drop(s);

        // "Reabrir o app": um serviço NOVO (seq do processo volta a 0) lê o par renovado.
        let reaberto = ServicoSessao::com_cofre(Box::new(cofre.clone()));
        let lida = reaberto.carregar().unwrap();
        assert_eq!(lida.conteudo.as_deref(), Some(conteudo_renovado().as_str()));
        assert_eq!(lida.seq, 0);

        reaberto.apagar(1).unwrap(); // logout
        drop(reaberto);
        let depois = ServicoSessao::com_cofre(Box::new(cofre));
        assert!(depois.carregar().unwrap().conteudo.is_none());
    }

    #[test]
    fn apagar_e_apagar_de_novo_sao_idempotentes() {
        let (s, _) = servico();
        s.gravar(conteudo_valido(), 1).unwrap();
        s.apagar(2).unwrap();
        assert!(s.carregar().unwrap().conteudo.is_none());
        s.apagar(3).unwrap();
        assert!(s.carregar().unwrap().conteudo.is_none());
    }

    #[test]
    fn credencial_corrompida_no_cofre_e_recusada_na_leitura() {
        let (s, cofre) = servico();
        *cofre.conteudo.lock().unwrap() = Some(b"{nao e json".to_vec());
        assert_eq!(s.carregar().err(), Some(ErroSessao::FormatoInvalido));
        *cofre.conteudo.lock().unwrap() = Some(vec![0xff, 0xfe, 0x00]); // UTF-8 inválido
        assert_eq!(s.carregar().err(), Some(ErroSessao::FormatoInvalido));
    }

    #[test]
    fn credencial_do_formato_do_backoffice_e_recusada() {
        // Defesa: o formato do Backoffice (com expiresAt/pendencia) nunca é aceito como sessão do PDV.
        let (s, cofre) = servico();
        let backoffice = format!(
            r#"{{"v":1,"accessToken":"{ACCESS}","refreshToken":"{REFRESH}","expiresAt":1,"pendencia":null}}"#
        );
        *cofre.conteudo.lock().unwrap() = Some(backoffice.into_bytes());
        assert_eq!(s.carregar().err(), Some(ErroSessao::FormatoInvalido));
    }

    // ── validação ──

    #[test]
    fn conteudo_valido_e_aceito() {
        assert_eq!(validar_conteudo(&conteudo_valido()), Ok(()));
        assert_eq!(validar_conteudo(&conteudo_renovado()), Ok(()));
    }

    #[test]
    fn conteudo_malformado_e_recusado() {
        for invalido in [
            "",
            "nao json",
            "[]",
            "null",
            "1",
            r#""texto""#,
            "{",
            r#"{"v":1}"#,
        ] {
            assert_eq!(
                validar_conteudo(invalido),
                Err(ErroSessao::FormatoInvalido),
                "{invalido}"
            );
        }
    }

    #[test]
    fn versao_desconhecida_e_recusada() {
        for v in ["0", "2", "1.5", r#""1""#, "null", "-1"] {
            assert_eq!(
                validar_conteudo(&com_campo("v", v)),
                Err(ErroSessao::FormatoInvalido),
                "v={v}"
            );
        }
    }

    #[test]
    fn campo_desconhecido_ou_ausente_e_recusado() {
        let mut v: Value = serde_json::from_str(&conteudo_valido()).unwrap();
        v["extra"] = Value::Bool(true);
        assert_eq!(
            validar_conteudo(&v.to_string()),
            Err(ErroSessao::FormatoInvalido)
        );
        for campo in CAMPOS_SESSAO {
            let mut v: Value = serde_json::from_str(&conteudo_valido()).unwrap();
            v.as_object_mut().unwrap().remove(campo);
            assert_eq!(
                validar_conteudo(&v.to_string()),
                Err(ErroSessao::FormatoInvalido),
                "sem {campo}"
            );
        }
    }

    #[test]
    fn tipos_e_tokens_invalidos_sao_recusados() {
        let casos = [
            ("accessToken", r#""""#),
            ("accessToken", r#""com espaco""#),
            ("accessToken", r#""aspas\"dentro""#),
            ("accessToken", "123"),
            ("accessToken", "null"),
            ("refreshToken", r#""curto""#),
            ("refreshToken", r#""refresh.com.ponto.0123456789abcdef""#),
            ("refreshToken", "null"),
        ];
        for (campo, json) in casos {
            assert_eq!(
                validar_conteudo(&com_campo(campo, json)),
                Err(ErroSessao::FormatoInvalido),
                "{campo}={json}"
            );
        }
    }

    #[test]
    fn limite_de_tamanho_2560_bytes() {
        // Conteúdo VÁLIDO com exatamente 2.560 bytes é aceito; um byte a mais é recusado ANTES de qualquer parse. O
        // preenchimento respeita os tetos de cada campo: refresh token até 512 caracteres, o restante no access token
        // (até 2.048) — com os dois no teto, o JSON passaria do limite do Windows.
        let base = conteudo_valido();
        let mut falta = TAMANHO_MAXIMO_CONTEUDO - base.len();
        let extra_refresh = falta.min(512 - REFRESH.len());
        falta -= extra_refresh;
        let refresh_longo = format!("{REFRESH}{}", "r".repeat(extra_refresh));
        let access_longo = format!("{ACCESS}{}", "a".repeat(falta));
        assert!(access_longo.len() <= 2048 && refresh_longo.len() <= 512);
        let no_limite = base
            .replace(ACCESS, &access_longo)
            .replace(REFRESH, &refresh_longo);
        assert_eq!(no_limite.len(), TAMANHO_MAXIMO_CONTEUDO);
        assert_eq!(validar_conteudo(&no_limite), Ok(()));
        let acima = base
            .replace(ACCESS, &format!("{access_longo}a"))
            .replace(REFRESH, &refresh_longo);
        assert_eq!(acima.len(), TAMANHO_MAXIMO_CONTEUDO + 1);
        assert_eq!(validar_conteudo(&acima), Err(ErroSessao::TamanhoExcedido));

        let (s, cofre) = servico();
        assert_eq!(s.gravar(acima, 1), Err(ErroSessao::TamanhoExcedido));
        assert_eq!(cofre.gravacoes.load(Ordering::SeqCst), 0);
        assert_eq!(s.gravar(no_limite, 1), Ok(())); // recusa por tamanho não consumiu o seq
    }

    #[test]
    fn invalido_nao_grava_nem_consome_seq() {
        let (s, cofre) = servico();
        assert_eq!(s.gravar("{}".into(), 1), Err(ErroSessao::FormatoInvalido));
        assert_eq!(cofre.gravacoes.load(Ordering::SeqCst), 0);
        assert_eq!(s.carregar().unwrap().seq, 0);
        assert_eq!(s.gravar(conteudo_valido(), 1), Ok(()));
    }

    // ── sequência e concorrência ──

    #[test]
    fn sequencia_crescente_e_gravacao_obsoleta() {
        let (s, _) = servico();
        s.gravar(conteudo_valido(), 1).unwrap();
        s.gravar(conteudo_renovado(), 5).unwrap();
        assert_eq!(
            s.gravar(conteudo_valido(), 5),
            Err(ErroSessao::GravacaoObsoleta)
        );
        assert_eq!(
            s.gravar(conteudo_valido(), 3),
            Err(ErroSessao::GravacaoObsoleta)
        );
        assert_eq!(
            s.carregar().unwrap().conteudo.as_deref(),
            Some(conteudo_renovado().as_str())
        );
        assert_eq!(s.carregar().unwrap().seq, 5);
    }

    #[test]
    fn exclusao_obsoleta_nao_apaga_gravacao_mais_nova() {
        let (s, _) = servico();
        s.gravar(conteudo_valido(), 10).unwrap();
        assert_eq!(s.apagar(9), Err(ErroSessao::GravacaoObsoleta));
        assert!(s.carregar().unwrap().conteudo.is_some());
    }

    #[test]
    fn falha_do_cofre_nao_corrompe_estado_e_operacao_antiga_nao_prevalece() {
        let (s, cofre) = servico();
        s.gravar(conteudo_valido(), 1).unwrap();

        cofre.falhar.store(true, Ordering::SeqCst);
        assert_eq!(
            s.gravar(conteudo_renovado(), 2),
            Err(ErroSessao::CofreIndisponivel)
        );
        assert_eq!(s.carregar().err(), Some(ErroSessao::CofreIndisponivel));
        assert_eq!(s.apagar(3), Err(ErroSessao::CofreIndisponivel));
        cofre.falhar.store(false, Ordering::SeqCst);

        // A credencial ficou como estava; os seqs 2 e 3 foram consumidos.
        let r = s.carregar().unwrap();
        assert_eq!(r.conteudo.as_deref(), Some(conteudo_valido().as_str()));
        assert_eq!(r.seq, 3);
        assert_eq!(
            s.gravar(conteudo_renovado(), 3),
            Err(ErroSessao::GravacaoObsoleta)
        );
        // O frontend repete com um seq novo e a operação passa.
        assert_eq!(s.gravar(conteudo_renovado(), 4), Ok(()));
    }

    #[test]
    fn comandos_concorrentes_a_operacao_mais_nova_sempre_prevalece() {
        for rodada in 0..50 {
            let (s, _) = servico();
            let s = Arc::new(s);
            let mut threads = Vec::new();
            let mut ordem: Vec<u64> = (1..=16).collect();
            ordem.rotate_left(rodada % 16);
            ordem.reverse();
            for seq in ordem {
                let s = Arc::clone(&s);
                threads.push(std::thread::spawn(move || {
                    if seq == 16 {
                        s.gravar(conteudo_renovado(), seq)
                    } else if seq % 2 == 0 {
                        s.gravar(conteudo_valido(), seq)
                    } else {
                        s.apagar(seq)
                    }
                }));
            }
            let resultados: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).collect();
            assert!(resultados
                .iter()
                .all(|r| r.is_ok() || *r == Err(ErroSessao::GravacaoObsoleta)));
            let final_ = s.carregar().unwrap();
            assert_eq!(final_.seq, 16, "rodada {rodada}");
            assert_eq!(
                final_.conteudo.as_deref(),
                Some(conteudo_renovado().as_str()),
                "rodada {rodada}"
            );
        }
    }

    // ── segurança ──

    #[test]
    fn erros_nunca_revelam_tokens_ou_conteudo() {
        let (s, cofre) = servico();
        let segredos = [ACCESS, REFRESH, ACCESS_RENOVADO, REFRESH_RENOVADO];
        let mut erros = vec![
            s.gravar(com_campo("v", "9"), 1).unwrap_err(),
            s.gravar(format!("{}x", conteudo_valido()), 1).unwrap_err(),
            s.gravar(conteudo_valido().repeat(30), 1).unwrap_err(),
        ];
        s.gravar(conteudo_valido(), 2).unwrap();
        erros.push(s.gravar(conteudo_renovado(), 1).unwrap_err());
        cofre.falhar.store(true, Ordering::SeqCst);
        erros.push(s.gravar(conteudo_renovado(), 3).unwrap_err());
        erros.push(s.carregar().err().unwrap());
        for erro in erros {
            for texto in [
                erro.to_string(),
                format!("{erro:?}"),
                serde_json::to_string(&erro).unwrap(),
            ] {
                assert!(
                    [
                        "COFRE_INDISPONIVEL",
                        "FORMATO_INVALIDO",
                        "GRAVACAO_OBSOLETA",
                        "TAMANHO_EXCEDIDO",
                        "CofreIndisponivel",
                        "FormatoInvalido",
                        "GravacaoObsoleta",
                        "TamanhoExcedido"
                    ]
                    .iter()
                    .any(|c| texto.trim_matches('"') == *c),
                    "erro não é um código puro: {texto}"
                );
                for segredo in segredos {
                    assert!(!texto.contains(segredo));
                }
            }
        }
    }

    #[test]
    fn resposta_de_carregar_tem_o_formato_do_contrato() {
        let (s, _) = servico();
        s.gravar(conteudo_valido(), 7).unwrap();
        let json = serde_json::to_value(s.carregar().unwrap()).unwrap();
        assert_eq!(json["seq"], 7);
        assert_eq!(json["conteudo"].as_str(), Some(conteudo_valido().as_str()));
        let vazio = serde_json::to_value(servico().0.carregar().unwrap()).unwrap();
        assert!(vazio["conteudo"].is_null());
    }
}
