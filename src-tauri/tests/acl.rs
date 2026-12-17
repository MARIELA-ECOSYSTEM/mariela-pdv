//! Fase 8.5 (E-09) — validação da ACL do Tauri para os comandos de sessão do PDV (SOMENTE testes; nada daqui entra
//! no binário de produção). Porte do harness do MARIELA Backoffice (Fase 22.8.8.5, M5).
//!
//! Duas camadas de evidência:
//! 1. **Configuração** — as capabilities em disco e o manifesto de ACL gerado pelo `tauri-build` concedem os três
//!    comandos só à janela `main`, só a conteúdo local, sem permissão padrão implícita.
//! 2. **Resolução em execução** — um app com o runtime de testes do Tauri (`tauri::test::mock_builder`) e o contexto
//!    REAL do projeto (`generate_context!`: mesma configuração e mesma ACL resolvida que o binário embute). As
//!    invocações passam pelo mesmo `Webview::on_message` que verifica a autoridade em produção.
//!
//! O serviço de sessão usa um cofre EM MEMÓRIA: o harness nunca toca o Windows Credential Manager. A janela extra
//! (`intrusa`) existe só no runtime de testes. Os módulos de produção `sessao.rs` e `cofre.rs` são incluídos pelo
//! CAMINHO — o código testado é exatamente o dos comandos reais.

#[allow(dead_code)]
#[path = "../src/cofre.rs"]
mod cofre;
#[allow(dead_code)]
#[path = "../src/sessao.rs"]
mod sessao;

use cofre::{Cofre, FalhaCofre};
use serde_json::{json, Value};
use sessao::ServicoSessao;
use std::sync::Mutex;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const COMANDOS: [&str; 3] = ["sessao_carregar", "sessao_gravar", "sessao_apagar"];
const PERMISSOES: [&str; 3] = [
    "allow-sessao-carregar",
    "allow-sessao-gravar",
    "allow-sessao-apagar",
];

/// Conteúdo SINTÉTICO no formato v1 do PDV.
const CONTEUDO: &str = r#"{"v":1,"accessToken":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhY2wifQ.YWNs","refreshToken":"refresh_sintetico_acl_0123456789abcdef"}"#;

/// Origem do conteúdo local empacotado no Windows (a mesma que o Tauri usa para `'self'`).
const URL_LOCAL: &str = "http://tauri.localhost/";
const URL_REMOTA: &str = "https://exemplo.invalid/";

struct CofreMemoria(Mutex<Option<Vec<u8>>>);

impl Cofre for CofreMemoria {
    fn ler(&self) -> Result<Option<Vec<u8>>, FalhaCofre> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn gravar(&self, conteudo: &[u8]) -> Result<(), FalhaCofre> {
        *self.0.lock().unwrap() = Some(conteudo.to_vec());
        Ok(())
    }
    fn apagar(&self) -> Result<(), FalhaCofre> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

/// Diretório de dados do WebView dos testes: dentro de `target`. Sem `data_directory`, o Tauri usaria
/// `%LOCALAPPDATA%\com.mariela.pdv` — o diretório REAL do app instalado. Os testes nunca devem tocá-lo.
fn diretorio_de_dados_de_teste() -> std::path::PathBuf {
    std::path::Path::new(env!("CARGO_TARGET_TMPDIR")).join("acl-webview-pdv")
}

/// Mesmo registro de `lib.rs::run` (estado + os três comandos), com a ACL real e o cofre em memória. As janelas da
/// configuração NÃO são criadas automaticamente; `janela` as cria com o diretório de teste.
fn app() -> App<MockRuntime> {
    let mut contexto: tauri::Context<MockRuntime> = tauri::generate_context!();
    contexto.config_mut().app.windows.clear();
    mock_builder()
        .manage(ServicoSessao::com_cofre(Box::new(CofreMemoria(
            Mutex::new(None),
        ))))
        .invoke_handler(tauri::generate_handler![
            sessao::sessao_carregar,
            sessao::sessao_gravar,
            sessao::sessao_apagar
        ])
        .build(contexto)
        .expect("app de teste")
}

fn janela(app: &App<MockRuntime>, rotulo: &str) -> WebviewWindow<MockRuntime> {
    app.get_webview_window(rotulo).unwrap_or_else(|| {
        WebviewWindowBuilder::new(app, rotulo, WebviewUrl::default())
            .data_directory(diretorio_de_dados_de_teste())
            .build()
            .expect("janela de teste")
    })
}

fn invocar(
    janela: &WebviewWindow<MockRuntime>,
    comando: &str,
    url: &str,
    corpo: Value,
) -> Result<Value, Value> {
    get_ipc_response(
        janela,
        InvokeRequest {
            cmd: comando.into(),
            callback: CallbackFn(0),
            error: CallbackFn(1),
            url: url.parse().unwrap(),
            body: InvokeBody::Json(corpo),
            headers: Default::default(),
            invoke_key: INVOKE_KEY.to_string(),
        },
    )
    .map(|r| r.deserialize::<Value>().unwrap_or(Value::Null))
}

fn corpo(comando: &str, seq: u64) -> Value {
    match comando {
        "sessao_gravar" => json!({ "conteudo": CONTEUDO, "seq": seq }),
        "sessao_apagar" => json!({ "seq": seq }),
        _ => json!({}),
    }
}

/// Recusa da ACL: erro do Tauri ("not allowed"), nunca um código do serviço — prova que o comando NÃO executou.
fn assert_recusado_pela_acl(resultado: Result<Value, Value>, contexto: &str) {
    let erro = resultado.expect_err(contexto);
    let texto = erro.to_string();
    assert!(
        texto.contains("not allowed"),
        "{contexto}: esperado erro de ACL, veio {texto}"
    );
    for codigo in [
        "COFRE_INDISPONIVEL",
        "FORMATO_INVALIDO",
        "GRAVACAO_OBSOLETA",
        "TAMANHO_EXCEDIDO",
    ] {
        assert!(!texto.contains(codigo), "{contexto}: o comando executou");
    }
}

// ─── Resolução em execução ───────────────────────────────────────────────────────────────────────────────────────

#[test]
fn janela_main_com_conteudo_local_executa_os_tres_comandos() {
    let app = app();
    let main = janela(&app, "main");
    let vazio = invocar(&main, "sessao_carregar", URL_LOCAL, json!({})).expect("carregar");
    assert_eq!(vazio, json!({ "conteudo": null, "seq": 0 }));
    invocar(&main, "sessao_gravar", URL_LOCAL, corpo("sessao_gravar", 1)).expect("gravar");
    let lido = invocar(&main, "sessao_carregar", URL_LOCAL, json!({})).expect("carregar");
    assert_eq!(lido, json!({ "conteudo": CONTEUDO, "seq": 1 }));
    invocar(&main, "sessao_apagar", URL_LOCAL, corpo("sessao_apagar", 2)).expect("apagar");
    let apagado = invocar(&main, "sessao_carregar", URL_LOCAL, json!({})).expect("carregar");
    assert_eq!(apagado, json!({ "conteudo": null, "seq": 2 }));
}

#[test]
fn erro_do_servico_chega_ao_frontend_como_codigo_puro() {
    let app = app();
    let main = janela(&app, "main");
    let erro = invocar(
        &main,
        "sessao_gravar",
        URL_LOCAL,
        json!({ "conteudo": "{\"v\":1}", "seq": 1 }),
    )
    .expect_err("conteúdo inválido");
    assert_eq!(erro, json!("FORMATO_INVALIDO"));
}

#[test]
fn outra_janela_nao_executa_nenhum_comando_de_sessao() {
    let app = app();
    let main = janela(&app, "main");
    let intrusa = janela(&app, "intrusa");
    for (i, comando) in COMANDOS.iter().enumerate() {
        assert_recusado_pela_acl(
            invocar(&intrusa, comando, URL_LOCAL, corpo(comando, 10 + i as u64)),
            &format!("janela 'intrusa' → {comando}"),
        );
    }
    // Nada executou: nem gravação, nem consumo de `seq`.
    let estado = invocar(&main, "sessao_carregar", URL_LOCAL, json!({})).expect("carregar");
    assert_eq!(estado, json!({ "conteudo": null, "seq": 0 }));
}

#[test]
fn conteudo_remoto_na_janela_main_nao_executa_nenhum_comando_de_sessao() {
    let app = app();
    let main = janela(&app, "main");
    for (i, comando) in COMANDOS.iter().enumerate() {
        assert_recusado_pela_acl(
            invocar(&main, comando, URL_REMOTA, corpo(comando, 10 + i as u64)),
            &format!("origem remota → {comando}"),
        );
    }
    let estado = invocar(&main, "sessao_carregar", URL_LOCAL, json!({})).expect("carregar");
    assert_eq!(estado, json!({ "conteudo": null, "seq": 0 }));
}

// ─── Configuração ────────────────────────────────────────────────────────────────────────────────────────────────

fn json_do_projeto(caminho: &str) -> Value {
    let completo = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join(caminho);
    serde_json::from_str(&std::fs::read_to_string(&completo).expect(caminho)).expect(caminho)
}

fn identificadores(capability: &Value) -> Vec<String> {
    capability["permissions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            p.as_str()
                .or_else(|| p["identifier"].as_str())
                .unwrap()
                .to_string()
        })
        .collect()
}

#[test]
fn capabilities_concedem_a_sessao_so_a_janela_main_e_so_localmente() {
    let mut com_sessao = Vec::new();
    for arquivo in ["default.json", "sessao.json"] {
        let cap = json_do_projeto(&format!("capabilities/{arquivo}"));
        assert_eq!(cap["windows"], json!(["main"]), "{arquivo}: janelas");
        assert!(cap.get("webviews").is_none(), "{arquivo}: webviews");
        assert!(cap.get("remote").is_none(), "{arquivo}: remote");
        let ids = identificadores(&cap);
        if ids.iter().any(|id| id.contains("sessao")) {
            com_sessao.push(arquivo);
            assert_eq!(ids, PERMISSOES, "{arquivo}: exatamente as três permissões");
        }
    }
    assert_eq!(com_sessao, ["sessao.json"]);

    // O que o build embute (capabilities resolvidas pelo tauri-build) é o mesmo conjunto.
    let geradas = json_do_projeto("gen/schemas/capabilities.json");
    let geradas = geradas.as_object().unwrap();
    assert_eq!(geradas.len(), 2);
    for (id, cap) in geradas {
        assert_eq!(cap["windows"], json!(["main"]), "{id}");
        assert_eq!(cap["local"], json!(true), "{id}");
        assert!(cap.get("remote").is_none(), "{id}");
    }
    assert_eq!(identificadores(&geradas["sessao-nativa"]), PERMISSOES);
}

#[test]
fn manifesto_do_app_nao_tem_permissao_padrao_e_mapeia_um_comando_por_permissao() {
    let manifesto = json_do_projeto("gen/schemas/acl-manifests.json");
    let app = &manifesto["__app-acl__"];
    assert!(
        app["default_permission"].is_null(),
        "nenhuma concessão implícita"
    );
    for (permissao, comando) in PERMISSOES.iter().zip(COMANDOS.iter()) {
        let p = &app["permissions"][*permissao]["commands"];
        assert_eq!(p["allow"], json!([comando]), "{permissao}");
        assert_eq!(p["deny"], json!([]), "{permissao}");
    }
}
